'use strict';

/*
 * Templates: a JavaScript function body that returns the clock's JSON.
 *
 * Awtrix Studio for Home Assistant renders Jinja templates. ioBroker has no Jinja, so a template
 * here is the body of a function: it reads states through a few helpers and returns one page
 * (an object), several pages (a list) or nothing (null or []). The helpers record every state read,
 * so that the template is rendered again only when one of them changes.
 *
 * Templates run in their own V8 context with a time limit; they see the helpers and the language's
 * built-ins (Math, JSON, Date…), nothing of the adapter. Like scripts of the javascript adapter, they
 * are written by the administrator: the context is a guard against mistakes (an endless loop, a
 * typo), not a security boundary.
 */

const vm = require('node:vm');
const { colorAt } = require('./gradients');
const { validStateId } = require('./stateCache');

/** Longest time a render may take, in milliseconds. */
const RENDER_TIMEOUT = 250;
/** How many times a render may ask for states that are not in memory yet. */
const MAX_LOAD_ROUNDS = 5;
const MAX_TEMPLATE = 20000;

/** The helpers a template can use, by name (also listed in the editor's help). */
const HELPERS = [
	'val',
	'num',
	'str',
	'unit',
	'name',
	'ts',
	'lc',
	'is',
	'exists',
	'now',
	'time',
	'round',
	'fixed',
	'clamp',
	'toNumber',
	'isNumber',
	'gradient',
	'hex',
	'rgb',
	'image',
	'display',
];

/**
 * Runs first in every template context: makes the helpers there, around a bridge to the adapter
 * that only carries strings. Built-ins are captured now, before a template can replace them.
 */
const PRELUDE = `'use strict';
const __bindHelpers = ((parse, stringify, RealDate, freeze) => (bridge) => {
	const call = (name, args) => {
		const answer = parse(bridge(name, stringify(args)));
		if (answer.e !== undefined) {
			throw new Error(answer.e);
		}
		return answer.v;
	};
	const helpers = {};
	for (const name of ${JSON.stringify(HELPERS)}) {
		helpers[name] = (...args) => call(name, args);
	}
	helpers.now = () => new RealDate(call('now', []));
	globalThis.__helpers = freeze(helpers);
})(JSON.parse, JSON.stringify, Date, Object.freeze);`;

class TemplateError extends Error {}

/**
 * A value as a finite number, or null.
 *
 * @param {any} value value
 * @returns {number|null} number
 */
function toNumber(value) {
	if (typeof value === 'number') {
		return Number.isFinite(value) ? value : null;
	}
	if (typeof value === 'string' && value.trim() !== '') {
		const number = Number(value.trim());
		return Number.isFinite(number) ? number : null;
	}
	return null;
}

/**
 * `#RRGGBB` for a color given as [r, g, b] or `#RRGGBB`.
 *
 * @param {any} color color
 * @returns {string} hex color
 */
function hex(color) {
	if (typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color)) {
		return color.toUpperCase();
	}
	if (Array.isArray(color) && color.length === 3) {
		const channels = color.map(c => Math.max(0, Math.min(255, Math.round(Number(c) || 0))));
		return `#${channels.map(c => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
	}
	return '#FFFFFF';
}

/**
 * [r, g, b] for a color given as `#RRGGBB` or [r, g, b].
 *
 * @param {any} color color
 * @returns {number[]} rgb
 */
function rgb(color) {
	const text = hex(color);
	return [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16));
}

/**
 * The text of a state's name, in English or the first language given.
 *
 * @param {any} value common.name
 * @returns {string} the name
 */
function nameText(value) {
	if (typeof value === 'string') {
		return value;
	}
	if (value && typeof value === 'object') {
		return String(value.en || Object.values(value)[0] || '');
	}
	return '';
}

/**
 * @param {Date} date date
 * @param {string} format tokens HH, H, mm, ss, DD, MM, YYYY, YY
 * @returns {string} formatted
 */
function formatTime(date, format) {
	const pad = n => String(n).padStart(2, '0');
	const tokens = {
		YYYY: String(date.getFullYear()),
		YY: pad(date.getFullYear() % 100),
		MM: pad(date.getMonth() + 1),
		DD: pad(date.getDate()),
		HH: pad(date.getHours()),
		H: String(date.getHours()),
		mm: pad(date.getMinutes()),
		ss: pad(date.getSeconds()),
	};
	return String(format).replace(/YYYY|YY|MM|DD|HH|H|mm|ss/g, token => tokens[token]);
}

/**
 * True if a value is the state a rule waits for.
 * ioBroker has booleans where Home Assistant has "on"/"off": both are understood.
 *
 * @param {any} value the state's value
 * @param {any} expected the state to compare with, as typed
 * @returns {boolean} equal
 */
function matchesState(value, expected) {
	if (value === null || value === undefined) {
		return false;
	}
	const wanted = String(expected).trim().toLowerCase();
	if (typeof value === 'boolean') {
		return value ? ['true', 'on', '1', 'yes'].includes(wanted) : ['false', 'off', '0', 'no'].includes(wanted);
	}
	if (typeof value === 'number') {
		const number = toNumber(wanted);
		return number !== null ? number === value : String(value) === wanted;
	}
	return String(value).trim().toLowerCase() === wanted;
}

/**
 * @typedef {object} RenderResult
 * @property {any} [result] what the template returned (JSON-safe)
 * @property {string|null} error why it failed
 * @property {Set<string>} ids the states it read
 * @property {boolean} usesTime it read the clock (render again every minute)
 */

class Template {
	/**
	 * @param {string} source the function body
	 * @param {InstanceType<typeof import('./stateCache').StateCache>} cache the states
	 * @param {{filename?: string, timeout?: number, display?: () => {width: number, height: number}}} [options] options;
	 *   display: the screen of the clock it renders for
	 */
	constructor(source, cache, options = {}) {
		if (typeof source !== 'string' || source.length > MAX_TEMPLATE) {
			throw new TemplateError('template too long');
		}
		this.source = source;
		this.cache = cache;
		this.timeout = options.timeout || RENDER_TIMEOUT;
		this.display = options.display || null;
		this.context = vm.createContext(Object.create(null), {
			codeGeneration: { strings: false, wasm: false },
			name: options.filename || 'awtrix-studio template',
		});
		try {
			// The helpers are made inside the context: a template never holds an object of the
			// adapter's realm (whose Function constructor could run code outside the context).
			// They reach the adapter through `bridge`, which only takes and returns strings.
			new vm.Script(PRELUDE, { filename: 'prelude.js' }).runInContext(this.context, { timeout: this.timeout });
			new vm.Script(`'use strict';\nconst __template = function (${HELPERS.join(', ')}) {\n${source}\n};`, {
				filename: options.filename || 'template.js',
				lineOffset: -2,
			}).runInContext(this.context, { timeout: this.timeout });
			this.call = new vm.Script(`JSON.stringify(__template(${HELPERS.map(h => `__helpers.${h}`).join(', ')}));`, {
				filename: 'render.js',
			});
		} catch (err) {
			throw new TemplateError(errorMessage(err));
		}
		this.api = null;
		const bridge = (name, argsJson) => {
			try {
				if (typeof name !== 'string' || typeof argsJson !== 'string' || !this.api || !HELPERS.includes(name)) {
					throw new TemplateError('invalid call');
				}
				const args = JSON.parse(argsJson);
				const value = this.api[name](...(Array.isArray(args) ? args : []));
				return JSON.stringify({ v: value === undefined ? null : value });
			} catch (err) {
				return JSON.stringify({ e: errorMessage(err) });
			}
		};
		new vm.Script('__bindHelpers(__bridge);', { filename: 'bind.js' }).runInContext(
			Object.assign(this.context, { __bridge: bridge }),
			{ timeout: this.timeout },
		);
		delete this.context.__bridge;
	}

	/**
	 * Render once with the states in memory.
	 *
	 * @param {Set<string>} missing collects the states that are not in memory yet
	 * @returns {RenderResult} the result
	 */
	renderSync(missing) {
		const ids = new Set();
		let usesTime = false;
		const cache = this.cache;
		/**
		 * @param {any} id state id
		 * @returns {import('./stateCache').CachedState|null} state
		 */
		const read = id => {
			if (!validStateId(id)) {
				throw new TemplateError(`invalid state id: ${JSON.stringify(id)}`);
			}
			ids.add(id);
			const state = cache.state(id);
			if (state === undefined || cache.common(id) === undefined) {
				missing.add(id);
				return null;
			}
			return state;
		};
		/**
		 * @param {any} id state id
		 * @returns {Record<string, any>} common
		 */
		const common = id => {
			read(id);
			return cache.common(id) || {};
		};
		const api = {
			val: id => read(id)?.val ?? null,
			num: id => toNumber(read(id)?.val),
			str: id => {
				const value = read(id)?.val;
				return value === null || value === undefined ? '' : String(value);
			},
			unit: id => String(common(id).unit || ''),
			name: id => nameText(common(id).name),
			ts: id => read(id)?.ts ?? null,
			lc: id => read(id)?.lc ?? null,
			is: (id, expected) => matchesState(read(id)?.val, expected),
			exists: id => {
				const state = read(id);
				return state !== null && state.val !== null && state.val !== undefined;
			},
			now: () => {
				usesTime = true;
				return Date.now();
			},
			time: (format = 'HH:mm') => {
				usesTime = true;
				return formatTime(new Date(), format);
			},
			round: (value, decimals = 0) => {
				const number = toNumber(value);
				if (number === null) {
					return null;
				}
				const factor = 10 ** Math.max(0, Math.min(10, Math.trunc(decimals)));
				return Math.round(number * factor) / factor;
			},
			fixed: (value, decimals = 0) => {
				const number = toNumber(value);
				return number === null ? '' : number.toFixed(Math.max(0, Math.min(10, Math.trunc(decimals))));
			},
			clamp: (value, low, high) => Math.max(low, Math.min(high, Number(value))),
			toNumber,
			isNumber: value => toNumber(value) !== null,
			gradient: (value, stops) => {
				const number = toNumber(value);
				const clean = (Array.isArray(stops) ? stops : [])
					.filter(s => Array.isArray(s) && s.length === 2)
					.map(s => /** @type {[number, number[]]} */ ([Number(s[0]), rgb(s[1])]));
				if (!clean.length) {
					return [255, 255, 255];
				}
				return number === null ? clean[0][1] : colorAt(clean, number);
			},
			hex,
			rgb,
			// An image of the library as a data URI, for `icon`; null when there is none of that name.
			image: imageName => (cache.images ? cache.images(imageName) : null),
			// The screen of the clock rendering it (32 x 8 until the clock tells): one app can suit
			// clocks of every width.
			display: () => {
				const screen = this.display ? this.display() : null;
				return { width: screen ? screen.width : 32, height: screen ? screen.height : 8 };
			},
		};
		this.api = api;
		try {
			const text = this.call.runInContext(this.context, { timeout: this.timeout });
			// Into this realm, and JSON-safe: what is published is JSON.
			const result = typeof text === 'string' ? JSON.parse(text) : undefined;
			return { result, error: null, ids, usesTime };
		} catch (err) {
			return { error: errorMessage(err), ids, usesTime };
		} finally {
			this.api = null;
		}
	}

	/**
	 * Render, loading the states the template reads for the first time.
	 *
	 * @returns {Promise<RenderResult>} the result
	 */
	async render() {
		/** @type {RenderResult|null} */
		let last = null;
		for (let round = 0; round < MAX_LOAD_ROUNDS; round++) {
			const missing = new Set();
			last = this.renderSync(missing);
			if (!missing.size) {
				return last;
			}
			await this.cache.load(missing);
		}
		return /** @type {RenderResult} */ (last);
	}
}

/**
 * @param {unknown} err an error
 * @returns {string} its message, short
 */
function errorMessage(err) {
	if (err && typeof err === 'object' && 'message' in err) {
		const name = 'name' in err && err.name && err.name !== 'Error' ? `${String(err.name)}: ` : '';
		return `${name}${String(err.message)}`.slice(0, 500);
	}
	return String(err).slice(0, 500);
}

/**
 * Check that a template compiles; return why not.
 *
 * @param {string} source the function body
 * @param {InstanceType<typeof import('./stateCache').StateCache>} cache the states
 * @returns {string|null} the error
 */
function compileError(source, cache) {
	try {
		new Template(source, cache);
		return null;
	} catch (err) {
		return errorMessage(err);
	}
}

module.exports = {
	Template,
	TemplateError,
	HELPERS,
	MAX_TEMPLATE,
	toNumber,
	hex,
	rgb,
	matchesState,
	formatTime,
	compileError,
};
