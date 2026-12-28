'use strict';

/*
 * Display options: AWTRIX app keys set from a form, applied to every page as defaults
 * (a key the template sets itself always wins).
 *
 * Options are stored with the names Awtrix Studio uses (AWTRIX 3 names) so that exports stay
 * compatible, checked and bounded here, and written with AWTRIX NG's own keys when the app is
 * published (`ngDisplay`).
 *
 * Ported from Awtrix Studio for Home Assistant (display.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const { CONF, MODE_TEMPLATE } = require('./constants');

const NG_OVERLAYS = ['snow', 'rain', 'drizzle', 'storm', 'thunder', 'frost'];
/** Options AWTRIX NG has no key for. */
const NG_UNSUPPORTED = ['topText', 'save'];
const SCROLL_MODES = ['loop', 'bounce'];
const MAX_PALETTE_SPAN = 512;
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

/**
 * A display option that cannot be accepted.
 */
class InvalidDisplayError extends Error {
	/**
	 * @param {string} field the option that failed
	 * @param {string} key the error key
	 */
	constructor(field, key) {
		super(`${field}: ${key}`);
		this.field = field;
		this.key = key;
	}
}

/**
 * @param {Record<string, any>} data options
 * @param {string} key key
 * @returns {number|null} a finite number, or null when empty
 */
function finite(data, key) {
	const value = data[key];
	if (value === null || value === undefined || value === '') {
		return null;
	}
	if (typeof value === 'boolean') {
		throw new InvalidDisplayError(key, 'invalid_value');
	}
	const number = Number(value);
	if (!Number.isFinite(number)) {
		throw new InvalidDisplayError(key, 'invalid_value');
	}
	return number;
}

/**
 * @param {Record<string, any>} data options
 * @param {string} key key
 * @param {number} low minimum
 * @param {number} high maximum
 * @returns {number|null} the bounded integer
 */
function int(data, key, low, high) {
	const number = finite(data, key);
	return number === null ? null : Math.trunc(Math.max(low, Math.min(high, Math.round(number))));
}

/**
 * @param {Record<string, any>} data options
 * @param {string} key key
 * @param {number} low minimum
 * @param {number} high maximum
 * @returns {number|null} the bounded number, one decimal
 */
function float(data, key, low, high) {
	const number = finite(data, key);
	return number === null ? null : Math.round(Math.max(low, Math.min(high, number)) * 10) / 10;
}

/**
 * @param {Record<string, any>} data options
 * @param {string} key key
 * @returns {boolean|null} the boolean
 */
function bool(data, key) {
	const value = data[key];
	if (value === null || value === undefined) {
		return null;
	}
	if (typeof value !== 'boolean') {
		throw new InvalidDisplayError(key, 'invalid_value');
	}
	return value;
}

/**
 * @param {Record<string, any>} data options
 * @param {string} key key
 * @param {number[]} choices allowed values
 * @returns {number|null} the value
 */
function choice(data, key, choices) {
	const value = data[key];
	if (value === null || value === undefined || value === '') {
		return null;
	}
	if (typeof value === 'boolean' || !choices.includes(Number(value)) || !Number.isInteger(Number(value))) {
		throw new InvalidDisplayError(key, 'invalid_value');
	}
	return Number(value);
}

/**
 * @param {Record<string, any>} data options
 * @param {string} key key
 * @returns {string|null} `#RRGGBB`
 */
function color(data, key) {
	const value = data[key];
	if (value === null || value === undefined || value === '') {
		return null;
	}
	if (typeof value === 'string' && HEX_COLOR_RE.test(value)) {
		return value.toUpperCase();
	}
	if (Array.isArray(value) && value.length === 3 && value.every(c => Number.isInteger(c) && c >= 0 && c <= 255)) {
		return `#${value.map(c => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
	}
	throw new InvalidDisplayError(key, 'invalid_color');
}

/**
 * @param {Record<string, any>} data options
 * @param {string} key key
 * @returns {string|null} a name
 */
function name(data, key) {
	const value = data[key];
	if (value === null || value === undefined || value === '') {
		return null;
	}
	if (typeof value !== 'string' || !NAME_RE.test(value)) {
		throw new InvalidDisplayError(key, 'invalid_value');
	}
	return value;
}

/**
 * @param {Record<string, any>} data options
 * @returns {Record<string, any>|null} effect settings
 */
function effectSettings(data) {
	const value = data.effectSettings;
	if (value === null || value === undefined) {
		return null;
	}
	if (typeof value !== 'object' || Array.isArray(value)) {
		throw new InvalidDisplayError('effectSettings', 'invalid_value');
	}
	const clean = {};
	// A multiplier of the effect's own pace, 1.0 by default.
	const speed = float(value, 'speed', 0.1, 10.0);
	if (speed !== null && speed !== 1.0) {
		clean.speed = speed;
	}
	const palette = name(value, 'palette');
	if (palette !== null) {
		clean.palette = palette;
	}
	const blend = bool(value, 'blend');
	if (blend !== null) {
		clean.blend = blend;
	}
	return Object.keys(clean).length ? clean : null;
}

/**
 * @param {Record<string, any>} data options
 * @returns {string[]|null} the two colors of a gradient text
 */
function gradientText(data) {
	const value = data.gradient;
	if (value === null || value === undefined || value === '') {
		return null;
	}
	if (!Array.isArray(value) || value.length !== 2) {
		throw new InvalidDisplayError('gradient', 'invalid_color');
	}
	return value.map(c => {
		const result = color({ gradient: c }, 'gradient');
		if (result === null) {
			throw new InvalidDisplayError('gradient', 'invalid_color');
		}
		return result;
	});
}

/**
 * The display options worth storing, or throw InvalidDisplayError.
 * Unknown keys and values equal to the firmware's default are dropped.
 *
 * @param {any} data display options
 * @returns {Record<string, any>} the options
 */
function normalizeDisplay(data) {
	if (data === null || data === undefined) {
		return {};
	}
	if (typeof data !== 'object' || Array.isArray(data)) {
		throw new InvalidDisplayError(CONF.DISPLAY, 'invalid_value');
	}
	const clean = {};
	/**
	 * @param {string} key key
	 * @param {any} value value
	 * @param {any} [fallback] default
	 */
	const keep = (key, value, fallback = null) => {
		if (value !== null && value !== undefined && value !== fallback) {
			clean[key] = value;
		}
	};

	keep('duration', int(data, 'duration', 1, 3600));
	keep('repeat', int(data, 'repeat', -1, 100), -1);

	keep('textCase', choice(data, 'textCase', [0, 1, 2]), 0);
	keep('topText', bool(data, 'topText'), false);
	keep('textOffset', int(data, 'textOffset', -32, 32), 0);
	keep('center', bool(data, 'center'), true);
	keep('noScroll', bool(data, 'noScroll'), false);
	const scrollMode = data.scrollMode;
	if (![null, undefined, '', 'wrap'].includes(scrollMode)) {
		if (!SCROLL_MODES.includes(scrollMode)) {
			throw new InvalidDisplayError('scrollMode', 'invalid_value');
		}
		if (!clean.noScroll) {
			clean.scrollMode = scrollMode;
		}
	}
	keep('scrollSpeed', int(data, 'scrollSpeed', 10, 500), 100);
	keep('pushIcon', choice(data, 'pushIcon', [0, 1, 2]), 0);

	// Text style: these replace each other on the clock, so one at most.
	const styles = {
		rainbow: bool(data, 'rainbow') || null,
		gradient: gradientText(data),
		blinkText: int(data, 'blinkText', 50, 60000),
		fadeText: int(data, 'fadeText', 50, 60000),
	};
	const chosen = Object.keys(styles).filter(key => styles[key] !== null);
	if (chosen.length > 1) {
		throw new InvalidDisplayError(chosen[1], 'text_style_conflict');
	}
	for (const key of chosen) {
		clean[key] = styles[key];
	}

	keep('paletteSpeed', float(data, 'paletteSpeed', 0, 10), 0);
	keep('paletteSpan', int(data, 'paletteSpan', 0, MAX_PALETTE_SPAN), 0);

	keep('background', color(data, 'background'));
	const effect = name(data, 'effect');
	if (effect !== null) {
		clean.effect = effect;
		keep('effectSettings', effectSettings(data));
	}
	const overlay = data.overlay;
	if (![null, undefined, ''].includes(overlay)) {
		if (!NG_OVERLAYS.includes(overlay)) {
			throw new InvalidDisplayError('overlay', 'invalid_value');
		}
		clean.overlay = overlay;
	}

	keep('lifetimeMode', choice(data, 'lifetimeMode', [0, 1]), 0);
	keep('save', bool(data, 'save'), false);
	for (const key of NG_UNSUPPORTED) {
		delete clean[key];
	}
	return clean;
}

const TEXT_CASES = ['inherit', 'upper', 'asTyped'];
const ICON_MODES = ['fixed', 'pushOnce', 'push'];
const LIFETIME_EXPIRY = ['remove', 'mark'];

/** @type {Record<string, [string, (value: any) => any]>} */
const NG_KEYS = {
	duration: ['durationMs', seconds => seconds * 1000],
	textCase: ['textCase', value => TEXT_CASES[value]],
	textOffset: ['textOffsetX', value => value],
	center: ['textAlign', center => (center ? 'center' : 'start')],
	pushIcon: ['iconMode', value => ICON_MODES[value]],
	blinkText: ['textBlinkMs', value => value],
	fadeText: ['textFadeMs', value => value],
	background: ['backgroundColor', value => value],
	lifetimeMode: ['lifetimeExpiry', value => LIFETIME_EXPIRY[value]],
	paletteSpeed: ['paletteSpeed', value => value],
	paletteSpan: ['paletteSpan', value => value],
};

/**
 * The effect, and the one palette an NG app shares with its text.
 *
 * @param {Record<string, any>} display stored options
 * @returns {Record<string, any>} NG keys
 */
function ngEffect(display) {
	const out = {};
	/** @type {string|any[]|null} */
	let palette = null;
	if (display.rainbow) {
		palette = 'Rainbow';
	} else if ('gradient' in display) {
		palette = [...display.gradient];
	}
	if ('effect' in display) {
		out.effect = display.effect;
		const settings = display.effectSettings || {};
		if ('speed' in settings) {
			out.effectSpeed = settings.speed;
		}
		if ('blend' in settings) {
			out.paletteBlend = settings.blend;
		}
		if (palette === null) {
			palette = settings.palette ?? null;
		}
	}
	if (palette !== null) {
		out.palette = palette;
	}
	return out;
}

/**
 * Stored display options written with AWTRIX NG's keys.
 *
 * @param {Record<string, any>} display stored options
 * @returns {Record<string, any>} NG keys
 */
function ngDisplay(display) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const [key, [ngName, convert]] of Object.entries(NG_KEYS)) {
		if (key in display) {
			out[ngName] = convert(display[key]);
		}
	}
	if ((display.repeat ?? -1) > 0) {
		out.repeat = display.repeat;
	}
	const scroll = {};
	if (display.noScroll) {
		scroll.mode = 'static';
	} else if ('scrollMode' in display) {
		scroll.mode = display.scrollMode;
	}
	if ('scrollSpeed' in display) {
		scroll.speed = display.scrollSpeed;
	}
	if (Object.keys(scroll).length) {
		out.scroll = scroll;
	}
	Object.assign(out, ngEffect(display));
	if (![null, undefined, 'clear'].includes(display.overlay)) {
		out.overlay = display.overlay;
	}
	return out;
}

/** Next to a `layout`, AWTRIX NG only takes these keys. */
const LAYOUT_PAGE_KEYS = ['durationMs', 'repeat', 'lifetimeMs', 'lifetimeExpiry'];
const LAYOUT_KEYS = [
	'effect',
	'effectSpeed',
	'overlay',
	'palette',
	'paletteBlend',
	'paletteSpeed',
	'paletteSpan',
	'backgroundColor',
];
/** A layout takes these only next to a `palette`. */
const LAYOUT_PALETTE_KEYS = ['paletteBlend', 'paletteSpeed', 'paletteSpan'];
const TEXT_REGION_KEYS = ['textCase', 'textBlinkMs', 'textFadeMs', 'scroll'];

/**
 * @param {any} region a layout region
 * @param {Record<string, any>} defaults NG display keys
 * @param {boolean} painted the text follows the palette
 * @returns {any} the region
 */
function textRegionDefaults(region, defaults, painted) {
	if (region === null || typeof region !== 'object' || Array.isArray(region) || !('text' in region)) {
		return region;
	}
	const out = {};
	for (const key of TEXT_REGION_KEYS) {
		if (key in defaults) {
			out[key] = defaults[key];
		}
	}
	if (defaults.textAlign === 'start') {
		out.align = 'start';
	}
	Object.assign(out, region);
	if (painted && !('palette' in region)) {
		delete out.textColor;
		out.color = 'palette';
	}
	return out;
}

/**
 * Spread NG display options over a layout page, where NG takes them.
 *
 * @param {Record<string, any>} page page with a layout
 * @param {Record<string, any>} defaults NG display keys
 * @param {boolean} paintText rainbow or gradient text
 * @returns {Record<string, any>} the page
 */
function applyToLayout(page, defaults, paintText) {
	const merged = {};
	for (const key of LAYOUT_PAGE_KEYS) {
		if (key in defaults) {
			merged[key] = defaults[key];
		}
	}
	Object.assign(merged, page);
	const layout = { ...page.layout };
	for (const key of LAYOUT_KEYS) {
		if (key in defaults && !(key in layout)) {
			layout[key] = defaults[key];
		}
	}
	if (!('palette' in layout)) {
		for (const key of LAYOUT_PALETTE_KEYS) {
			if (!(key in page.layout)) {
				delete layout[key];
			}
		}
	}
	if ('effect' in layout && !('backgroundColor' in page.layout)) {
		delete layout.backgroundColor;
	}
	if (Array.isArray(layout.regions)) {
		const painted = paintText && !('palette' in page.layout);
		layout.regions = layout.regions.map(region => textRegionDefaults(region, defaults, painted));
	}
	merged.layout = layout;
	return merged;
}

/**
 * The icon a template app gives to its pages that name none, if any.
 *
 * @param {Record<string, any>} data item data
 * @returns {string|null} the icon
 */
function defaultIcon(data) {
	if (data[CONF.MODE] !== MODE_TEMPLATE) {
		return null;
	}
	const icon = data[CONF.ICON];
	if (typeof icon !== 'string' || !icon.trim()) {
		return null;
	}
	return icon.trim();
}

/**
 * The pages with the display options added where not already set.
 *
 * @param {Record<string, any>[]} pages pages
 * @param {Record<string, any>|null|undefined} display stored options
 * @param {{icon?: string|null}} [options] a template app's default icon
 * @returns {Record<string, any>[]} pages
 */
function applyDisplay(pages, display, options = {}) {
	const icon = options.icon;
	if (icon) {
		pages = pages.map(page => ('icon' in page || 'layout' in page ? page : { ...page, icon }));
	}
	if (!display || !Object.keys(display).length) {
		return pages;
	}
	const defaults = ngDisplay(display);
	const paintText = Boolean(display.rainbow || 'gradient' in display);
	return pages.map(page => {
		if (page.layout && typeof page.layout === 'object' && !Array.isArray(page.layout)) {
			return applyToLayout(page, defaults, paintText);
		}
		const merged = { ...defaults, ...page };
		if (paintText && !('palette' in page)) {
			merged.textColor = 'palette';
		}
		return merged;
	});
}

module.exports = {
	InvalidDisplayError,
	normalizeDisplay,
	ngDisplay,
	applyDisplay,
	defaultIcon,
};
