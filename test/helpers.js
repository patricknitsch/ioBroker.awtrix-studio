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

module.exports = { fakeStates, log, timers, sleep };
