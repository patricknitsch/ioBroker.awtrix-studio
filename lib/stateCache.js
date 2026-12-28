'use strict';

/*
 * The ioBroker states the templates read, kept in memory.
 *
 * Templates run synchronously, so the values they read must be at hand: a state read for the
 * first time is reported as missing, loaded, and the template is rendered again. Every state a
 * template reads is subscribed while someone watches it, and only then.
 */

/**
 * @typedef {object} CachedState
 * @property {any} val value (null when the state has none)
 * @property {number} ts time stamp
 * @property {number} lc last change
 * @property {boolean} ack acknowledged
 */

/**
 * @typedef {object} CacheBackend
 * @property {(id: string) => Promise<ioBroker.State|null|undefined>} getState read a state
 * @property {(id: string) => Promise<ioBroker.Object|null|undefined>} getObject read an object
 * @property {(id: string) => void} subscribe subscribe to a state
 * @property {(id: string) => void} unsubscribe stop the subscription
 */

/** A state read without being watched is trusted this long (ms), then read again. */
const UNWATCHED_MAX_AGE = 2000;
/** Longest state id accepted from a template or a form. */
const MAX_ID = 240;
// What ioBroker forbids in ids, plus a few characters that make no sense in one.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_RE = /[\x00-\x1f*?"'`[\]\\,;<>\s]/;

/**
 * True for an id that may name an ioBroker state.
 *
 * @param {any} id the id
 * @returns {boolean} valid
 */
function validStateId(id) {
	return (
		typeof id === 'string' &&
		id.length > 2 &&
		id.length <= MAX_ID &&
		id.includes('.') &&
		!id.startsWith('.') &&
		!id.endsWith('.') &&
		!FORBIDDEN_RE.test(id)
	);
}

class StateCache {
	/**
	 * @param {CacheBackend} backend how states are read and subscribed
	 */
	constructor(backend) {
		this.backend = backend;
		this.states = new Map();
		this.objects = new Map();
		this.watchers = new Map();
		this.loading = new Map();
		this.loadedAt = new Map();
		/**
		 * The images of the library, by name, as data URIs (set by the adapter; none in tests).
		 *
		 * @type {((name: any) => string|null)|null}
		 */
		this.images = null;
	}

	/**
	 * Forget a state that nobody watches once it is too old: nothing keeps it up to date.
	 *
	 * @param {string} id state id
	 */
	expire(id) {
		if (this.watchers.has(id)) {
			return;
		}
		const at = this.loadedAt.get(id);
		if (at === undefined || Date.now() - at > UNWATCHED_MAX_AGE) {
			this.states.delete(id);
			this.objects.delete(id);
			this.loadedAt.delete(id);
		}
	}

	/**
	 * Whether the state and object of an id are in memory.
	 *
	 * @param {string} id state id
	 * @returns {boolean} loaded
	 */
	has(id) {
		this.expire(id);
		return this.states.has(id) && this.objects.has(id);
	}

	/**
	 * @param {string} id state id
	 * @returns {CachedState|null|undefined} the state (undefined: not loaded)
	 */
	state(id) {
		this.expire(id);
		return this.states.get(id);
	}

	/**
	 * @param {string} id state id
	 * @returns {Record<string, any>|null|undefined} `common` of the object (undefined: not loaded)
	 */
	common(id) {
		this.expire(id);
		return this.objects.get(id);
	}

	/**
	 * Load states and objects that are not in memory yet.
	 *
	 * @param {Iterable<string>} ids state ids
	 * @returns {Promise<void>}
	 */
	async load(ids) {
		if (this.loadedAt.size > 1000) {
			[...this.loadedAt.keys()].forEach(id => this.expire(id));
		}
		const pending = [];
		for (const id of ids) {
			if (!validStateId(id) || this.has(id)) {
				continue;
			}
			let promise = this.loading.get(id);
			if (!promise) {
				promise = this._load(id).finally(() => this.loading.delete(id));
				this.loading.set(id, promise);
			}
			pending.push(promise);
		}
		await Promise.all(pending);
	}

	/**
	 * @param {string} id state id
	 */
	async _load(id) {
		/** @type {{val: ioBroker.StateValue, ts: number, lc: number, ack: boolean}|null} */
		let state = null;
		/** @type {Record<string, any>|null} */
		let common = null;
		try {
			const [s, o] = await Promise.all([this.backend.getState(id), this.backend.getObject(id)]);
			state = s ? { val: s.val ?? null, ts: s.ts, lc: s.lc, ack: s.ack } : null;
			common = o && o.common ? o.common : null;
		} catch {
			// A state that cannot be read counts as missing.
		}
		// A change may have arrived while loading: it is newer.
		if (!this.states.has(id)) {
			this.states.set(id, state);
		}
		this.objects.set(id, common);
		this.loadedAt.set(id, Date.now());
	}

	/**
	 * Call `listener` whenever one of `ids` changes. Returns the function that stops it.
	 *
	 * @param {Iterable<string>} ids state ids
	 * @param {(id: string) => void} listener listener
	 * @returns {() => void} stop
	 */
	watch(ids, listener) {
		const list = [...new Set(ids)].filter(validStateId);
		for (const id of list) {
			let set = this.watchers.get(id);
			if (!set) {
				set = new Set();
				this.watchers.set(id, set);
				this.backend.subscribe(id);
			}
			set.add(listener);
		}
		return () => {
			for (const id of list) {
				const set = this.watchers.get(id);
				if (!set) {
					continue;
				}
				set.delete(listener);
				if (!set.size) {
					this.watchers.delete(id);
					this.backend.unsubscribe(id);
					// Not watched any more: the value would go stale.
					this.states.delete(id);
					this.objects.delete(id);
					this.loadedAt.delete(id);
				}
			}
		};
	}

	/**
	 * A state changed (from the adapter's stateChange).
	 *
	 * @param {string} id state id
	 * @param {ioBroker.State|null|undefined} state the state
	 */
	update(id, state) {
		const set = this.watchers.get(id);
		if (!set) {
			return;
		}
		const previous = this.states.get(id);
		const next = state ? { val: state.val ?? null, ts: state.ts, lc: state.lc, ack: state.ack } : null;
		this.states.set(id, next);
		// Only a new value can change what is shown: a refreshed time stamp cannot,
		// unless a template reads it (ts/lc), which is rare: those see it with the next value.
		if (previous && next && previous.val === next.val && previous.lc === next.lc) {
			return;
		}
		for (const listener of [...set]) {
			listener(id);
		}
	}

	/**
	 * An object changed (its unit, name or states).
	 *
	 * @param {string} id object id
	 * @param {ioBroker.Object|null|undefined} obj the object
	 */
	updateObject(id, obj) {
		if (!this.watchers.has(id)) {
			return;
		}
		this.objects.set(id, obj && obj.common ? obj.common : null);
		for (const listener of [...(this.watchers.get(id) || [])]) {
			listener(id);
		}
	}
}

module.exports = { StateCache, validStateId };
