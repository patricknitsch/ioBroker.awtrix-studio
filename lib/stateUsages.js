'use strict';

/*
 * Answer to the message `getStateUsages` of admin >= 8.3.28 with js-controller 8 (objects tab, column and tab
 * "Used in"): the states the apps, indicators and notifications of the studio tab use.
 *
 * - simple mode: the states picked in the item (value, icon, progress, trigger, segments)
 * - template mode: the states the template read in its last render on a clock (seen at runtime)
 *
 * Declared in io-package.json → common.supportedMessages.stateUsages. A click on an entry opens the item's
 * object (awtrix-studio.0.items.<folder>.<name>). While the instance is stopped, lib/stateUsagesCollector.js
 * gives the same answer without the states read at runtime (common.stateUsagesCollector).
 */

const C = require('./constants');
const { itemPath, ROOT } = require('./itemStore');

const CONF = C.CONF;

const COMMAND = 'getStateUsages';

/** Fields of an item that hold a state id, with how the item uses it. */
const FIELDS = [
	{ key: CONF.ENTITY_ID, label: 'value', access: ['read', 'trigger'] },
	{ key: CONF.ICON_ENTITY, label: 'icon', access: ['read', 'trigger'] },
	{ key: CONF.PROGRESS_ENTITY, label: 'progress', access: ['read', 'trigger'] },
	{ key: CONF.TRIGGER_ENTITY, label: 'trigger', access: ['read', 'trigger'] },
];

const TEXTS = {
	en: {
		[C.KIND_APP]: 'App',
		[C.KIND_INDICATOR]: 'Indicator',
		[C.KIND_NOTIFICATION]: 'Notification',
		value: 'Value',
		icon: 'Icon',
		progress: 'Progress',
		trigger: 'Trigger',
		segment: 'Segment',
		template: 'Template',
	},
	de: {
		[C.KIND_APP]: 'App',
		[C.KIND_INDICATOR]: 'Indikator',
		[C.KIND_NOTIFICATION]: 'Benachrichtigung',
		value: 'Wert',
		icon: 'Symbol',
		progress: 'Fortschritt',
		trigger: 'Auslöser',
		segment: 'Segment',
		template: 'Vorlage',
	},
};

/**
 * @param {unknown} message the message of admin
 * @returns {{ids?: string[], lang: string}} the request; an invalid message asks for everything
 */
function toRequest(message) {
	const msg = message && typeof message === 'object' ? /** @type {Record<string, unknown>} */ (message) : {};
	/** @type {{ids?: string[], lang: string}} */
	const out = { lang: typeof msg.lang === 'string' && msg.lang ? msg.lang : 'en' };
	if (Array.isArray(msg.ids)) {
		out.ids = msg.ids.filter(id => typeof id === 'string' && id !== '');
	}
	return out;
}

/**
 * @typedef {object} StateUsage
 * @property {string} id state id
 * @property {string[]} where item kind and name, field
 * @property {string[]} access read / trigger
 * @property {string} objectId the item's object, opened by a click
 * @property {true} [runtime] read by a template at runtime, not picked in the item
 */

/**
 * @param {object} source what the instance runs
 * @param {string} source.namespace e.g. awtrix-studio.0
 * @param {import('./clockManager').Item[]} source.items all items
 * @param {Map<string, Set<string>>} [source.templateIds] item id → states its template read on a clock
 * @param {unknown} message the request of admin ({ids?, lang?})
 * @returns {{version: 1, usages: StateUsage[]}} the answer
 */
function collectStateUsages(source, message) {
	const request = toRequest(message);
	const t = TEXTS[/** @type {'en'|'de'} */ (request.lang)] || TEXTS.en;
	const wanted = request.ids ? new Set(request.ids) : null;
	/** @type {StateUsage[]} */
	const usages = [];
	const seen = new Set();

	/**
	 * @param {import('./clockManager').Item} item item
	 * @param {unknown} id state id
	 * @param {string} field shown field
	 * @param {string[]} access access
	 * @param {boolean} runtime read at runtime
	 */
	const add = (item, id, field, access, runtime) => {
		const sid = typeof id === 'string' ? id.trim() : '';
		const path = itemPath(item.id);
		const key = `${item.id}\n${sid}\n${field}`;
		if (!sid || path === null || seen.has(key) || (wanted && !wanted.has(sid))) {
			return;
		}
		seen.add(key);
		/** @type {StateUsage} */
		const usage = {
			id: sid,
			where: [`${t[item.kind] || item.kind}: ${item.title}`, field],
			access,
			objectId: `${source.namespace}.${ROOT}.${path}`,
		};
		if (runtime) {
			usage.runtime = true;
		}
		usages.push(usage);
	};

	for (const item of source.items || []) {
		const data = item && item.data;
		if (!data || typeof data !== 'object') {
			continue;
		}
		const picked = new Set();
		for (const field of FIELDS) {
			add(item, data[field.key], t[field.label], field.access, false);
			picked.add(data[field.key]);
		}
		const segments = Array.isArray(data[CONF.SEGMENTS]) ? data[CONF.SEGMENTS] : [];
		segments.forEach((segment, index) => {
			if (segment && typeof segment === 'object') {
				add(item, segment[CONF.ENTITY_ID], `${t.segment} ${index + 2}: ${t.value}`, ['read', 'trigger'], false);
				picked.add(segment[CONF.ENTITY_ID]);
			}
		});
		// what a template read; a simple item's generated template reads its picked states again
		for (const id of source.templateIds?.get(item.id) || []) {
			if (!picked.has(id)) {
				add(item, id, t.template, ['read', 'trigger'], true);
			}
		}
	}

	return { version: 1, usages };
}

module.exports = { COMMAND, collectStateUsages, toRequest };
