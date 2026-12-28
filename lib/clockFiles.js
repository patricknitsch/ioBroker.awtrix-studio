'use strict';

/*
 * Requests to the clock's web server: animated icons stored in /ICONS, and the app loop.
 *
 * AWTRIX only animates icons stored in its own memory. For an animated icon of the LaMetric gallery,
 * the GIF is put into the clock's /ICONS folder once, and the app names it by its number.
 *
 * The clock's address comes from its MQTT device state and is limited to the RFC 1918 private IPv4
 * ranges. Files are only ever added, never deleted. The clock's web page may ask for a user name and
 * password (HTTP Basic auth): they are set in the instance settings and never logged.
 *
 * Ported from Awtrix Studio for Home Assistant (clock_files.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const TIMEOUT = 5000;
/** How long a failed upload or listing is not retried, in milliseconds. */
const RETRY_AFTER = 300000;
const ICON_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ICON_EXTENSIONS = ['gif', 'jpg'];
const MAX_ICON_FILE_BYTES = 64 * 1024;
/** How long the /ICONS listing is trusted before it is read again, in milliseconds. */
const LISTING_MAX_AGE = 180000;

/**
 * An HTTP error status of the clock's web server.
 */
class HttpError extends Error {
	/**
	 * @param {number} status HTTP status
	 * @param {string} message message
	 */
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

/**
 * The Authorization header for the clock's web page; null without a user name, or with one Basic
 * auth cannot carry (a `:`).
 *
 * @param {string|undefined|null} username user
 * @param {string|undefined|null} password password
 * @returns {string|null} header
 */
function basicAuth(username, password) {
	if (!username || typeof username !== 'string' || username.includes(':')) {
		return null;
	}
	return `Basic ${Buffer.from(`${username}:${typeof password === 'string' ? password : ''}`, 'utf8').toString('base64')}`;
}

/**
 * Files and loop of one clock, over its web server.
 */
class ClockFiles {
	/**
	 * @param {InstanceType<typeof import('./driver').AwtrixNGDriver>} driver driver
	 * @param {ioBroker.Logger} log logger
	 * @param {typeof fetch} [fetchFn] fetch (tests inject one)
	 */
	constructor(driver, log, fetchFn = fetch) {
		this.driver = driver;
		this.log = log;
		this.fetch = fetchFn;
		this.address = null;
		this.present = null;
		this.listedAt = 0;
		this.auth = null;
		this.failedAt = new Map();
		this.listFailedAt = null;
		this.warned = false;
		this.warnedAuth = false;
	}

	/**
	 * True once the clock's address is known.
	 */
	get supported() {
		return this.address !== null;
	}

	/**
	 * @param {string|null} address the clock's address
	 * @returns {boolean} it changed
	 */
	setAddress(address) {
		if (address === this.address) {
			return false;
		}
		this.address = address;
		this.forget();
		return true;
	}

	/**
	 * @param {string|null|undefined} username user
	 * @param {string|null|undefined} password password
	 */
	setCredentials(username, password) {
		const auth = basicAuth(username, password);
		if (auth === this.auth) {
			return;
		}
		this.auth = auth;
		this.forget();
		this.warned = false;
		this.warnedAuth = false;
	}

	/** Read the icon files again when next needed (the clock restarted). */
	forgetListing() {
		this.present = null;
	}

	/**
	 * Forget the listing and the failures.
	 */
	forget() {
		this.present = null;
		this.failedAt.clear();
		this.listFailedAt = null;
	}

	/** @returns {Record<string, string>} headers */
	headers() {
		return this.auth ? { Authorization: this.auth } : {};
	}

	/**
	 * True while the /ICONS listing can be trusted.
	 */
	listingFresh() {
		return this.present !== null && Date.now() - this.listedAt < LISTING_MAX_AGE;
	}

	/**
	 * @param {unknown} err error
	 */
	warn(err) {
		if (err instanceof HttpError && err.status === 401) {
			this.warnUnauthorized();
			return;
		}
		if (this.warned) {
			return;
		}
		this.warned = true;
		this.log.warn(
			`Cannot store animated icons on the clock at ${this.address} (${err instanceof Error ? err.message : String(err)}); their first image is shown instead`,
		);
	}

	/**
	 * Warn once that the web page wants (other) credentials.
	 */
	warnUnauthorized() {
		if (this.warnedAuth) {
			return;
		}
		this.warnedAuth = true;
		this.log.warn(
			`The web page of the clock at ${this.address} ${this.auth ? 'refused the user name and password' : 'asks for a password'}: animated icons show their first image and the app order is not applied. Set the user name and password of the clocks' web pages in the instance settings.`,
		);
	}

	/**
	 * @param {string} path path
	 * @returns {string} url
	 */
	url(path) {
		return `http://${this.address}${path}`;
	}

	/**
	 * @param {string} path path with query
	 * @param {RequestInit} [init] request
	 * @returns {Promise<Response>} response
	 */
	async request(path, init = {}) {
		if (!this.address) {
			throw new Error('address unknown');
		}
		const response = await this.fetch(this.url(path), {
			...init,
			headers: { ...this.headers(), ...(init.headers || {}) },
			signal: AbortSignal.timeout(TIMEOUT),
			redirect: 'error',
		});
		if (response.status === 401) {
			this.warnUnauthorized();
		}
		if (!response.ok) {
			throw new HttpError(response.status, `HTTP ${response.status}`);
		}
		return response;
	}

	/** @returns {Promise<Set<string>>} the /ICONS listing, read again if it is too old */
	async refreshListing() {
		if (this.present === null || !this.listingFresh()) {
			this.present = await this.list();
			this.listedAt = Date.now();
		}
		return this.present;
	}

	/** @returns {Promise<Set<string>>} the file names in /ICONS */
	async list() {
		const folder = this.driver.iconFile('').replace(/\/$/, '');
		const response = await this.request(`${this.driver.filesPath}?dir=${encodeURIComponent(folder)}`);
		const names = this.driver.parseFiles(await response.text());
		if (names === null) {
			throw new Error('unexpected file list');
		}
		return names;
	}

	/**
	 * True if an icon file `<name>.*` is on the clock; null when the files cannot be listed.
	 *
	 * @param {string} name name without extension
	 * @returns {Promise<boolean|null>} present
	 */
	async has(name) {
		if (!this.supported) {
			return null;
		}
		if (!this.listingFresh() && this.listFailedAt !== null && Date.now() - this.listFailedAt < RETRY_AFTER) {
			return null;
		}
		let present;
		try {
			present = await this.refreshListing();
		} catch (err) {
			this.listFailedAt = Date.now();
			if (err instanceof HttpError && err.status === 401) {
				this.warn(err);
			}
			return null;
		}
		this.listFailedAt = null;
		return [...present].some(filename => filename.replace(/\.[^.]*$/, '') === name);
	}

	/**
	 * Make sure `<name>.<extension>` is on the clock.
	 *
	 * @param {string} name name
	 * @param {Buffer} data file
	 * @param {string} extension extension
	 * @returns {Promise<boolean>} it is
	 */
	async ensure(name, data, extension) {
		if (!this.supported) {
			return false;
		}
		const filename = `${name}.${extension}`;
		const failedAt = this.failedAt.get(filename);
		if (failedAt !== undefined && Date.now() - failedAt < RETRY_AFTER) {
			return false;
		}
		let present;
		try {
			present = await this.refreshListing();
			if (present.has(filename)) {
				return true;
			}
			await this.upload(filename, data);
		} catch (err) {
			this.failedAt.set(filename, Date.now());
			this.warn(err);
			return false;
		}
		present.add(filename);
		return true;
	}

	/**
	 * @param {string} filename file name
	 * @param {Buffer} data file
	 */
	async upload(filename, data) {
		const form = new FormData();
		form.append('data', new Blob([data], { type: 'application/octet-stream' }), this.driver.iconFile(filename));
		await this.request(this.driver.uploadPath, { method: 'POST', body: form });
		this.log.debug(`Stored icon ${filename} on the clock at ${this.address}`);
	}

	/**
	 * GET a path of the clock's web server.
	 *
	 * @param {string} path path
	 * @returns {Promise<string>} body
	 */
	async getText(path) {
		const response = await this.request(path);
		return await response.text();
	}

	/**
	 * The icon file `<name>.*` of the clock; null if there is none. The listing is read again.
	 *
	 * @param {string} name name
	 * @returns {Promise<Buffer|null>} file
	 */
	async readIcon(name) {
		if (!this.supported) {
			throw new Error('the address of the clock is not known yet');
		}
		if (!ICON_NAME_RE.test(name)) {
			return null;
		}
		const present = await this.list();
		this.present = new Set(present);
		this.listedAt = Date.now();
		const filename = ICON_EXTENSIONS.map(ext => `${name}.${ext}`).find(f => present.has(f));
		if (!filename) {
			return null;
		}
		const response = await this.request(this.driver.iconFile(filename));
		const length = Number(response.headers.get('content-length') || 0);
		if (length > MAX_ICON_FILE_BYTES) {
			throw new Error('file too large');
		}
		const data = Buffer.from(await response.arrayBuffer());
		if (data.length > MAX_ICON_FILE_BYTES) {
			throw new Error('file too large');
		}
		return data;
	}
}

module.exports = { ClockFiles, HttpError, basicAuth, ICON_NAME_RE };
