'use strict';

/*
 * Export and import apps, indicators and notifications between clocks (and installations).
 *
 * The file is JSON: {"awtrix_studio": 1, "items": [{"type": "app", "mode": "simple", ...}, ...]}.
 * Each item holds the same settings as the stored item. An imported file is untrusted: every item
 * goes through the same validation as the studio tab, and only whitelisted settings are kept.
 *
 * Ported from Awtrix Studio for Home Assistant (transfer.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 * The format is the same, but its states are ioBroker state ids: a file from Home Assistant can be
 * read, and its entities are listed as missing.
 */

const C = require('./constants');
const { CONF } = C;
const { FIRMWARE_NG } = require('./driver');
const { appSegments } = require('./simpleTemplates');
const { StateCache, validStateId } = require('./stateCache');
const { Template } = require('./templateEngine');
const { Invalid, normalize, normalizeNotification } = require('./validation');

const FORMAT_KEY = 'awtrix_studio';
const FORMAT_VERSION = 1;
const MAX_ITEMS = 64;
const ACTION_ADD = 'add';
const ACTION_REPLACE = 'replace';
const ACTION_SKIP = 'skip';
const ACTIONS = [ACTION_ADD, ACTION_REPLACE, ACTION_SKIP];

/** What names an item of each kind on a clock. */
const NAME_KEYS = {
	[C.KIND_APP]: CONF.APP_NAME,
	[C.KIND_INDICATOR]: CONF.INDICATOR,
	[C.KIND_NOTIFICATION]: CONF.NOTIFICATION_NAME,
};

/** The key of the name an item is known by everywhere (an indicator's position is NAME_KEYS'). */
const ID_KEYS = {
	[C.KIND_APP]: CONF.APP_NAME,
	[C.KIND_INDICATOR]: CONF.INDICATOR_NAME,
	[C.KIND_NOTIFICATION]: CONF.NOTIFICATION_NAME,
};

class InvalidDocumentError extends Error {
	/**
	 * @param {string} key error key
	 */
	constructor(key) {
		super(key);
		this.key = key;
	}
}

/**
 * The export of some (or all) items of a clock.
 *
 * @param {import('./clockManager').Item[]} items items
 * @param {string[]|null} ids which ones (null: all)
 * @returns {Record<string, any>} document
 */
function exportDocument(items, ids) {
	return {
		[FORMAT_KEY]: FORMAT_VERSION,
		items: items
			.filter(item => !ids || ids.includes(item.id))
			.map(item => {
				/** @type {Record<string, any>} */
				const out = { type: item.kind, ...item.data };
				if (out[CONF.MODE] === C.MODE_TEMPLATE) {
					out.firmware = FIRMWARE_NG;
					out.template_language = 'javascript';
				}
				return out;
			}),
	};
}

/**
 * The raw items of an export, or throw InvalidDocumentError.
 *
 * @param {any} document document
 * @returns {Record<string, any>[]} items
 */
function parseDocument(document) {
	if (!document || typeof document !== 'object' || Array.isArray(document) || !(FORMAT_KEY in document)) {
		throw new InvalidDocumentError('not_an_export');
	}
	const version = document[FORMAT_KEY];
	if (!Number.isInteger(version)) {
		throw new InvalidDocumentError('not_an_export');
	}
	if (version > FORMAT_VERSION) {
		throw new InvalidDocumentError('newer_version');
	}
	const items = document.items;
	if (!Array.isArray(items) || !items.length) {
		throw new InvalidDocumentError('no_items');
	}
	if (items.length > MAX_ITEMS) {
		throw new InvalidDocumentError('too_many_items');
	}
	return items.map(item => (item && typeof item === 'object' && !Array.isArray(item) ? item : {}));
}

/**
 * @param {string} name name
 * @param {Set<string>} taken taken names
 * @param {string} fallback base when empty
 * @returns {string} a free name
 */
function freeName(name, taken, fallback) {
	const base = name.slice(0, 28) || fallback;
	for (let number = 2; number < 1000; number++) {
		const candidate = `${base}_${number}`;
		if (!taken.has(candidate)) {
			return candidate;
		}
	}
	return base;
}

/**
 * The states an item reads.
 *
 * @param {Record<string, any>} data item data
 * @param {string} kind kind
 * @param {InstanceType<typeof StateCache>} scratch a cache used only for this
 * @returns {Promise<Set<string>>} ids
 */
async function usedStates(data, kind, scratch) {
	const used = new Set();
	if (kind === C.KIND_NOTIFICATION) {
		used.add(data[CONF.TRIGGER_ENTITY]);
	}
	if (data[CONF.MODE] === C.MODE_SIMPLE) {
		for (const segment of appSegments(data)) {
			if (segment[CONF.ENTITY_ID]) {
				used.add(segment[CONF.ENTITY_ID]);
			}
		}
		for (const key of [CONF.ICON_ENTITY, CONF.PROGRESS_ENTITY]) {
			if (data[key]) {
				used.add(data[key]);
			}
		}
	} else {
		try {
			const result = await new Template(data[CONF.TEMPLATE], scratch).render();
			result.ids.forEach(id => used.add(id));
		} catch {
			// A template that does not compile reads nothing.
		}
	}
	return used;
}

/**
 * @typedef {object} ImportPlan
 * @property {number} index position in the file
 * @property {string|null} kind kind
 * @property {string|null} mode mode
 * @property {string} name name in the file
 * @property {string} action add, replace or skip
 * @property {string|null} target name or number it goes to
 * @property {string|null} replaces id of the item it replaces
 * @property {Record<string, any>|null} data clean data
 * @property {string|null} error why it is skipped
 * @property {string} detail more detail
 * @property {string[]} warnings warnings
 * @property {string[]} missing_entities states it reads that do not exist here
 * @property {string|null} template its template, to read before accepting
 */

/**
 * What the tab needs to show a plan.
 *
 * @param {ImportPlan} plan plan
 * @returns {Record<string, any>} plain object
 */
function planToDict(plan) {
	return {
		index: plan.index,
		kind: plan.kind,
		mode: plan.mode,
		name: plan.name,
		action: plan.action,
		target: plan.target,
		replaces: plan.replaces !== null,
		error: plan.error,
		detail: plan.detail,
		warnings: plan.warnings,
		missing_entities: plan.missing_entities,
		template: plan.template,
	};
}

/**
 * Decide what to do with each item, validating it for this clock.
 *
 * @param {object} ctx context
 * @param {import('./clockManager').Item[]} ctx.items the clock's items
 * @param {import('./clockManager').Item[]} [ctx.allItems] the items of all clocks (names are shared)
 * @param {InstanceType<typeof StateCache>} ctx.cache states (to compile templates)
 * @param {import('./stateCache').CacheBackend} ctx.backend how states are read
 * @param {Record<string, any>[]} rawItems items of the file
 * @param {Record<string, any>[]|null} choices the user's choices
 * @returns {Promise<ImportPlan[]>} plans
 */
async function planImport(ctx, rawItems, choices) {
	const allItems = ctx.allItems || ctx.items;
	const existingNames = {};
	for (const kind of [C.KIND_APP, C.KIND_NOTIFICATION]) {
		existingNames[kind] = new Map(
			allItems.filter(item => item.kind === kind).map(item => [String(item.data[NAME_KEYS[kind]]), item.id]),
		);
	}
	// Indicator names (shared by the clocks), as taken so far.
	const indicatorNames = new Set(
		allItems
			.filter(item => item.kind === C.KIND_INDICATOR)
			.map(item => String(item.data[CONF.INDICATOR_NAME] || item.data[CONF.INDICATOR])),
	);
	const existingIndicators = new Map(
		ctx.items
			.filter(item => item.kind === C.KIND_INDICATOR)
			.map(item => [String(item.data[CONF.INDICATOR]), item.id]),
	);
	const claimed = {
		[C.KIND_APP]: new Set(existingNames[C.KIND_APP].keys()),
		[C.KIND_NOTIFICATION]: new Set(existingNames[C.KIND_NOTIFICATION].keys()),
	};
	const claimedIndicators = new Set();
	const replaced = new Set();
	const plans = [];
	const scratch = new StateCache({ ...ctx.backend, subscribe: () => undefined, unsubscribe: () => undefined });

	for (let index = 0; index < rawItems.length; index++) {
		const raw = rawItems[index];
		const choice = choices && choices[index] && typeof choices[index] === 'object' ? choices[index] : {};
		const kind = typeof raw.type === 'string' && C.KINDS.includes(raw.type) ? raw.type : null;
		const mode = [C.MODE_SIMPLE, C.MODE_TEMPLATE].includes(raw[CONF.MODE]) ? raw[CONF.MODE] : null;
		const isNamed = kind === C.KIND_APP || kind === C.KIND_NOTIFICATION;
		const rawName = kind ? raw[NAME_KEYS[kind]] : null;
		const name = typeof rawName === 'string' || typeof rawName === 'number' ? String(rawName).slice(0, 64) : '';
		/** @type {ImportPlan} */
		const plan = {
			index,
			kind,
			mode,
			name,
			action: ACTION_ADD,
			target: null,
			replaces: null,
			data: null,
			error: null,
			detail: '',
			warnings: [],
			missing_entities: [],
			template: null,
		};
		plans.push(plan);
		if (!kind) {
			plan.action = ACTION_SKIP;
			plan.error = 'unknown_type';
			continue;
		}
		if (mode === C.MODE_TEMPLATE) {
			plan.template = typeof raw[CONF.TEMPLATE] === 'string' ? raw[CONF.TEMPLATE] : null;
			if (raw.firmware !== FIRMWARE_NG || raw.template_language !== 'javascript') {
				plan.warnings.push('other_firmware');
			}
		}
		let action = ACTIONS.includes(choice.action) ? choice.action : null;
		if (action === ACTION_SKIP) {
			plan.action = ACTION_SKIP;
			continue;
		}
		const requested = choice.target;
		let target;
		let taken;
		if (isNamed) {
			const names = claimed[kind];
			target = typeof requested === 'string' ? requested : name;
			taken = existingNames[kind].get(target);
			if (action === null) {
				if (names.has(target) || !C.APP_NAME_RE.test(target || '')) {
					const fallback = kind === C.KIND_NOTIFICATION ? 'notification' : 'app';
					const clean = (target || fallback).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32);
					target = clean && !names.has(clean) ? clean : freeName(clean, names, fallback);
					taken = undefined;
				}
				action = ACTION_ADD;
			}
			if (action === ACTION_REPLACE && taken === undefined) {
				action = ACTION_ADD;
			}
			if (action === ACTION_ADD && names.has(target)) {
				plan.action = ACTION_SKIP;
				plan.target = target;
				plan.error = 'app_name_exists';
				continue;
			}
			names.add(target);
		} else {
			target = C.INDICATORS.includes(requested) ? requested : name;
			if (!C.INDICATORS.includes(target)) {
				plan.action = ACTION_SKIP;
				plan.error = 'invalid_value';
				continue;
			}
			if (action === null) {
				if (existingIndicators.has(target) || claimedIndicators.has(target)) {
					const free = C.INDICATORS.filter(n => !existingIndicators.has(n) && !claimedIndicators.has(n));
					if (free.length) {
						target = free[0];
						action = ACTION_ADD;
					} else {
						action = ACTION_REPLACE;
					}
				} else {
					action = ACTION_ADD;
				}
			}
			if (claimedIndicators.has(target)) {
				plan.action = ACTION_SKIP;
				plan.target = target;
				plan.error = 'indicator_in_use';
				continue;
			}
			taken = existingIndicators.get(target);
			if (action === ACTION_REPLACE && taken === undefined) {
				action = ACTION_ADD;
			}
			if (action === ACTION_ADD && taken !== undefined) {
				plan.action = ACTION_SKIP;
				plan.target = target;
				plan.error = 'indicator_in_use';
				continue;
			}
			claimedIndicators.add(target);
		}
		plan.action = action;
		plan.target = target;
		plan.replaces = action === ACTION_REPLACE && taken !== undefined ? taken : null;
		if (plan.replaces !== null) {
			if (replaced.has(plan.replaces)) {
				plan.action = ACTION_SKIP;
				plan.error = isNamed ? 'app_name_exists' : 'indicator_in_use';
				continue;
			}
			replaced.add(plan.replaces);
		}
		const data = { ...raw };
		delete data.type;
		delete data.firmware;
		delete data.template_language;
		data[NAME_KEYS[kind]] = target;
		const existing = plan.replaces ? allItems.find(item => item.id === plan.replaces)?.data || null : null;
		if (kind === C.KIND_INDICATOR && !existing) {
			// A new indicator: the name of the file if it is free, else one made free.
			const given = typeof raw[ID_KEYS[kind]] === 'string' ? raw[ID_KEYS[kind]] : '';
			let wanted = C.APP_NAME_RE.test(given) ? given : target;
			if (indicatorNames.has(wanted)) {
				wanted = freeName(wanted, indicatorNames, 'indicator');
			}
			indicatorNames.add(wanted);
			data[CONF.INDICATOR_NAME] = wanted;
		}
		const normalizeCtx = { cache: ctx.cache, taken: () => false, existing };
		try {
			plan.data =
				kind === C.KIND_NOTIFICATION
					? normalizeNotification(data, normalizeCtx)
					: normalize(kind, data, normalizeCtx);
		} catch (err) {
			if (err instanceof Invalid) {
				plan.action = ACTION_SKIP;
				plan.error = err.key;
				plan.detail = err.detail;
				continue;
			}
			throw err;
		}
		const used = await usedStates(plan.data, kind, scratch);
		const missing = [];
		for (const id of [...used].sort()) {
			if (!validStateId(id)) {
				missing.push(String(id));
				continue;
			}
			try {
				const obj = await ctx.backend.getObject(id);
				if (!obj) {
					missing.push(id);
				}
			} catch {
				missing.push(id);
			}
		}
		plan.missing_entities = missing;
	}
	return plans;
}

module.exports = {
	FORMAT_KEY,
	FORMAT_VERSION,
	MAX_ITEMS,
	ACTION_ADD,
	ACTION_REPLACE,
	ACTION_SKIP,
	InvalidDocumentError,
	exportDocument,
	parseDocument,
	planImport,
	planToDict,
};
