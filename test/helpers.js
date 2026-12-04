'use strict';

/*
 * Fakes shared by the unit tests: a state backend, timers and a logger. No network, no ioBroker.
 */

const { StateCache } = require('../lib/stateCache');

/**
 * A state cache over an in-memory object database.
 *
 * @param {Record<string, {val: any, common?: Record<string, any>}>} objects states
 * @returns {{cache: StateCache, set: (id: string, val: any) => void, subscribed: Set<string>}} fakes
 */
function fakeStates(objects) {
	const subscribed = new Set();
	const cache = new StateCache({
		getState: async id =>
			id in objects ? { val: objects[id].val, ts: 1, lc: 1, ack: true, from: '', q: 0 } : null,
		getObject: async id =>
			id in objects
				? /** @type {any} */ ({ _id: id, type: 'state', common: objects[id].common || {}, native: {} })
				: null,
		subscribe: id => subscribed.add(id),
		unsubscribe: id => subscribed.delete(id),
	});
	let lc = 2;
	const set = (/** @type {string} */ id, /** @type {any} */ val) => {
		objects[id] = { ...(objects[id] || {}), val };
		lc++;
		cache.update(id, /** @type {any} */ ({ val, ts: lc, lc, ack: true }));
	};
	return { cache, set, subscribed };
}

const log = /** @type {any} */ ({ debug() {}, info() {}, warn() {}, error() {}, silly() {} });
const timers = { setTimeout, clearTimeout, setInterval, clearInterval };

/**
 * @param {number} ms milliseconds
 * @returns {Promise<void>} after that long
 */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * An adapter with objects and states in memory, enough for the item store.
 *
 * @param {string} [namespace] namespace
 */
function fakeAdapter(namespace = 'awtrix-studio.0') {
	/** @type {Map<string, any>} */
	const objects = new Map();
	/** @type {Map<string, any>} */
	const states = new Map();
	const full = id => (id.startsWith(`${namespace}.`) ? id : `${namespace}.${id}`);
	const copy = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
	const adapter = {
		namespace,
		objects,
		states,
		async getObjectAsync(id) {
			return copy(objects.get(full(id))) || null;
		},
		async setObjectAsync(id, obj) {
			objects.set(full(id), { ...copy(obj), _id: full(id) });
		},
		async setObjectNotExistsAsync(id, obj) {
			if (!objects.has(full(id))) {
				await adapter.setObjectAsync(id, obj);
			}
		},
		async delObjectAsync(id, options) {
			const base = full(id);
			for (const key of [...objects.keys()]) {
				if (key === base || (options && options.recursive && key.startsWith(`${base}.`))) {
					objects.delete(key);
					states.delete(key);
				}
			}
		},
		async getObjectViewAsync(_design, type, { startkey, endkey }) {
			const rows = [...objects.entries()]
				.filter(([id, obj]) => obj.type === type && id >= startkey && id <= endkey)
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([id, obj]) => ({ id, value: copy(obj) }));
			return { rows };
		},
		async getStateAsync(id) {
			return copy(states.get(full(id))) || null;
		},
		async setStateAsync(id, val, ack) {
			states.set(full(id), { val, ack });
		},
		/** Files of the file storage, by "<meta id>/<path>". */
		files: new Map(),
		async setForeignObjectNotExistsAsync(id, obj) {
			if (!objects.has(id)) {
				objects.set(id, { ...copy(obj), _id: id });
			}
		},
		async writeFileAsync(meta, path, data) {
			if (!objects.has(meta)) {
				throw new Error(`no meta object ${meta}`);
			}
			adapter.files.set(`${meta}/${path}`, Buffer.from(data));
		},
		async readFileAsync(meta, path) {
			const data = adapter.files.get(`${meta}/${path}`);
			if (!data) {
				throw new Error('Not exists');
			}
			return { file: data };
		},
		async delFileAsync(meta, path) {
			adapter.files.delete(`${meta}/${path}`);
		},
		async readDirAsync(meta, path) {
			const prefix = `${meta}/${path}/`;
			const entries = [...adapter.files.keys()].filter(k => k.startsWith(prefix));
			if (!entries.length) {
				throw new Error('Not exists');
			}
			return entries.map(k => ({ file: k.slice(prefix.length), isDir: false }));
		},
	};
	return adapter;
}

module.exports = { fakeStates, fakeAdapter, log, timers, sleep };
