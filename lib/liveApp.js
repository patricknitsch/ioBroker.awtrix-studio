'use strict';

/*
 * A live app: one template rendered into AWTRIX pages and kept on the clock.
 * Indicators use the same engine: a single page published to their own topic.
 *
 * Nothing in here writes states: rendering reads the state cache, publishing goes straight to
 * MQTT, timers are the adapter's. However often an app updates, it leaves no trace in the
 * history or the object database.
 *
 * Ported from Awtrix Studio for Home Assistant (live_app.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const { DATA_CHANGE_COOLDOWN } = require('./constants');
const { applyDisplay } = require('./display');
const { InvalidPagesError, parsePages, serializePage } = require('./pages');
const { Template } = require('./templateEngine');

/** Placeholder shown when an app has no page and is not hidden. */
const BLANK_PAGE = '{}';

/**
 * @typedef {object} Timers
 * @property {(cb: () => void, ms: number) => any} setTimeout start a timer
 * @property {(handle: any) => void} clearTimeout stop a timer
 */

/**
 * @typedef {object} AppConfig
 * @property {string} name the AWTRIX app name
 * @property {string} template the template
 * @property {number} pageInterval seconds between two pages
 * @property {boolean} cycleOnlyOnScreen pages alternate only while the app is on screen
 * @property {boolean} hideWhenEmpty no page: the app leaves the loop
 * @property {number} lifetime seconds (0: none)
 * @property {boolean} [singlePage] only the first page (indicators)
 * @property {Record<string, any>} [display] display options
 * @property {string|null} [icon] icon given to the pages that name none (template apps)
 * @property {string[]} [icons] icons the app may show later, got ready at start
 * @property {boolean} [iconsInline] those icons are drawn inside a layout
 */

/**
 * A debouncer that runs at once, then at most once per cooldown with the last call.
 */
class Debouncer {
	/**
	 * @param {Timers} timers timers
	 * @param {number} cooldown ms
	 * @param {() => Promise<void>} fn function
	 */
	constructor(timers, cooldown, fn) {
		this.timers = timers;
		this.cooldown = cooldown;
		this.fn = fn;
		this.timer = null;
		this.pending = false;
	}

	schedule() {
		if (this.timer) {
			this.pending = true;
			return;
		}
		this.fn().catch(() => undefined);
		this.timer = this.timers.setTimeout(() => {
			this.timer = null;
			if (this.pending) {
				this.pending = false;
				this.schedule();
			}
		}, this.cooldown);
	}

	cancel() {
		if (this.timer) {
			this.timers.clearTimeout(this.timer);
			this.timer = null;
		}
		this.pending = false;
	}
}

class LiveApp {
	/**
	 * @param {object} deps dependencies
	 * @param {InstanceType<typeof import('./driver').AwtrixNGDriver>} deps.driver the clock's driver
	 * @param {InstanceType<typeof import('./stateCache').StateCache>} deps.cache the states
	 * @param {Timers} deps.timers timers
	 * @param {ioBroker.Logger} deps.log logger
	 * @param {(topic: string, payload: string) => Promise<any>} deps.publish publish
	 * @param {(names: string[], inline: boolean) => Promise<void>} [deps.prepare] get icons ready
	 * @param {() => {width: number, height: number}} [deps.display] the clock's screen, for display()
	 * @param {AppConfig} config settings
	 * @param {string} [topic] the topic (an app's own by default)
	 */
	constructor(deps, config, topic) {
		this.driver = deps.driver;
		this.cache = deps.cache;
		this.timers = deps.timers;
		this.log = deps.log;
		this.publishCb = deps.publish;
		this.prepareIcons = deps.prepare;
		this.display = deps.display || null;
		this.config = config;
		this.topic = topic || deps.driver.appTopic(config.name);

		this.enabled = false;
		this.onScreen = false;
		this.pages = [];
		this.pageIndex = 0;
		this.lastPayload = null;
		this.lastError = null;
		this.clockError = null;

		this.listeners = new Set();
		this.template = null;
		this.unwatch = null;
		this.cycleTimer = null;
		this.keepaliveTimer = null;
		this.minuteTimer = null;
		this.renderToken = 0;
		this.debouncer = new Debouncer(this.timers, DATA_CHANGE_COOLDOWN, () => this.publishCurrent());
	}

	get name() {
		return this.config.name;
	}

	get isCycling() {
		return this.cycleTimer !== null;
	}

	/**
	 * Call `listener` whenever what the app shows changes.
	 *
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
	 * Record the clock's answer to the last payload.
	 *
	 * @param {string|null} error refusal
	 */
	setClockError(error) {
		if (error !== this.clockError) {
			this.clockError = error;
			this.notify();
		}
	}

	// ----------------------------------------------------------- lifecycle

	/** Start rendering and publishing. */
	async enable() {
		if (this.enabled) {
			return;
		}
		this.enabled = true;
		try {
			this.template = new Template(this.config.template, this.cache, {
				filename: `${this.name}.js`,
				display: this.display || undefined,
			});
		} catch (err) {
			this.template = null;
			this.setTemplateError(err instanceof Error ? err.message : String(err));
		}
		if (this.config.icons && this.config.icons.length && this.prepareIcons) {
			this.prepareIcons(this.config.icons, Boolean(this.config.iconsInline)).catch(() => undefined);
		}
		if (this.config.lifetime > 0) {
			this.scheduleKeepalive();
		}
		this.notify();
		await this.render();
	}

	/**
	 * Stop the app; remove it from the clock if asked to.
	 *
	 * @param {{remove: boolean}} options options
	 */
	async disable(options) {
		const wasEnabled = this.enabled;
		this.enabled = false;
		this.renderToken++;
		this.template = null;
		if (this.unwatch) {
			this.unwatch();
			this.unwatch = null;
		}
		for (const key of ['keepaliveTimer', 'minuteTimer']) {
			if (this[key]) {
				this.timers.clearTimeout(this[key]);
				this[key] = null;
			}
		}
		this.stopCycling();
		this.debouncer.cancel();
		this.pages = [];
		this.pageIndex = 0;
		if (options.remove && wasEnabled) {
			await this.publish(this.driver.removePayload, true);
		}
		this.lastPayload = null;
		if (wasEnabled) {
			this.notify();
		}
	}

	/**
	 * New settings, keeping the app (and its switch). The topic does not change.
	 *
	 * @param {AppConfig} config settings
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

	/** Remove the app from the clock, whatever its state. */
	async removeFromClock() {
		await this.publish(this.driver.removePayload, true);
		this.lastPayload = null;
	}

	/** Release everything without touching the clock. */
	async shutdown() {
		await this.disable({ remove: false });
	}

	/** Publish the current page again, even if unchanged. */
	async republish() {
		if (this.enabled) {
			await this.publish(this.currentPayload(), true);
		}
	}

	/**
	 * Tell the app whether the clock is showing it.
	 *
	 * @param {boolean} onScreen on screen
	 */
	setOnScreen(onScreen) {
		if (onScreen === this.onScreen) {
			return;
		}
		this.onScreen = onScreen;
		this.updateCycling();
		this.notify();
	}

	// ----------------------------------------------------------- rendering

	/**
	 * @param {string} message error
	 */
	setTemplateError(message) {
		if (message !== this.lastError) {
			this.lastError = message;
			this.log.warn(`App '${this.name}': template error: ${message}`);
			this.notify();
		}
	}

	/** Render the template and follow the states it read. */
	async render() {
		if (!this.enabled || !this.template) {
			return;
		}
		const token = ++this.renderToken;
		const result = await this.template.render();
		if (!this.enabled || token !== this.renderToken) {
			return;
		}
		this.watch(result.ids);
		this.scheduleMinute(result.usesTime);
		if (result.error) {
			// Keep showing the last good pages.
			this.setTemplateError(result.error);
			return;
		}
		let pages;
		try {
			pages = parsePages(result.result);
		} catch (err) {
			if (err instanceof InvalidPagesError) {
				this.setTemplateError(`invalid pages, ${err.message}`);
				return;
			}
			throw err;
		}
		this.lastError = null;
		if (this.config.singlePage) {
			pages = pages.slice(0, 1);
		}
		pages = applyDisplay(pages, this.config.display, { icon: this.config.icon });
		if (this.config.lifetime > 0) {
			pages = pages.map(page => this.driver.withLifetime(page, this.config.lifetime));
		}
		this.pages = pages.map(serializePage);
		if (this.pageIndex >= this.pages.length) {
			this.pageIndex = 0;
		}
		this.debouncer.schedule();
		this.updateCycling();
		this.notify();
	}

	/**
	 * Follow exactly the states the last render read.
	 *
	 * @param {Set<string>} ids states
	 */
	watch(ids) {
		const key = [...ids].sort().join('\n');
		if (this.watchedKey === key && this.unwatch) {
			return;
		}
		if (this.unwatch) {
			this.unwatch();
		}
		this.watchedKey = key;
		this.unwatch = this.cache.watch(ids, () => {
			this.render().catch(err => this.log.debug(`App '${this.name}': ${err}`));
		});
	}

	/**
	 * A template that reads the clock is rendered again at the start of every minute.
	 *
	 * @param {boolean} usesTime the template read the clock
	 */
	scheduleMinute(usesTime) {
		if (this.minuteTimer) {
			this.timers.clearTimeout(this.minuteTimer);
			this.minuteTimer = null;
		}
		if (!usesTime) {
			return;
		}
		const untilNextMinute = 60000 - (Date.now() % 60000) + 50;
		this.minuteTimer = this.timers.setTimeout(() => {
			this.minuteTimer = null;
			this.render().catch(err => this.log.debug(`App '${this.name}': ${err}`));
		}, untilNextMinute);
	}

	scheduleKeepalive() {
		const interval = Math.max(this.config.lifetime / 2, 1) * 1000;
		this.keepaliveTimer = this.timers.setTimeout(() => {
			this.keepaliveTimer = null;
			if (!this.enabled) {
				return;
			}
			this.scheduleKeepalive();
			if (this.pages.length) {
				this.publish(this.currentPayload(), true).catch(() => undefined);
			}
		}, interval);
	}

	// ------------------------------------------------------------- cycling

	shouldCycle() {
		return this.enabled && this.pages.length > 1 && (this.onScreen || !this.config.cycleOnlyOnScreen);
	}

	updateCycling() {
		if (this.shouldCycle()) {
			if (this.cycleTimer === null) {
				this.scheduleNextPage();
			}
			return;
		}
		if (this.cycleTimer === null) {
			return;
		}
		this.stopCycling();
		// Back to the first page, ready for the next time the app is shown.
		if (this.pageIndex !== 0) {
			this.pageIndex = 0;
			this.debouncer.schedule();
			this.notify();
		}
	}

	scheduleNextPage() {
		this.cycleTimer = this.timers.setTimeout(() => {
			this.cycleTimer = null;
			if (!this.shouldCycle()) {
				this.updateCycling();
				return;
			}
			this.pageIndex = (this.pageIndex + 1) % this.pages.length;
			this.scheduleNextPage();
			this.notify();
			this.publish(this.currentPayload()).catch(() => undefined);
		}, this.config.pageInterval * 1000);
	}

	stopCycling() {
		if (this.cycleTimer !== null) {
			this.timers.clearTimeout(this.cycleTimer);
			this.cycleTimer = null;
		}
	}

	// ---------------------------------------------------------- publishing

	currentPayload() {
		if (this.pages.length) {
			return this.pages[this.pageIndex];
		}
		return this.config.hideWhenEmpty ? this.driver.removePayload : BLANK_PAGE;
	}

	async publishCurrent() {
		if (this.enabled) {
			await this.publish(this.currentPayload());
		}
	}

	/**
	 * @param {string} payload payload
	 * @param {boolean} [force] even if unchanged
	 */
	async publish(payload, force = false) {
		if (!force && payload === this.lastPayload) {
			return;
		}
		this.lastPayload = payload;
		await this.publishCb(this.topic, payload);
	}
}

module.exports = { LiveApp, Debouncer, BLANK_PAGE };
