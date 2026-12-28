'use strict';

/*
 * Notifications: a message shown on the clock when a state enters a value.
 *
 * An app lives on the clock and is kept up to date. A notification is an event: it is sent when its
 * state *enters* the chosen value, and taken off again when the state leaves it (if asked to). It
 * carries a name and is dismissed by it, so it never takes down a notification of another script.
 *
 * Ported from Awtrix Studio for Home Assistant (notifications.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const C = require('./constants');
const { CONF } = C;
const { parsePages } = require('./pages');
const { buildLinesTemplate } = require('./simpleTemplates');
const { Template, matchesState } = require('./templateEngine');

class InvalidNotificationError extends Error {}

/** What belongs to the notification itself, not to what it shows. */
const NOTIFICATION_KEYS = new Set([
	CONF.NOTIFICATION_NAME,
	CONF.TRIGGER_ENTITY,
	CONF.TRIGGER_STATE,
	CONF.DISMISS_ON_CLEAR,
	CONF.DURATION,
	CONF.HOLD,
	CONF.COOLDOWN,
	CONF.REPEAT,
	CONF.STACK,
	CONF.SOUND,
]);

/**
 * @typedef {object} NotificationConfig
 * @property {string} name name
 * @property {string} triggerId the state that triggers it
 * @property {string} triggerState the value it waits for
 * @property {boolean} dismissOnClear take it off when the state leaves the value
 * @property {string} mode simple or template
 * @property {Record<string, any>} content what a simple notification shows
 * @property {number} duration seconds
 * @property {boolean} hold stays until dismissed
 * @property {number} repeat scroll repeats
 * @property {number} cooldown minutes during which a new trigger is ignored
 * @property {boolean} stack queue behind other notifications
 * @property {string} sound sound
 * @property {string} template template mode
 */

/**
 * Read a stored notification (already validated).
 *
 * @param {Record<string, any>} data stored data
 * @returns {NotificationConfig} config
 */
function configFromData(data) {
	return {
		name: String(data[CONF.NOTIFICATION_NAME]),
		triggerId: String(data[CONF.TRIGGER_ENTITY]),
		triggerState: String(data[CONF.TRIGGER_STATE] ?? C.DEFAULT_TRIGGER_STATE),
		dismissOnClear: Boolean(data[CONF.DISMISS_ON_CLEAR] ?? true),
		mode: String(data[CONF.MODE] ?? C.MODE_SIMPLE),
		content: Object.fromEntries(Object.entries(data).filter(([key]) => !NOTIFICATION_KEYS.has(key))),
		duration: Math.trunc(Number(data[CONF.DURATION] ?? C.DEFAULT_NOTIFICATION_DURATION)),
		hold: Boolean(data[CONF.HOLD]),
		repeat: Math.trunc(Number(data[CONF.REPEAT] ?? 0)),
		cooldown: Math.trunc(Number(data[CONF.COOLDOWN] ?? 0)),
		stack: Boolean(data[CONF.STACK] ?? true),
		sound: String(data[CONF.SOUND] || ''),
		template: String(data[CONF.TEMPLATE] || ''),
	};
}

/**
 * The template that renders what a notification shows.
 *
 * @param {NotificationConfig} config config
 * @returns {string} template
 */
function notificationTemplate(config) {
	return config.mode === C.MODE_TEMPLATE ? config.template : buildLinesTemplate(config.content);
}

/**
 * Turn a page, as an app would show it, into a notification (AWTRIX NG keys).
 *
 * @param {NotificationConfig} config config
 * @param {Record<string, any>} page page
 * @returns {Record<string, any>} payload
 */
function wrapPage(config, page) {
	/** @type {Record<string, any>} */
	const payload = {
		...page,
		name: config.name,
		hold: config.hold,
		stack: config.stack,
		durationMs: config.duration * 1000,
	};
	if (config.repeat > 0) {
		payload.repeat = config.repeat;
	}
	if (config.sound) {
		payload.sound = config.sound;
	}
	return payload;
}

/**
 * The message for a rendered page, by mode. A template owns every key but the name.
 *
 * @param {NotificationConfig} config config
 * @param {Record<string, any>} page page
 * @returns {Record<string, any>} payload
 */
function buildMessage(config, page) {
	if (config.mode === C.MODE_TEMPLATE) {
		return { ...page, name: config.name };
	}
	return wrapPage(config, page);
}

/**
 * Render the message to send now; throw InvalidNotificationError.
 *
 * @param {InstanceType<typeof import('./stateCache').StateCache>} cache states
 * @param {NotificationConfig} config config
 * @param {() => {width: number, height: number}} [display] the clock's screen, for display()
 * @returns {Promise<Record<string, any>>} payload
 */
async function renderPayload(cache, config, display) {
	let result;
	try {
		result = await new Template(notificationTemplate(config), cache, {
			filename: `${config.name}.js`,
			display,
		}).render();
	} catch (err) {
		throw new InvalidNotificationError(err instanceof Error ? err.message : String(err));
	}
	if (result.error) {
		throw new InvalidNotificationError(result.error);
	}
	let pages;
	try {
		pages = parsePages(result.result);
	} catch (err) {
		throw new InvalidNotificationError(err instanceof Error ? err.message : String(err));
	}
	if (!pages.length) {
		throw new InvalidNotificationError('nothing to show (the state has no value, or is hidden by its options)');
	}
	return buildMessage(config, pages[0]);
}

/**
 * Wait this long (ms) after the trigger before the notification is rendered: adapters write the
 * states of one update one after another (hass writes an entity's state before its attributes), and
 * the template may read the ones that come after the trigger.
 */
const SETTLE_MS = 500;

class NotificationRule {
	/**
	 * @param {object} deps dependencies
	 * @param {InstanceType<typeof import('./driver').AwtrixNGDriver>} deps.driver driver
	 * @param {InstanceType<typeof import('./stateCache').StateCache>} deps.cache states
	 * @param {import('./liveApp').Timers} deps.timers timers
	 * @param {ioBroker.Logger} deps.log logger
	 * @param {(topic: string, payload: string) => Promise<string|null>} deps.publish publish; returns an error
	 * @param {() => {width: number, height: number}} [deps.display] the clock's screen, for display()
	 * @param {NotificationConfig} config config
	 */
	constructor(deps, config) {
		this.driver = deps.driver;
		this.cache = deps.cache;
		this.timers = deps.timers;
		this.log = deps.log;
		this.publishCb = deps.publish;
		this.display = deps.display;
		this.config = config;
		this.enabled = false;
		this.active = false;
		this.error = null;
		this.clockError = null;
		this.lastSent = null;
		this.unwatch = null;
		this.testTimer = null;
		this.sendTimer = null;
		this.previous = undefined;
		this.listeners = new Set();
	}

	get name() {
		return this.config.name;
	}

	/** @returns {string|null} why the last notification could not be sent */
	get lastError() {
		return this.error || this.clockError;
	}

	/**
	 * @param {() => void} listener listener
	 * @returns {() => void} remove
	 */
	addListener(listener) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	notify() {
		for (const listener of [...this.listeners]) {
			listener();
		}
	}

	/**
	 * @param {string|null} error the clock's refusal (null: accepted)
	 */
	setClockError(error) {
		if (error !== this.clockError) {
			this.clockError = error;
			this.notify();
		}
	}

	/** Start watching the state. */
	async enable() {
		if (this.enabled) {
			return;
		}
		this.enabled = true;
		const id = this.config.triggerId;
		await this.cache.load([id]);
		this.previous = this.cache.state(id)?.val ?? null;
		this.unwatch = this.cache.watch([id], () => this.onState());
		this.notify();
	}

	/**
	 * Stop watching; take the notification off the clock if asked to.
	 *
	 * @param {{remove: boolean}} options options
	 */
	async disable(options) {
		const wasEnabled = this.enabled;
		this.enabled = false;
		this.cancelSend();
		if (this.unwatch) {
			this.unwatch();
			this.unwatch = null;
		}
		if (options.remove && wasEnabled) {
			await this.removeFromClock();
		}
		if (wasEnabled) {
			this.notify();
		}
	}

	/**
	 * @param {NotificationConfig} config config
	 */
	async updateConfig(config) {
		const wasEnabled = this.enabled;
		if (wasEnabled) {
			await this.disable({ remove: false });
		}
		this.config = config;
		if (wasEnabled) {
			await this.enable();
		}
	}

	/** Take the notification off the clock (dismissed by name: harmless when it is not shown). */
	async removeFromClock() {
		if (this.testTimer) {
			this.timers.clearTimeout(this.testTimer);
			this.testTimer = null;
		}
		const [topic, payload] = this.driver.dismissMessage(this.name);
		await this.publishCb(topic, payload);
		this.active = false;
	}

	async shutdown() {
		await this.disable({ remove: false });
		if (this.testTimer) {
			this.timers.clearTimeout(this.testTimer);
			this.testTimer = null;
		}
	}

	onState() {
		if (!this.enabled) {
			return;
		}
		const value = this.cache.state(this.config.triggerId)?.val ?? null;
		const old = this.previous;
		this.previous = value;
		// A state that was not there, or had no value yet, is not a change.
		const wasKnown = old !== null && old !== undefined;
		const want = this.config.triggerState;
		const entering = wasKnown && matchesState(value, want) && !matchesState(old, want);
		const leaving = matchesState(old, want) && !matchesState(value, want);
		if (entering && this.coolingDown()) {
			this.log.debug(`Notification '${this.name}' ignored: shown too recently`);
		} else if (entering) {
			// Let the states written with the trigger arrive first.
			this.cancelSend();
			this.sendTimer = this.timers.setTimeout(() => {
				this.sendTimer = null;
				if (this.enabled) {
					this.send().catch(err => this.log.debug(`Notification '${this.name}': ${err}`));
				}
			}, SETTLE_MS);
		} else if (leaving && this.config.dismissOnClear) {
			this.cancelSend();
			this.removeFromClock()
				.then(() => this.notify())
				.catch(err => this.log.debug(`Notification '${this.name}': ${err}`));
		}
	}

	/** Drop a notification waiting to be sent. */
	cancelSend() {
		if (this.sendTimer) {
			this.timers.clearTimeout(this.sendTimer);
			this.sendTimer = null;
		}
	}

	coolingDown() {
		if (this.config.cooldown <= 0 || !this.lastSent) {
			return false;
		}
		return Date.now() - this.lastSent.getTime() < this.config.cooldown * 60000;
	}

	/**
	 * Send the notification now.
	 *
	 * @returns {Promise<string|null>} why it was not sent
	 */
	async send() {
		let payload;
		try {
			payload = await renderPayload(this.cache, this.config, this.display);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.setError(message);
			this.log.warn(`Notification '${this.name}': ${message}`);
			return message;
		}
		const error = await this.publishCb(this.driver.notifyTopic, JSON.stringify(payload));
		if (error) {
			this.setError(error);
			return error;
		}
		this.setError(null);
		this.active = true;
		this.lastSent = new Date();
		this.notify();
		return null;
	}

	/**
	 * Send it, then take it off after a few seconds (a held one would stay).
	 *
	 * @returns {Promise<string|null>} why it was not sent
	 */
	async test() {
		const error = await this.send();
		if (error) {
			return error;
		}
		if (this.testTimer) {
			this.timers.clearTimeout(this.testTimer);
		}
		this.testTimer = this.timers.setTimeout(() => {
			this.testTimer = null;
			this.removeFromClock()
				.then(() => this.notify())
				.catch(() => undefined);
		}, C.NOTIFICATION_TEST_DURATION);
		return null;
	}

	/**
	 * @param {string|null} error error
	 */
	setError(error) {
		if (error !== this.error) {
			this.error = error;
			this.notify();
		}
	}
}

module.exports = {
	NotificationRule,
	SETTLE_MS,
	InvalidNotificationError,
	configFromData,
	notificationTemplate,
	buildMessage,
	renderPayload,
};
