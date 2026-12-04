'use strict';

/*
 * Color gradients for simple mode: "the color follows the value".
 * Ported from Awtrix Studio for Home Assistant (gradients.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 * The panel has a copy of the presets in admin/studio/gradients.js.
 */

const { CONF, GRADIENT_CUSTOM } = require('./constants');

const GREEN = [0, 220, 0];
const YELLOW = [255, 200, 0];
const ORANGE = [255, 110, 0];
const RED = [255, 0, 0];
const BLUE = [0, 110, 255];
const WHITE = [255, 255, 255];

/** Colors chosen to stay vivid on LEDs. */
const PRESETS = {
	high_bad: [GREEN, YELLOW, RED],
	low_bad: [RED, YELLOW, GREEN],
	middle_good: [RED, YELLOW, GREEN, YELLOW, RED],
	cold_hot: [BLUE, WHITE, ORANGE, RED],
};

const MIN_STOPS = 2;
const MAX_STOPS = 5;
const MAX_ABS_VALUE = 1e9;

class InvalidGradientError extends Error {
	/**
	 * @param {string} field the field that failed
	 * @param {string} key the error key to show
	 */
	constructor(field, key) {
		super(`${field}: ${key}`);
		this.field = field;
		this.key = key;
	}
}

/**
 * @param {any} value a number
 * @param {string} field field name
 * @returns {number} the value
 */
function toValue(value, field) {
	if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
		throw new InvalidGradientError(field, 'gradient_range_required');
	}
	const number = Number(value);
	if (!Number.isFinite(number) || Math.abs(number) > MAX_ABS_VALUE) {
		throw new InvalidGradientError(field, 'invalid_value');
	}
	return number;
}

/**
 * @param {any} value `#RRGGBB` or [r, g, b]
 * @param {string} field field name
 * @returns {number[]} [r, g, b]
 */
function toRgb(value, field) {
	if (typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value)) {
		return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
	}
	if (Array.isArray(value) && value.length === 3 && value.every(c => Number.isInteger(c) && c >= 0 && c <= 255)) {
		return [...value];
	}
	throw new InvalidGradientError(field, 'invalid_color');
}

/**
 * @param {number} value number
 * @returns {number} rounded to 6 decimals
 */
function round6(value) {
	return Math.round(value * 1e6) / 1e6;
}

/**
 * Spread a preset's colors evenly between low and high.
 *
 * @param {string} name preset
 * @param {number} low minimum
 * @param {number} high maximum
 * @returns {[number, number[]][]} stops
 */
function presetStops(name, low, high) {
	const colors = PRESETS[name];
	const step = (high - low) / (colors.length - 1);
	return colors.map((color, i) => [round6(low + step * i), color]);
}

/**
 * The stops described by simple-mode options, or throw.
 *
 * @param {Record<string, any>} options options
 * @returns {[number, number[]][]} stops
 */
function resolveStops(options) {
	const name = options[CONF.GRADIENT];
	if (name === GRADIENT_CUSTOM) {
		const raw = options[CONF.GRADIENT_STOPS];
		if (!Array.isArray(raw) || raw.length < MIN_STOPS || raw.length > MAX_STOPS) {
			throw new InvalidGradientError(CONF.GRADIENT_STOPS, 'invalid_stops');
		}
		/** @type {[number, number[]][]} */
		const stops = raw.map(stop => {
			if (stop === null || typeof stop !== 'object') {
				throw new InvalidGradientError(CONF.GRADIENT_STOPS, 'invalid_stops');
			}
			return [toValue(stop.value, CONF.GRADIENT_STOPS), toRgb(stop.color, CONF.GRADIENT_STOPS)];
		});
		for (let i = 1; i < stops.length; i++) {
			if (stops[i][0] <= stops[i - 1][0]) {
				throw new InvalidGradientError(CONF.GRADIENT_STOPS, 'stops_not_increasing');
			}
		}
		return stops;
	}
	if (!(name in PRESETS)) {
		throw new InvalidGradientError(CONF.GRADIENT, 'invalid_value');
	}
	const low = toValue(options[CONF.GRADIENT_MIN], CONF.GRADIENT_MIN);
	const high = toValue(options[CONF.GRADIENT_MAX], CONF.GRADIENT_MAX);
	if (high <= low) {
		throw new InvalidGradientError(CONF.GRADIENT_MAX, 'invalid_range');
	}
	const stops = presetStops(name, low, high);
	for (let i = 1; i < stops.length; i++) {
		if (stops[i][0] <= stops[i - 1][0]) {
			throw new InvalidGradientError(CONF.GRADIENT_MAX, 'invalid_range');
		}
	}
	return stops;
}

/**
 * Stops in the form they are stored in.
 *
 * @param {[number, number[]][]} stops stops
 * @returns {{value: number, color: number[]}[]} stored stops
 */
function stopsToData(stops) {
	return stops.map(([value, color]) => ({ value, color: [...color] }));
}

/**
 * The color for a value: interpolated between the stops around it.
 *
 * @param {[number, number[]][]} stops stops
 * @param {number} value value
 * @returns {number[]} [r, g, b]
 */
function colorAt(stops, value) {
	let color = stops[0][1];
	for (let i = 0; i < stops.length - 1; i++) {
		const [low, lowColor] = stops[i];
		const [high, highColor] = stops[i + 1];
		if (value > low) {
			const ratio = Math.min((value - low) / (high - low), 1);
			color = lowColor.map((a, c) => Math.round(a + (highColor[c] - a) * ratio));
		}
	}
	return color;
}

module.exports = {
	PRESETS,
	MIN_STOPS,
	MAX_STOPS,
	InvalidGradientError,
	presetStops,
	resolveStops,
	stopsToData,
	colorAt,
};
