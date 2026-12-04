'use strict';

/*
 * The AWTRIX NG transport: which topic an app goes to, how it is removed, which
 * app is on screen, how a restart shows. The content of an app is the firmware's
 * own JSON and is never translated here.
 *
 * Ported from Awtrix Studio for Home Assistant (drivers.py, AwtrixNGDriver),
 * https://github.com/3615nulsi/ha-awtrix-studio (MIT). Only AWTRIX NG is supported.
 */

const { MAX_LOOP, validName } = require('./loop');

const FIRMWARE_NG = 'awtrix_ng';
/** Names of effects, overlays and palettes accepted from a clock. */
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_ERROR = 120;
const MAX_EVENT = 4096;
const MAX_TOPIC = 256;
/** Largest screen accepted from a clock (a TC002 is 52 x 16). */
const MAX_SCREEN_PIXELS = 64 * 32;
const VERSION_RE = /^v?(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?/;
/** AWTRIX NG takes inline icons as data URLs from 1.2.0 on, a bare Base64 JPEG before. */
const NG_DATA_URL_VERSION = [1, 2, 0];

/**
 * @param {string} payload JSON text
 * @returns {any} the parsed value, or undefined
 */
function parseJson(payload) {
	try {
		return JSON.parse(payload);
	} catch {
		return undefined;
	}
}

/**
 * @param {any} value any value
 * @returns {boolean} true for a plain object
 */
function isObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Return an RFC 1918 IPv4 address read from the clock, else null.
 * The address comes from MQTT and requests are then sent to it: only ever to a home network.
 *
 * @param {any} value the address the clock reported
 * @returns {string|null} the address, or null
 */
function lanIpv4(value) {
	if (typeof value !== 'string') {
		return null;
	}
	const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value.trim());
	if (!match) {
		return null;
	}
	const octets = match.slice(1).map(Number);
	if (octets.some(o => o > 255) || match.slice(1).some(o => o.length > 1 && o.startsWith('0'))) {
		return null;
	}
	const [a, b] = octets;
	const lan = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
	return lan ? octets.join('.') : null;
}

/**
 * A short refusal from an NG error object `{code, message, field}`.
 *
 * @param {any} error the error object
 * @returns {string} the text
 */
function errorText(error) {
	if (!isObject(error)) {
		return 'refused';
	}
	const parts = ['field', 'message', 'code']
		.filter(key => typeof error[key] === 'string' && error[key])
		.map(key => error[key].slice(0, MAX_ERROR));
	return parts.slice(0, 2).join(': ') || 'refused';
}

/**
 * @param {any} value a version string
 * @returns {number[]|null} [major, minor, patch]
 */
function parseVersion(value) {
	if (typeof value !== 'string') {
		return null;
	}
	const match = VERSION_RE.exec(value.trim());
	if (!match) {
		return null;
	}
	return [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
}

/**
 * @param {number[]} a version
 * @param {number[]} b version
 * @returns {number} <0, 0, >0
 */
function compareVersions(a, b) {
	for (let i = 0; i < 3; i++) {
		if (a[i] !== b[i]) {
			return a[i] - b[i];
		}
	}
	return 0;
}

/**
 * @param {any} value any value
 * @returns {boolean} true for an integer that is not a boolean
 */
function isInt(value) {
	return typeof value === 'number' && Number.isInteger(value);
}

/**
 * A plausible display size, else null.
 *
 * @param {any} width width
 * @param {any} height height
 * @returns {[number, number]|null} the size
 */
function plausibleSize(width, height) {
	if (!isInt(width) || !isInt(height) || width <= 0 || height <= 0 || width * height > MAX_SCREEN_PIXELS) {
		return null;
	}
	return [width, height];
}

/**
 * @typedef {object} Screen
 * @property {number} width width in pixels
 * @property {number} height height in pixels
 * @property {number[]} pixels colors (0xRRGGBB), row by row from the top left
 */

/**
 * @typedef {object} LoopState
 * @property {string[]} apps apps taking turns right now, in order
 * @property {string[]} disabled apps switched off on the clock itself
 */

/** AWTRIX NG (https://blueforcer.github.io/awtrix-ng/), also on the TC002. */
class AwtrixNGDriver {
	/**
	 * @param {string} prefix the clock's MQTT prefix
	 */
	constructor(prefix) {
		this.prefix = prefix;
		this.firmware = FIRMWARE_NG;
		/**
		 * A larger command is dropped by the clock without an answer: 8192 bytes for the whole
		 * MQTT packet, topic, payload and 5 header bytes (measured on firmware 1.2.3).
		 */
		this.maxPayload = 8192 - 5;
		/** The clock stores the loop order itself: it is sent once, when the user changes it. */
		this.keepsOrder = true;
		this.version = null;
		this.removePayload = '';
	}

	/**
	 * @param {string} appName app name
	 * @returns {string} the topic of a pushed app
	 */
	appTopic(appName) {
		return `${this.prefix}/cmd/apps/pushed/${appName}`;
	}

	/**
	 * @param {string} number 1, 2 or 3
	 * @returns {string} the topic of an indicator
	 */
	indicatorTopic(number) {
		return `${this.prefix}/cmd/indicators/${number}`;
	}

	get currentAppTopic() {
		return `${this.prefix}/state/apps/active`;
	}

	get statusTopic() {
		return `${this.prefix}/state/device`;
	}

	get onlineTopic() {
		return `${this.prefix}/availability`;
	}

	get screenTopic() {
		return `${this.prefix}/state/screen`;
	}

	get capabilitiesTopic() {
		return `${this.prefix}/state/capabilities`;
	}

	get settingsTopic() {
		return `${this.prefix}/state/settings`;
	}

	get notifyTopic() {
		return `${this.prefix}/cmd/notify`;
	}

	get errorTopic() {
		return `${this.prefix}/event/error`;
	}

	get resultTopics() {
		return [
			`${this.prefix}/cmd/apps/pushed/+/result`,
			`${this.prefix}/cmd/indicators/+/result`,
			`${this.prefix}/cmd/notify/result`,
		];
	}

	/**
	 * @param {string} payload the bare app name
	 * @returns {string|null} the app on screen
	 */
	parseCurrentApp(payload) {
		const name = String(payload).trim();
		return name || null;
	}

	/**
	 * `uptimeSeconds`. On a TC002 it keeps counting when AWTRIX alone restarts: the online topic covers that.
	 *
	 * @param {string} payload device state
	 * @returns {number|null} uptime in seconds
	 */
	parseUptime(payload) {
		const data = parseJson(payload);
		const value = isObject(data) ? data.uptimeSeconds : undefined;
		return typeof value === 'number' && Number.isFinite(value) ? value : null;
	}

	/**
	 * A page with `lifetimeMs` set, unless the template set it itself.
	 *
	 * @param {Record<string, any>} page page
	 * @param {number} seconds lifetime
	 * @returns {Record<string, any>} the page
	 */
	withLifetime(page, seconds) {
		if ('lifetimeMs' in page) {
			return page;
		}
		return { ...page, lifetimeMs: seconds * 1000 };
	}

	/**
	 * @param {string} payload availability message
	 * @returns {boolean|null} online, offline, or unknown
	 */
	parseOnline(payload) {
		const value = String(payload).trim().toLowerCase();
		if (value === 'online') {
			return true;
		}
		if (value === 'offline') {
			return false;
		}
		return null;
	}

	/** @returns {[string, string]} the message asking for one screen */
	screenRequest() {
		return [`${this.prefix}/cmd/screen/get`, ''];
	}

	/**
	 * @param {string} payload `{"width", "height", "pixels"}`
	 * @returns {Screen|null} the screen
	 */
	parseScreen(payload) {
		const data = parseJson(payload);
		if (!isObject(data)) {
			return null;
		}
		const size = plausibleSize(data.width, data.height);
		const pixels = data.pixels;
		if (!size || !Array.isArray(pixels) || pixels.length !== size[0] * size[1]) {
			return null;
		}
		if (!pixels.every(v => isInt(v) && v >= 0 && v <= 0xffffff)) {
			return null;
		}
		return { width: size[0], height: size[1], pixels };
	}

	/**
	 * @param {string} payload device state
	 * @returns {string|null} the clock's LAN address
	 */
	parseAddress(payload) {
		const data = parseJson(payload);
		return isObject(data) ? lanIpv4(data.ipAddress) : null;
	}

	/**
	 * @param {string} payload device state
	 * @returns {number[]|null} the firmware version
	 */
	parseVersion(payload) {
		const data = parseJson(payload);
		return isObject(data) ? parseVersion(data.version) : null;
	}

	/**
	 * @param {string} name icon file name
	 * @returns {string} its path on the clock
	 */
	iconFile(name) {
		return `/ICONS/${name}`;
	}

	get filesPath() {
		return '/api/v1/files';
	}

	get uploadPath() {
		return '/api/v1/files';
	}

	/**
	 * @param {string} payload `{"files": [{"name", "size"}]}`
	 * @returns {Set<string>|null} the file names
	 */
	parseFiles(payload) {
		const data = parseJson(payload);
		if (!isObject(data) || !Array.isArray(data.files)) {
			return null;
		}
		return new Set(data.files.filter(f => isObject(f) && typeof f.name === 'string').map(f => f.name));
	}

	/**
	 * Images go in a data URL, where an inline GIF plays; before 1.2.0 a bare Base64 JPEG.
	 *
	 * @param {string} jpeg Base64 JPEG
	 * @param {string|null} gif Base64 GIF, if animated
	 * @returns {string} the `icon` value
	 */
	inlineIcon(jpeg, gif) {
		if (this.version && compareVersions(this.version, NG_DATA_URL_VERSION) < 0) {
			return jpeg;
		}
		if (gif) {
			return `data:image/gif;base64,${gif}`;
		}
		return `data:image/jpeg;base64,${jpeg}`;
	}

	/**
	 * @param {string} appName app name
	 * @returns {[string, string]} the message bringing an app on screen
	 */
	showApp(appName) {
		return [`${this.prefix}/cmd/apps/switch`, appName];
	}

	/**
	 * @param {boolean} forward next or previous
	 * @returns {[string, string]} the message moving through the loop
	 */
	navigate(forward) {
		return [`${this.prefix}/cmd/apps/${forward ? 'next' : 'previous'}`, ''];
	}

	get loopPath() {
		return '/api/v1/apps';
	}

	/**
	 * Apps in the loop by `slot`, and the apps switched off.
	 *
	 * @param {string} payload `/api/v1/apps`
	 * @returns {LoopState|null} the loop
	 */
	parseLoop(payload) {
		const data = parseJson(payload);
		if (!Array.isArray(data) || data.length > 4 * MAX_LOOP) {
			return null;
		}
		const slots = [];
		const disabled = [];
		for (const item of data) {
			if (!isObject(item) || !validName(item.name)) {
				continue;
			}
			const name = item.name;
			if (item.enabled === false && !disabled.includes(name)) {
				disabled.push(name);
			}
			if (item.inLoop === true && item.present !== false && isInt(item.slot)) {
				slots.push([item.slot, name]);
			}
		}
		slots.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
		const apps = [];
		for (const [, name] of slots) {
			if (!apps.includes(name)) {
				apps.push(name);
			}
		}
		return { apps, disabled };
	}

	/**
	 * @param {string} name notification name
	 * @returns {[string, string]} the message taking exactly that notification off
	 */
	dismissMessage(name) {
		return [`${this.prefix}/cmd/notify/dismiss/${name}`, ''];
	}

	/**
	 * @param {string[]} order loop order
	 * @param {string[]} disabled apps switched off on the clock
	 * @returns {[string, string]} the message setting the order
	 */
	orderMessage(order, disabled) {
		return [`${this.prefix}/cmd/apps/order`, JSON.stringify({ order, disabled })];
	}

	/**
	 * @param {string} payload capabilities
	 * @returns {Record<string, string[]>|null} effect, overlay and palette names
	 */
	parseCapabilities(payload) {
		const data = parseJson(payload);
		if (!isObject(data)) {
			return null;
		}
		/** @type {Record<string, string[]>} */
		const capabilities = {};
		for (const kind of ['effects', 'paletteEffects', 'overlays', 'palettes']) {
			if (Array.isArray(data[kind])) {
				capabilities[kind] = data[kind]
					.slice(0, MAX_LOOP)
					.filter(name => typeof name === 'string' && NAME_RE.test(name));
			}
		}
		return capabilities;
	}

	/**
	 * @param {string} payload capabilities
	 * @returns {[number, number]|null} the display size
	 */
	parseDisplaySize(payload) {
		const data = parseJson(payload);
		const display = isObject(data) ? data.display : undefined;
		if (!isObject(display)) {
			return null;
		}
		return plausibleSize(display.width, display.height);
	}

	/**
	 * @param {string} payload settings
	 * @returns {boolean|null} whether apps are drawn at double size (TC002)
	 */
	parseEnlarge(payload) {
		const data = parseJson(payload);
		const value = isObject(data) ? data.enlargeApps : undefined;
		return typeof value === 'boolean' ? value : null;
	}

	/**
	 * `{"ok": true}` or `{"ok": false, "error": {...}}`.
	 *
	 * @param {string} topic answer topic
	 * @param {string} payload answer
	 * @returns {[string, string|null]|null} the command topic and the refusal (null when accepted)
	 */
	parseResult(topic, payload) {
		if (!topic.endsWith('/result')) {
			return null;
		}
		const data = parseJson(payload);
		if (!isObject(data) || typeof data.ok !== 'boolean') {
			return null;
		}
		const command = topic.slice(0, -'/result'.length);
		return [command, data.ok ? null : errorText(data.error)];
	}

	/**
	 * `{"source": "mqtt", "request": <topic>, "error": {...}}`. Only an MQTT topic of this clock is returned.
	 *
	 * @param {string} payload error event
	 * @returns {[string|null, string]|null} the command topic and the refusal
	 */
	parseError(payload) {
		if (payload.length > MAX_EVENT) {
			return null;
		}
		const data = parseJson(payload);
		if (!isObject(data) || !('error' in data)) {
			return null;
		}
		const request = data.request;
		const topic =
			data.source === 'mqtt' &&
			typeof request === 'string' &&
			request.length <= MAX_TOPIC &&
			request.startsWith(`${this.prefix}/`)
				? request
				: null;
		return [topic, errorText(data.error)];
	}

	/**
	 * Topics only AWTRIX NG publishes (retained): seeing one confirms the firmware.
	 *
	 * @returns {string[]} topics
	 */
	detectionTopics() {
		return [`${this.prefix}/state/prefix`, `${this.prefix}/state/device`];
	}
}

module.exports = {
	AwtrixNGDriver,
	FIRMWARE_NG,
	lanIpv4,
	parseVersion,
	compareVersions,
	parseJson,
	isObject,
};
