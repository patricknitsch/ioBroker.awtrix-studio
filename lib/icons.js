'use strict';

/*
 * Icons from the LaMetric gallery.
 *
 * An app can name its icon `lametric:<id>`. The icon is downloaded once, kept in the instance's data
 * folder and sent inline with the app (a data URL on AWTRIX NG). Nothing has to be uploaded to the
 * clock first; animated icons are stored on the clock when its web page can be reached, so that it
 * plays them. A bare number (`2422`) is a file of the clock when it has one by that name, and the
 * LaMetric icon otherwise.
 *
 * In a layout (TC002), an icon whose box is at least 16 x 16 is sent at double size, as a 16 x 16 GIF.
 *
 * Ported from Awtrix Studio for Home Assistant (icons.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { ImageError, convert, double } = require('./images');

const ICON_RE = /^lametric:(\d{1,7})$/;
const NUMBER_RE = /^\d{1,7}$/;
const SEARCH_URL = 'https://developer.lametric.com/api/v1/dev/preloadicons';
const ICON_URL = 'https://developer.lametric.com/content/apps/icon_thumbs/';
const MAX_ICON_BYTES = 64 * 1024;
const TIMEOUT = 10000;
const PAGE_SIZE = 48;
const DOUBLE_BOX = 16;
/** How long a failed download is not retried, in milliseconds. */
const RETRY_AFTER = 300000;
const SAVE_DELAY = 5000;

class IconError extends Error {}

/**
 * @param {any} value icon name
 * @returns {number|null} the LaMetric id of `lametric:<id>`
 */
function iconId(value) {
	const match = typeof value === 'string' ? ICON_RE.exec(value) : null;
	return match ? Number(match[1]) : null;
}

/**
 * @param {Record<string, any>} page page
 * @returns {string} JSON
 */
function dumps(page) {
	return JSON.stringify(page);
}

/**
 * @param {any} region region
 * @returns {boolean} its box is large enough for a double-size icon
 */
function doubleBox(region) {
	const box = region.box;
	return (
		Array.isArray(box) &&
		box.length === 4 &&
		box.every(v => Number.isInteger(v)) &&
		box[2] >= DOUBLE_BOX &&
		box[3] >= DOUBLE_BOX
	);
}

class IconStore {
	/**
	 * @param {object} deps dependencies
	 * @param {string} deps.dataDir folder to keep downloaded icons in
	 * @param {ioBroker.Logger} deps.log logger
	 * @param {import('./liveApp').Timers} deps.timers timers
	 * @param {typeof fetch} [deps.fetch] fetch (tests inject one)
	 */
	constructor(deps) {
		this.file = path.join(deps.dataDir, 'icons.json');
		this.log = deps.log;
		this.timers = deps.timers;
		this.fetch = deps.fetch || fetch;
		this.icons = {};
		this.pending = new Map();
		this.failed = new Map();
		this.doubled = new Map();
		this.saveTimer = null;
	}

	/** Read the icons downloaded earlier. */
	async load() {
		try {
			const data = JSON.parse(await fs.readFile(this.file, 'utf8'));
			for (const [key, value] of Object.entries(data && data.icons ? data.icons : {})) {
				if (
					value &&
					typeof value.jpeg === 'string' &&
					Array.isArray(value.pixels) &&
					!(value.animated && !value.gif)
				) {
					this.icons[key] = value;
				}
			}
		} catch {
			this.icons = {};
		}
	}

	/** Write the icons now (on unload). */
	async flush() {
		if (this.saveTimer) {
			this.timers.clearTimeout(this.saveTimer);
			this.saveTimer = null;
			await this.save();
		}
	}

	async save() {
		try {
			await fs.mkdir(path.dirname(this.file), { recursive: true });
			await fs.writeFile(this.file, JSON.stringify({ icons: this.icons }));
		} catch (err) {
			this.log.warn(`Cannot keep the downloaded icons: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	scheduleSave() {
		if (this.saveTimer) {
			return;
		}
		this.saveTimer = this.timers.setTimeout(() => {
			this.saveTimer = null;
			this.save().catch(() => undefined);
		}, SAVE_DELAY);
	}

	/**
	 * An icon, downloading it the first time; null if unavailable.
	 *
	 * @param {number} id LaMetric id
	 * @returns {Promise<import('./images').Icon|null>} the icon
	 */
	async get(id) {
		const known = this.icons[String(id)];
		if (known) {
			return known;
		}
		const pending = this.pending.get(id);
		if (pending) {
			return pending;
		}
		const failedAt = this.failed.get(id);
		if (failedAt !== undefined && Date.now() - failedAt < RETRY_AFTER) {
			return null;
		}
		const promise = (async () => {
			try {
				const icon = convert(await this.download(id));
				this.icons[String(id)] = icon;
				this.scheduleSave();
				return icon;
			} catch (err) {
				this.log.warn(
					`LaMetric icon ${id} is not available: ${err instanceof Error ? err.message : String(err)}`,
				);
				this.failed.set(id, Date.now());
				return null;
			} finally {
				this.pending.delete(id);
			}
		})();
		this.pending.set(id, promise);
		return promise;
	}

	/**
	 * @param {number} id LaMetric id
	 * @returns {Promise<Buffer>} the file
	 */
	async download(id) {
		let response;
		try {
			response = await this.fetch(`${ICON_URL}${id}`, { signal: AbortSignal.timeout(TIMEOUT) });
		} catch (err) {
			throw new IconError(err instanceof Error ? err.message : String(err));
		}
		if (response.status !== 200) {
			throw new IconError(`HTTP ${response.status}`);
		}
		if (Number(response.headers.get('content-length') || 0) > MAX_ICON_BYTES) {
			throw new IconError('file too large');
		}
		const data = Buffer.from(await response.arrayBuffer());
		if (data.length > MAX_ICON_BYTES) {
			throw new IconError('file too large');
		}
		return data;
	}

	/**
	 * Search the LaMetric gallery. Only ids, names and a flag come back.
	 *
	 * @param {string} query query
	 * @param {number} page page, from 1
	 * @returns {Promise<{icons: {id: number, name: string, animated: boolean}[], more: boolean}>} result
	 */
	async search(query, page) {
		const params = new URLSearchParams({
			page: String(page - 1),
			category: query ? '' : 'Popular',
			search: query,
			count: String(PAGE_SIZE),
		});
		let payload;
		try {
			const response = await this.fetch(`${SEARCH_URL}?${params}`, { signal: AbortSignal.timeout(TIMEOUT) });
			if (response.status !== 200) {
				throw new IconError(`HTTP ${response.status}`);
			}
			payload = JSON.parse(await response.text());
		} catch (err) {
			throw new IconError(err instanceof Error ? err.message : String(err));
		}
		const icons = [];
		for (const item of payload && Array.isArray(payload.icons) ? payload.icons : []) {
			if (!item || typeof item !== 'object') {
				continue;
			}
			if (!Number.isInteger(item.id) || item.id <= 0 || item.id >= 10000000) {
				continue;
			}
			icons.push({
				id: item.id,
				name: typeof item.name === 'string' ? item.name.slice(0, 64) : '',
				animated: item.type === 1,
			});
		}
		return { icons, more: icons.length >= PAGE_SIZE };
	}

	/**
	 * The LaMetric id an icon name stands for, if any.
	 *
	 * @param {any} name icon name
	 * @param {InstanceType<typeof import('./clockFiles').ClockFiles>|null} files the clock's files
	 * @returns {Promise<number|null>} id
	 */
	async galleryId(name, files) {
		const id = iconId(name);
		if (id !== null) {
			return id;
		}
		if (typeof name === 'number' && Number.isInteger(name)) {
			name = String(name);
		}
		if (typeof name !== 'string' || !NUMBER_RE.test(name)) {
			return null;
		}
		if (files && (await files.has(name))) {
			return null;
		}
		return Number(name);
	}

	/**
	 * Get icons ready before they are first shown: downloaded, and animated ones stored on the clock.
	 *
	 * @param {string[]} names icons
	 * @param {InstanceType<typeof import('./clockFiles').ClockFiles>|null} files the clock's files (null: drawn inline)
	 */
	async prepare(names, files) {
		for (const name of names) {
			const id = await this.galleryId(name, files);
			if (id === null) {
				continue;
			}
			const icon = await this.get(id);
			if (files && icon && icon.gif) {
				await files.ensure(String(id), Buffer.from(icon.gif, 'base64'), 'gif');
			}
		}
	}

	/**
	 * Replace gallery icons in a payload by the icon itself (or its number on the clock).
	 *
	 * @param {string} payload payload
	 * @param {InstanceType<typeof import('./clockFiles').ClockFiles>|null} files the clock's files
	 * @param {InstanceType<typeof import('./driver').AwtrixNGDriver>|null} driver driver
	 * @param {string} topic topic (counts in the size limit)
	 * @returns {Promise<string>} payload
	 */
	async resolve(payload, files, driver, topic) {
		if (!payload.includes('"icon"')) {
			return payload;
		}
		let page;
		try {
			page = JSON.parse(payload);
		} catch {
			return payload;
		}
		if (!page || typeof page !== 'object' || Array.isArray(page)) {
			return payload;
		}
		const limit = driver ? driver.maxPayload - Buffer.byteLength(topic) : null;
		if ('icon' in page) {
			await this.resolvePageIcon(page, files, driver, limit);
		}
		const layout = page.layout;
		if (
			driver &&
			layout &&
			typeof layout === 'object' &&
			Array.isArray(layout.regions) &&
			layout.regions.some(r => r && typeof r === 'object' && 'icon' in r)
		) {
			await this.resolveLayout(page, layout, files, limit);
		}
		return dumps(page);
	}

	/**
	 * @param {Record<string, any>} page page
	 * @param {InstanceType<typeof import('./clockFiles').ClockFiles>|null} files files
	 * @param {InstanceType<typeof import('./driver').AwtrixNGDriver>|null} driver driver
	 * @param {number|null} limit room for the payload
	 */
	async resolvePageIcon(page, files, driver, limit) {
		const name = page.icon;
		const id = await this.galleryId(name, files);
		if (id === null) {
			return;
		}
		const icon = await this.get(id);
		if (!icon) {
			if (iconId(name) !== null) {
				delete page.icon;
			}
			return;
		}
		if (files && icon.gif && (await files.ensure(String(id), Buffer.from(icon.gif, 'base64'), 'gif'))) {
			page.icon = String(id);
		} else if (!driver) {
			page.icon = icon.jpeg;
		} else {
			page.icon = driver.inlineIcon(icon.jpeg, icon.gif || null);
			if (icon.gif && limit !== null && Buffer.byteLength(dumps(page)) > limit) {
				page.icon = driver.inlineIcon(icon.jpeg, null);
			}
		}
	}

	/**
	 * Send the gallery icons of a layout inline, doubled in large boxes; animated ones first, their
	 * first image if the payload would be too large.
	 *
	 * @param {Record<string, any>} page page
	 * @param {Record<string, any>} layout layout
	 * @param {InstanceType<typeof import('./clockFiles').ClockFiles>|null} files files
	 * @param {number|null} limit room for the payload
	 */
	async resolveLayout(page, layout, files, limit) {
		const found = new Map();
		for (const region of layout.regions) {
			if (region && typeof region === 'object' && 'icon' in region) {
				const id = await this.galleryId(region.icon, files);
				if (id !== null && !found.has(id)) {
					found.set(id, await this.get(id));
				}
			}
		}
		if (!found.size) {
			return;
		}
		for (const animated of [true, false]) {
			const regions = [];
			for (const region of layout.regions) {
				let resolved = region;
				if (region && typeof region === 'object' && 'icon' in region) {
					resolved = await this.resolveRegion(region, found, files, animated);
				}
				if (resolved !== null) {
					regions.push(resolved);
				}
			}
			page.layout = { ...layout, regions };
			if (limit === null || Buffer.byteLength(dumps(page)) <= limit) {
				return;
			}
		}
	}

	/**
	 * @param {Record<string, any>} region region
	 * @param {Map<number, import('./images').Icon|null>} found icons
	 * @param {InstanceType<typeof import('./clockFiles').ClockFiles>|null} files files
	 * @param {boolean} animated keep animations
	 * @returns {Promise<Record<string, any>|null>} region (null: leaves the layout)
	 */
	async resolveRegion(region, found, files, animated) {
		const id = await this.galleryId(region.icon, files);
		if (id === null) {
			return region;
		}
		const icon = found.get(id);
		if (!icon) {
			return iconId(region.icon) === null ? region : null;
		}
		if (doubleBox(region)) {
			const moving = animated && Boolean(icon.gif);
			const key = `${id}:${moving}`;
			if (!this.doubled.has(key)) {
				try {
					this.doubled.set(key, double(icon, moving));
				} catch (err) {
					if (err instanceof ImageError) {
						return { ...region, icon: `data:image/jpeg;base64,${icon.jpeg}` };
					}
					throw err;
				}
			}
			return { ...region, icon: `data:image/gif;base64,${this.doubled.get(key)}` };
		}
		if (animated && icon.gif) {
			return { ...region, icon: `data:image/gif;base64,${icon.gif}` };
		}
		return { ...region, icon: `data:image/jpeg;base64,${icon.jpeg}` };
	}
}

module.exports = { IconStore, IconError, iconId };
