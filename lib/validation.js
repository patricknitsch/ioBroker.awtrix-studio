'use strict';

/*
 * Validation shared by the studio tab, the import and the stored items.
 *
 * Anything coming from a user is checked here before it is stored, rendered or published: only
 * known keys are kept, every value is typed and bounded, and names that end up in MQTT topics are
 * restricted to a safe alphabet.
 *
 * Ported from Awtrix Studio for Home Assistant (validation.py and the validation part of
 * notifications.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const C = require('./constants');
const { CONF } = C;
const { InvalidDisplayError, normalizeDisplay } = require('./display');
const { InvalidGradientError, resolveStops, stopsToData } = require('./gradients');
const { appColorMode, indicatorColorMode } = require('./simpleTemplates');
const { validStateId } = require('./stateCache');
const { MAX_TEMPLATE, compileError } = require('./templateEngine');

const MAX_TEXT = 64;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const SOUND_RE = /^[A-Za-z0-9_.-]{0,64}$/;
const MAX_STATE = 64;
const MAX_SOUND = 64;

class Invalid extends Error {
	/**
	 * @param {string} field the field that failed
	 * @param {string} key the error key to show
	 * @param {string} [detail] more detail
	 */
	constructor(field, key, detail = '') {
		super(`${field}: ${key} ${detail}`.trim());
		this.field = field;
		this.key = key;
		this.detail = detail;
	}
}

/**
 * @param {Record<string, any>} data data
 * @param {string} key key
 * @param {boolean} fallback default
 * @returns {boolean} value
 */
function bool(data, key, fallback) {
	const value = key in data ? data[key] : fallback;
	return typeof value === 'boolean' ? value : fallback;
}

/**
 * @param {Record<string, any>} data data
 * @param {string} key key
 * @param {string} [fallback] default
 * @returns {string} trimmed text, at most 64 characters
 */
function text(data, key, fallback = '') {
	const value = key in data ? data[key] : fallback;
	if (value === null || value === undefined) {
		return fallback;
	}
	if (typeof value !== 'string') {
		throw new Invalid(key, 'invalid_value');
	}
	return value.trim().slice(0, MAX_TEXT);
}

/**
 * @param {Record<string, any>} data data
 * @param {string} key key
 * @param {number} low minimum
 * @param {number} high maximum
 * @returns {number|null} the bounded number
 */
function number(data, key, low, high) {
	const value = data[key];
	if (value === null || value === undefined || value === '') {
		return null;
	}
	if (typeof value === 'boolean') {
		throw new Invalid(key, 'invalid_value');
	}
	const n = Number(value);
	if (!Number.isFinite(n)) {
		throw new Invalid(key, 'invalid_value');
	}
	return Math.max(low, Math.min(high, n));
}

/**
 * @param {Record<string, any>} data data
 * @param {string} key key
 * @param {number[]|null} fallback default
 * @returns {number[]|null} [r, g, b]
 */
function color(data, key, fallback) {
	const value = data[key];
	if (value === null || value === undefined || value === '') {
		return fallback;
	}
	if (typeof value === 'string' && HEX_COLOR_RE.test(value)) {
		return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
	}
	if (Array.isArray(value) && value.length === 3 && value.every(c => Number.isInteger(c) && c >= 0 && c <= 255)) {
		return [...value];
	}
	throw new Invalid(key, 'invalid_color');
}

/**
 * @param {Record<string, any>} data data
 * @param {string} [key] key
 * @returns {string} a state id
 */
function entity(data, key = CONF.ENTITY_ID) {
	const value = data[key];
	if (!validStateId(value)) {
		throw new Invalid(key, 'invalid_entity');
	}
	return value.trim();
}

/**
 * @param {Record<string, any>} data data
 * @returns {string} the raw template text
 */
function rawTemplate(data) {
	const value = data[CONF.TEMPLATE];
	if (typeof value !== 'string') {
		throw new Invalid(CONF.TEMPLATE, 'invalid_template', 'empty');
	}
	if (value.length > MAX_TEMPLATE) {
		throw new Invalid(CONF.TEMPLATE, 'invalid_template', 'too long');
	}
	return value;
}

/**
 * A template that compiles.
 *
 * @param {Record<string, any>} data data
 * @param {InstanceType<typeof import('./stateCache').StateCache>} cache states
 * @returns {string} the template
 */
function template(data, cache) {
	const value = rawTemplate(data);
	if (!value.trim()) {
		throw new Invalid(CONF.TEMPLATE, 'invalid_template', 'empty');
	}
	const error = compileError(value, cache);
	if (error) {
		throw new Invalid(CONF.TEMPLATE, 'invalid_template', error);
	}
	return value;
}

/**
 * The gradient settings, checked; a custom gradient keeps its stops.
 *
 * @param {Record<string, any>} data data
 * @returns {Record<string, any>} clean
 */
function gradient(data) {
	let stops;
	try {
		stops = resolveStops(data);
	} catch (err) {
		if (err instanceof InvalidGradientError) {
			throw new Invalid(err.field, err.key);
		}
		throw err;
	}
	if (data[CONF.GRADIENT] === C.GRADIENT_CUSTOM) {
		return { [CONF.GRADIENT]: C.GRADIENT_CUSTOM, [CONF.GRADIENT_STOPS]: stopsToData(stops) };
	}
	return {
		[CONF.GRADIENT]: data[CONF.GRADIENT],
		[CONF.GRADIENT_MIN]: stops[0][0],
		[CONF.GRADIENT_MAX]: stops[stops.length - 1][0],
	};
}

/**
 * The optional progress bar of a simple app.
 *
 * @param {Record<string, any>} data data
 * @returns {Record<string, any>} clean
 */
function progress(data) {
	if (!bool(data, CONF.PROGRESS, false)) {
		return { [CONF.PROGRESS]: false };
	}
	/** @type {Record<string, any>} */
	const clean = { [CONF.PROGRESS]: true };
	const source = data[CONF.PROGRESS_ENTITY];
	if (source !== null && source !== undefined && source !== '') {
		if (!validStateId(source)) {
			throw new Invalid(CONF.PROGRESS_ENTITY, 'invalid_entity');
		}
		clean[CONF.PROGRESS_ENTITY] = source;
	}
	const low = number(data, CONF.PROGRESS_MIN, -1e9, 1e9);
	const high = number(data, CONF.PROGRESS_MAX, -1e9, 1e9);
	clean[CONF.PROGRESS_MIN] = low === null ? C.DEFAULT_PROGRESS_MIN : low;
	clean[CONF.PROGRESS_MAX] = high === null ? C.DEFAULT_PROGRESS_MAX : high;
	if (clean[CONF.PROGRESS_MAX] <= clean[CONF.PROGRESS_MIN]) {
		throw new Invalid(CONF.PROGRESS_MAX, 'invalid_range');
	}
	const bar = color(data, CONF.PROGRESS_COLOR, null);
	if (bar !== null) {
		clean[CONF.PROGRESS_COLOR] = bar;
	}
	clean[CONF.PROGRESS_BG] = color(data, CONF.PROGRESS_BG, [...C.DEFAULT_PROGRESS_BG]);
	return clean;
}

/**
 * How a simple app picks its color.
 *
 * @param {Record<string, any>} data data
 * @returns {Record<string, any>} clean
 */
function appColors(data) {
	const mode = appColorMode(data);
	/** @type {Record<string, any>} */
	const clean = { [CONF.COLOR_MODE]: mode };
	if (mode === C.COLOR_GRADIENT) {
		Object.assign(clean, gradient(data));
	}
	if (mode !== C.COLOR_STEPS) {
		return clean;
	}
	for (const [thresholdKey, colorKey] of [
		[CONF.THRESHOLD_1, CONF.COLOR_1],
		[CONF.THRESHOLD_2, CONF.COLOR_2],
	]) {
		const value = number(data, thresholdKey, -1e9, 1e9);
		if (value === null) {
			continue;
		}
		const chosen = color(data, colorKey, null);
		if (chosen === null) {
			throw new Invalid(colorKey, 'color_required');
		}
		clean[thresholdKey] = value;
		clean[colorKey] = chosen;
	}
	return clean;
}

/**
 * One entity of a simple app.
 *
 * @param {Record<string, any>} data data
 * @returns {Record<string, any>} clean
 */
function segment(data) {
	/** @type {Record<string, any>} */
	const clean = {
		[CONF.ENTITY_ID]: entity(data),
		[CONF.LABEL]: text(data, CONF.LABEL),
		[CONF.COLOR]: color(data, CONF.COLOR, [...C.DEFAULT_COLOR]),
		[CONF.SHOW_UNIT]: bool(data, CONF.SHOW_UNIT, true),
		[CONF.HIDE_WHEN_ZERO]: bool(data, CONF.HIDE_WHEN_ZERO, false),
	};
	const label = color(data, CONF.LABEL_COLOR, null);
	if (label !== null) {
		clean[CONF.LABEL_COLOR] = label;
	}
	const decimals = number(data, CONF.DECIMALS, 0, 4);
	if (decimals !== null) {
		clean[CONF.DECIMALS] = Math.trunc(decimals);
	}
	const unit = text(data, CONF.UNIT).slice(0, C.MAX_UNIT);
	if (unit) {
		clean[CONF.UNIT] = unit;
	}
	Object.assign(clean, appColors(data));
	return clean;
}

/**
 * How the icon is chosen: by the state of an entity, or by its value.
 *
 * @param {Record<string, any>} data data
 * @returns {Record<string, any>} clean
 */
function iconRules(data) {
	let mode = data[CONF.ICON_MODE];
	if (mode === null || mode === undefined || mode === '') {
		mode = data[CONF.ICON_STATES] && Object.keys(data[CONF.ICON_STATES]).length ? C.ICON_BY_STATE : C.ICON_FIXED;
	}
	if (!C.ICON_MODES.includes(mode)) {
		throw new Invalid(CONF.ICON_MODE, 'invalid_value');
	}
	if (mode === C.ICON_FIXED) {
		return {};
	}
	const clean = {};
	const source = data[CONF.ICON_ENTITY];
	if (source !== null && source !== undefined && source !== '') {
		if (!validStateId(source)) {
			throw new Invalid(CONF.ICON_ENTITY, 'invalid_entity');
		}
		clean[CONF.ICON_ENTITY] = source;
	}
	const rules =
		mode === C.ICON_BY_STATE ? { [CONF.ICON_STATES]: iconStates(data) } : { [CONF.ICON_STEPS]: iconSteps(data) };
	const values = Object.values(rules)[0];
	if (Array.isArray(values) ? !values.length : !Object.keys(values).length) {
		return {};
	}
	if (!text(data, CONF.ICON)) {
		throw new Invalid(CONF.ICON, 'icon_default_required');
	}
	return { [CONF.ICON_MODE]: mode, ...clean, ...rules };
}

/**
 * @param {Record<string, any>} data data
 * @returns {Record<string, string>} state → icon
 */
function iconStates(data) {
	const table = data[CONF.ICON_STATES];
	if (table === null || table === undefined) {
		return {};
	}
	if (typeof table !== 'object' || Array.isArray(table) || Object.keys(table).length > C.MAX_ICON_STATES) {
		throw new Invalid(CONF.ICON_STATES, 'invalid_value');
	}
	/** @type {Record<string, string>} */
	const icons = {};
	for (const state of Object.keys(table)) {
		if (!state.trim() || state.length > MAX_TEXT) {
			throw new Invalid(CONF.ICON_STATES, 'invalid_value');
		}
		const name = text(table, state);
		if (name) {
			icons[state.trim()] = name;
		}
	}
	return icons;
}

/**
 * The steps, from the lowest value up: `min` and above shows `icon`.
 *
 * @param {Record<string, any>} data data
 * @returns {{min: number, icon: string}[]} steps
 */
function iconSteps(data) {
	const steps = data[CONF.ICON_STEPS];
	if (steps === null || steps === undefined) {
		return [];
	}
	if (!Array.isArray(steps) || steps.length > C.MAX_ICON_STEPS) {
		throw new Invalid(CONF.ICON_STEPS, 'invalid_value');
	}
	const clean = new Map();
	for (const step of steps) {
		if (!step || typeof step !== 'object') {
			throw new Invalid(CONF.ICON_STEPS, 'invalid_value');
		}
		let low;
		let name;
		try {
			low = number(step, CONF.ICON_MIN, -1e9, 1e9);
			name = text(step, CONF.ICON);
		} catch {
			throw new Invalid(CONF.ICON_STEPS, 'invalid_value');
		}
		if (low === null) {
			throw new Invalid(CONF.ICON_STEPS, 'invalid_value');
		}
		if (!name) {
			continue;
		}
		if (clean.has(low)) {
			throw new Invalid(CONF.ICON_STEPS, 'invalid_value');
		}
		clean.set(low, { min: low, icon: name });
	}
	return [...clean.keys()].sort((a, b) => a - b).map(low => clean.get(low));
}

/**
 * The next entities of a simple app, and what separates them.
 *
 * @param {Record<string, any>} data data
 * @returns {Record<string, any>} clean
 */
function segments(data) {
	const extra = data[CONF.SEGMENTS];
	if (extra === null || extra === undefined || (Array.isArray(extra) && !extra.length)) {
		return {};
	}
	if (!Array.isArray(extra) || extra.length >= C.MAX_SEGMENTS) {
		throw new Invalid(CONF.SEGMENTS, 'invalid_value');
	}
	const clean = extra.map((item, index) => {
		const field = `${CONF.SEGMENTS}.${index}`;
		if (!item || typeof item !== 'object') {
			throw new Invalid(field, 'invalid_value');
		}
		try {
			return segment(item);
		} catch (err) {
			if (err instanceof Invalid) {
				throw new Invalid(`${field}.${err.field}`, err.key, err.detail);
			}
			throw err;
		}
	});
	let separator = data[CONF.SEPARATOR];
	if (separator === null || separator === undefined) {
		separator = C.DEFAULT_SEPARATOR;
	}
	if (typeof separator !== 'string' || separator.length > C.MAX_SEPARATOR) {
		throw new Invalid(CONF.SEPARATOR, 'invalid_value');
	}
	return { [CONF.SEGMENTS]: clean, [CONF.SEPARATOR]: separator };
}

/**
 * The layout of a simple app on a TC002, if it has one.
 *
 * @param {Record<string, any>} data data
 * @param {number} segmentCount number of extra segments
 * @returns {Record<string, any>} clean
 */
function layout(data, segmentCount) {
	const value = data[CONF.LAYOUT];
	if (value === null || value === undefined || value === '') {
		return {};
	}
	if (!C.LAYOUTS.includes(value)) {
		throw new Invalid(CONF.LAYOUT, 'invalid_value');
	}
	if (value === C.LAYOUT_TWO_LINES && segmentCount !== 1) {
		throw new Invalid(CONF.SEGMENTS, 'layout_two_entities');
	}
	if (value !== C.LAYOUT_TWO_LINES && segmentCount) {
		throw new Invalid(CONF.SEGMENTS, 'layout_one_entity');
	}
	/** @type {Record<string, any>} */
	const clean = { [CONF.LAYOUT]: value };
	for (const [key, fonts] of /** @type {[string, string[]][]} */ ([
		[CONF.VALUE_FONT, C.VALUE_FONTS],
		[CONF.TEXT_FONT, C.TEXT_FONTS],
	])) {
		const chosen = data[key];
		if (chosen === null || chosen === undefined || chosen === '' || chosen === fonts[0]) {
			continue;
		}
		if (!fonts.includes(chosen)) {
			throw new Invalid(key, 'invalid_value');
		}
		clean[key] = chosen;
	}
	return clean;
}

/**
 * The display options of an app (stored only when some are set).
 *
 * @param {Record<string, any>} data data
 * @returns {Record<string, any>} clean
 */
function display(data) {
	try {
		const clean = normalizeDisplay(data[CONF.DISPLAY]);
		return Object.keys(clean).length ? { [CONF.DISPLAY]: clean } : {};
	} catch (err) {
		if (err instanceof InvalidDisplayError) {
			throw new Invalid(`${CONF.DISPLAY}.${err.field}`, err.key);
		}
		throw err;
	}
}

/**
 * @typedef {object} NormalizeContext
 * @property {InstanceType<typeof import('./stateCache').StateCache>} cache states (to compile templates)
 * @property {(kind: string, name: string) => boolean} taken whether a name is used by another item
 * @property {Record<string, any>|null} existing the stored data of the item being edited, if any
 * @property {boolean} [preview] the form is still being filled in
 */

/**
 * Clean app data, or throw Invalid.
 *
 * @param {Record<string, any>} data data
 * @param {NormalizeContext} ctx context
 * @returns {Record<string, any>} clean
 */
function normalizeApp(data, ctx) {
	const mode = data[CONF.MODE];
	if (mode !== C.MODE_SIMPLE && mode !== C.MODE_TEMPLATE) {
		throw new Invalid(CONF.MODE, 'invalid_value');
	}
	let name;
	if (ctx.existing) {
		name = ctx.existing[CONF.APP_NAME];
	} else if (ctx.preview) {
		name = 'preview';
	} else {
		name = typeof data[CONF.APP_NAME] === 'string' ? data[CONF.APP_NAME].trim() : data[CONF.APP_NAME];
		if (typeof name !== 'string' || !C.APP_NAME_RE.test(name)) {
			throw new Invalid(CONF.APP_NAME, 'invalid_app_name');
		}
		if (ctx.taken(C.KIND_APP, name)) {
			throw new Invalid(CONF.APP_NAME, 'app_name_exists');
		}
	}

	if (mode === C.MODE_SIMPLE) {
		const clean = {
			[CONF.MODE]: C.MODE_SIMPLE,
			[CONF.APP_NAME]: name,
			...segment(data),
			[CONF.ICON]: text(data, CONF.ICON),
		};
		Object.assign(clean, segments(data));
		Object.assign(clean, iconRules(data));
		const chosen = layout(data, (clean[CONF.SEGMENTS] || []).length);
		Object.assign(clean, chosen);
		if (chosen[CONF.LAYOUT] === C.LAYOUT_VALUE_BAR) {
			// The bar is what this layout is for.
			Object.assign(clean, progress({ ...data, [CONF.PROGRESS]: true }));
		} else {
			Object.assign(clean, progress(data));
		}
		Object.assign(clean, display(data));
		return clean;
	}

	const clean = {
		[CONF.MODE]: C.MODE_TEMPLATE,
		[CONF.APP_NAME]: name,
		[CONF.TEMPLATE]: ctx.preview ? rawTemplate(data) : template(data, ctx.cache),
		[CONF.PAGE_INTERVAL]:
			number(data, CONF.PAGE_INTERVAL, C.MIN_PAGE_INTERVAL, C.MAX_PAGE_INTERVAL) || C.DEFAULT_PAGE_INTERVAL,
		[CONF.CYCLE_ONLY_ON_SCREEN]: bool(data, CONF.CYCLE_ONLY_ON_SCREEN, C.DEFAULT_CYCLE_ONLY_ON_SCREEN),
		[CONF.HIDE_WHEN_EMPTY]: bool(data, CONF.HIDE_WHEN_EMPTY, C.DEFAULT_HIDE_WHEN_EMPTY),
		[CONF.LIFETIME]: Math.trunc(number(data, CONF.LIFETIME, 0, C.MAX_LIFETIME) || C.DEFAULT_LIFETIME),
		...display(data),
	};
	const icon = text(data, CONF.ICON);
	if (icon) {
		clean[CONF.ICON] = icon;
	}
	return clean;
}

/**
 * Clean indicator data, or throw Invalid.
 *
 * @param {Record<string, any>} data data
 * @param {NormalizeContext} ctx context
 * @returns {Record<string, any>} clean
 */
function normalizeIndicator(data, ctx) {
	const mode = data[CONF.MODE];
	if (mode !== C.MODE_SIMPLE && mode !== C.MODE_TEMPLATE) {
		throw new Invalid(CONF.MODE, 'invalid_value');
	}
	// An indicator has a name (its id, shared by all clocks) and a position (1–3) on the clock. Older
	// indicators had only the position: their name is the position.
	let name;
	if (ctx.existing) {
		name = String(ctx.existing[CONF.INDICATOR_NAME] || ctx.existing[CONF.INDICATOR]);
	} else if (ctx.preview) {
		name = 'preview';
	} else {
		const given = data[CONF.INDICATOR_NAME];
		name = typeof given === 'string' ? given.trim() : given;
		if (typeof name !== 'string' || !C.APP_NAME_RE.test(name)) {
			throw new Invalid(CONF.INDICATOR_NAME, 'invalid_app_name');
		}
		if (ctx.taken(C.KIND_INDICATOR, name)) {
			throw new Invalid(CONF.INDICATOR_NAME, 'app_name_exists');
		}
	}
	let numberName = data[CONF.INDICATOR];
	if (!C.INDICATORS.includes(numberName)) {
		if (ctx.preview) {
			numberName = '1';
		} else if (ctx.existing && !(CONF.INDICATOR in data)) {
			numberName = ctx.existing[CONF.INDICATOR];
		} else {
			throw new Invalid(CONF.INDICATOR, 'invalid_value');
		}
	}
	if (mode === C.MODE_SIMPLE) {
		const effect = data[CONF.EFFECT] ?? C.EFFECT_NONE;
		if (!C.EFFECTS.includes(effect)) {
			throw new Invalid(CONF.EFFECT, 'invalid_value');
		}
		const clean = {
			[CONF.MODE]: C.MODE_SIMPLE,
			[CONF.INDICATOR_NAME]: name,
			[CONF.INDICATOR]: numberName,
			[CONF.ENTITY_ID]: entity(data),
			[CONF.COLOR_MODE]: indicatorColorMode(data),
			[CONF.EFFECT]: effect,
			[CONF.EFFECT_INTERVAL]: Math.trunc(
				number(data, CONF.EFFECT_INTERVAL, 100, 10000) || C.DEFAULT_EFFECT_INTERVAL,
			),
		};
		if (clean[CONF.COLOR_MODE] === C.COLOR_STATE) {
			clean[CONF.ACTIVE_STATE] = text(data, CONF.ACTIVE_STATE, C.DEFAULT_ACTIVE_STATE) || C.DEFAULT_ACTIVE_STATE;
			clean[CONF.COLOR] = color(data, CONF.COLOR, [...C.DEFAULT_INDICATOR_COLOR]);
		} else {
			Object.assign(clean, gradient(data));
		}
		return clean;
	}
	return {
		[CONF.MODE]: C.MODE_TEMPLATE,
		[CONF.INDICATOR_NAME]: name,
		[CONF.INDICATOR]: numberName,
		[CONF.TEMPLATE]: ctx.preview ? rawTemplate(data) : template(data, ctx.cache),
	};
}

/**
 * Normalize app or indicator data.
 *
 * @param {string} kind app or indicator
 * @param {Record<string, any>} data data
 * @param {NormalizeContext} ctx context
 * @returns {Record<string, any>} clean
 */
function normalize(kind, data, ctx) {
	if (kind === C.KIND_INDICATOR) {
		return normalizeIndicator(data, ctx);
	}
	return normalizeApp(data, ctx);
}

/**
 * @param {Record<string, any>} data data
 * @param {string} key key
 * @param {number} limit longest
 * @param {string} [fallback] default
 * @returns {string} trimmed string
 */
function string(data, key, limit, fallback = '') {
	const value = key in data ? data[key] : fallback;
	if (value === null || value === undefined) {
		return fallback;
	}
	if (typeof value === 'boolean' || typeof value === 'number') {
		return String(value);
	}
	if (typeof value !== 'string' || value.length > limit) {
		throw new Invalid(key, 'invalid_value');
	}
	return value.trim();
}

/**
 * @param {Record<string, any>} data data
 * @param {string} key key
 * @param {number} low minimum
 * @param {number} high maximum
 * @param {number} fallback default
 * @returns {number} integer
 */
function integer(data, key, low, high, fallback) {
	const value = number(data, key, low, high);
	return value === null ? fallback : Math.round(value);
}

/**
 * One line of a notification: a text and/or a state.
 *
 * @param {Record<string, any>} data data
 * @param {string} layoutName layout
 * @param {number} index line index
 * @param {string} [field] prefix of the field names
 * @returns {Record<string, any>} clean
 */
function line(data, layoutName, index, field = '') {
	try {
		let clean;
		if (data[CONF.ENTITY_ID]) {
			clean = segment(data);
		} else {
			clean = {
				[CONF.ENTITY_ID]: '',
				[CONF.LABEL]: text(data, CONF.LABEL),
				[CONF.COLOR]: color(data, CONF.COLOR, [...C.DEFAULT_COLOR]),
			};
		}
		const chosen = data[CONF.FONT];
		if (chosen !== null && chosen !== undefined && chosen !== '') {
			const fonts =
				layoutName === C.LAYOUT_TITLE_VALUE && index === 0 ? C.TEXT_FONTS : [...C.VALUE_FONTS, ...C.TEXT_FONTS];
			if (!fonts.includes(chosen)) {
				throw new Invalid(CONF.FONT, 'invalid_value');
			}
			clean[CONF.FONT] = chosen;
		}
		const align = data[CONF.ALIGN];
		if (align !== null && align !== undefined && align !== '') {
			if (!C.LINE_ALIGNS.includes(align)) {
				throw new Invalid(CONF.ALIGN, 'invalid_value');
			}
			if (align !== 'center') {
				clean[CONF.ALIGN] = align;
			}
		}
		return clean;
	} catch (err) {
		if (err instanceof Invalid) {
			throw new Invalid(`${field}${err.field}`, err.key, err.detail);
		}
		throw err;
	}
}

/**
 * What a simple notification shows: one or two lines and an icon.
 *
 * @param {Record<string, any>} data data
 * @param {boolean} preview the form is still being filled in
 * @returns {Record<string, any>} clean
 */
function notificationContent(data, preview) {
	const layoutName = data[CONF.LAYOUT] || '';
	if (layoutName && !C.NOTIFICATION_LAYOUTS.includes(layoutName)) {
		throw new Invalid(CONF.LAYOUT, 'invalid_value');
	}
	const wanted = [C.LAYOUT_TWO_LINES, C.LAYOUT_TITLE_VALUE].includes(layoutName) ? 2 : 1;
	const extra = data[CONF.SEGMENTS] || [];
	if (!Array.isArray(extra) || extra.length !== wanted - 1) {
		throw new Invalid(CONF.SEGMENTS, 'invalid_value');
	}
	const lines = [line(data, layoutName, 0)];
	extra.forEach((item, index) => {
		if (!item || typeof item !== 'object') {
			throw new Invalid(`${CONF.SEGMENTS}.${index}`, 'invalid_value');
		}
		lines.push(line(item, layoutName, index + 1, `${CONF.SEGMENTS}.${index}.`));
	});
	if (!preview && !lines.some(l => l[CONF.ENTITY_ID] || l[CONF.LABEL])) {
		throw new Invalid(CONF.LABEL, 'line_empty');
	}
	const clean = { ...lines[0], [CONF.ICON]: text(data, CONF.ICON) };
	if (lines.length > 1) {
		clean[CONF.SEGMENTS] = lines.slice(1);
	}
	if (layoutName) {
		clean[CONF.LAYOUT] = layoutName;
	}
	return clean;
}

/**
 * The data of a notification to store, or throw Invalid.
 *
 * @param {Record<string, any>} data data
 * @param {NormalizeContext} ctx context
 * @returns {Record<string, any>} clean
 */
function normalizeNotification(data, ctx) {
	let name;
	if (ctx.existing) {
		name = ctx.existing[CONF.NOTIFICATION_NAME];
	} else {
		name = string(data, CONF.NOTIFICATION_NAME, 32);
		if (!C.APP_NAME_RE.test(name)) {
			if (!ctx.preview) {
				throw new Invalid(CONF.NOTIFICATION_NAME, 'invalid_app_name');
			}
			name = name || 'preview';
		} else if (!ctx.preview && ctx.taken(C.KIND_NOTIFICATION, name)) {
			throw new Invalid(CONF.NOTIFICATION_NAME, 'app_name_exists');
		}
	}
	const mode = data[CONF.MODE] ?? C.MODE_SIMPLE;
	if (mode !== C.MODE_SIMPLE && mode !== C.MODE_TEMPLATE) {
		throw new Invalid(CONF.MODE, 'invalid_value');
	}
	const clean = {
		[CONF.MODE]: mode,
		[CONF.NOTIFICATION_NAME]: name,
		[CONF.TRIGGER_ENTITY]: entity(data, CONF.TRIGGER_ENTITY),
		[CONF.TRIGGER_STATE]:
			string(data, CONF.TRIGGER_STATE, MAX_STATE, C.DEFAULT_TRIGGER_STATE) || C.DEFAULT_TRIGGER_STATE,
		[CONF.DISMISS_ON_CLEAR]: bool(data, CONF.DISMISS_ON_CLEAR, true),
		[CONF.COOLDOWN]: integer(data, CONF.COOLDOWN, 0, C.MAX_NOTIFICATION_COOLDOWN, 0),
	};
	if (mode === C.MODE_TEMPLATE) {
		const source = data[CONF.TEMPLATE];
		if (typeof source !== 'string' || !source.trim() || source.length > MAX_TEMPLATE) {
			throw new Invalid(CONF.TEMPLATE, 'invalid_template', 'empty or too long');
		}
		clean[CONF.TEMPLATE] = source;
		if (!ctx.preview) {
			const error = compileError(source, ctx.cache);
			if (error) {
				throw new Invalid(CONF.TEMPLATE, 'invalid_template', error);
			}
		}
		return clean;
	}
	Object.assign(clean, notificationContent(data, Boolean(ctx.preview)));
	const sound = string(data, CONF.SOUND, MAX_SOUND);
	if (!SOUND_RE.test(sound)) {
		throw new Invalid(CONF.SOUND, 'invalid_value');
	}
	Object.assign(clean, {
		[CONF.DURATION]: integer(data, CONF.DURATION, 1, C.MAX_NOTIFICATION_DURATION, C.DEFAULT_NOTIFICATION_DURATION),
		[CONF.HOLD]: bool(data, CONF.HOLD, false),
		[CONF.REPEAT]: integer(data, CONF.REPEAT, 0, C.MAX_NOTIFICATION_REPEAT, 0),
		[CONF.STACK]: bool(data, CONF.STACK, true),
		[CONF.SOUND]: sound,
	});
	return clean;
}

module.exports = { Invalid, normalize, normalizeApp, normalizeIndicator, normalizeNotification };
