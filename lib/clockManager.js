'use strict';

/*
 * One clock: the MQTT topics its apps share, its apps, indicators and notifications, the screen
 * mirror and the loop order.
 *
 * Ported from Awtrix Studio for Home Assistant (manager.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const C = require('./constants');
const { CONF } = C;
const { ClockFiles } = require('./clockFiles');
const { defaultIcon } = require('./display');
const { LiveApp } = require('./liveApp');
const { cleanOrder, desiredLoop } = require('./loop');
const { NotificationRule, configFromData } = require('./notifications');
const {
	buildAppTemplate,
	buildIndicatorTemplate,
	fitToScreen,
	iconMode,
	iconNames,
	InvalidSimpleOptionsError,
} = require('./simpleTemplates');

/** How often the screen mirror asks the clock for its screen while someone watches (ms). */
const SCREEN_REFRESH = 1000;
/** The mirror stops when nobody asked for the screen for this long (ms). */
const SCREEN_IDLE = 5000;
/** An older screen is not shown as the current one any more (ms). */
const SCREEN_STALE = 5000;
/** How long a "test on the clock" stays before the real content comes back (ms). */
const TEST_DURATION = 15000;
/** How long after an app (re)appears the loop order is checked (ms). */
const ORDER_CHECK_DELAY = 2000;
/** How often the loop order is checked while one is set (ms). */
const ORDER_CHECK_INTERVAL = 60000;
/** How long republish requests are gathered before every app is sent again (ms). */
const REPUBLISH_DELAY = 1000;

/**
 * @typedef {object} Item
 * @property {string} id stable id (`app:<name>`, `indicator:<name>`, `notification:<name>`)
 * @property {string} kind app, indicator or notification
 * @property {string} title shown name
 * @property {Record<string, any>} data stored settings
 * @property {string|string[]} [clocks] the clocks it runs on ('*': all)
 */

/**
 * The template of an app or indicator, generated in simple mode.
 *
 * @param {Item} item item
 * @param {boolean} small the screen is too low for a layout
 * @param {ioBroker.Logger} [log] logger
 * @returns {string} template
 */
function itemTemplate(item, small, log) {
	const data = fitToScreen(item.data, small);
	if (data[CONF.MODE] !== C.MODE_SIMPLE) {
		return data[CONF.TEMPLATE];
	}
	try {
		return item.kind === C.KIND_INDICATOR ? buildIndicatorTemplate(data) : buildAppTemplate(data);
	} catch (err) {
		if (err instanceof InvalidSimpleOptionsError) {
			log?.error(`Cannot build ${item.title}: ${err.message}`);
			return 'return {};';
		}
		throw err;
	}
}

/**
 * The engine settings of an app or indicator.
 *
 * @param {Item} item item
 * @param {boolean} small the screen is too low for a layout
 * @param {ioBroker.Logger} [log] logger
 * @returns {import('./liveApp').AppConfig} config
 */
function appConfig(item, small, log) {
	const data = fitToScreen(item.data, small);
	if (item.kind === C.KIND_INDICATOR) {
		return {
			name: `indicator${data[CONF.INDICATOR]}`,
			template: itemTemplate(item, small, log),
			pageInterval: C.DEFAULT_PAGE_INTERVAL,
			cycleOnlyOnScreen: true,
			hideWhenEmpty: true,
			lifetime: 0,
			singlePage: true,
		};
	}
	const simple = data[CONF.MODE] === C.MODE_SIMPLE;
	return {
		name: data[CONF.APP_NAME],
		template: itemTemplate(item, small, log),
		pageInterval: Number(data[CONF.PAGE_INTERVAL] ?? C.DEFAULT_PAGE_INTERVAL),
		cycleOnlyOnScreen: Boolean(data[CONF.CYCLE_ONLY_ON_SCREEN] ?? C.DEFAULT_CYCLE_ONLY_ON_SCREEN),
		hideWhenEmpty: simple || Boolean(data[CONF.HIDE_WHEN_EMPTY] ?? C.DEFAULT_HIDE_WHEN_EMPTY),
		lifetime: Math.trunc(Number(data[CONF.LIFETIME] ?? C.DEFAULT_LIFETIME)),
		display: { ...(data[CONF.DISPLAY] || {}) },
		icon: defaultIcon(data),
		icons: simple && iconMode(data) ? iconNames(data) : [],
		iconsInline: C.LAYOUTS.includes(data[CONF.LAYOUT]),
	};
}

class ClockManager {
	/**
	 * @param {object} deps dependencies
	 * @param {InstanceType<typeof import('./driver').AwtrixNGDriver>} deps.driver driver
	 * @param {InstanceType<typeof import('./mqttTransport').MqttTransport>} deps.transport MQTT
	 * @param {InstanceType<typeof import('./icons').IconStore>} deps.icons icons
	 * @param {InstanceType<typeof import('./stateCache').StateCache>} deps.cache states
	 * @param {import('./liveApp').Timers & {setInterval: (cb: () => void, ms: number) => any, clearInterval: (h: any) => void}} deps.timers timers
	 * @param {ioBroker.Logger} deps.log logger
	 * @param {Record<string, any>} [deps.displayCache] last size the clock told, kept across restarts
	 * @param {string} [deps.name] the clock's name, for the log
	 */
	constructor(deps) {
		this.driver = deps.driver;
		this.transport = deps.transport;
		this.icons = deps.icons;
		this.cache = deps.cache;
		this.timers = deps.timers;
		this.log = deps.log;
		this.files = new ClockFiles(this.driver, this.log);
		this.apps = new Map();
		this.notifications = new Map();
		this.sources = new Map();
		this.items = new Map();
		this.lastNotified = null;
		this.unsubscribers = [];
		this.currentApp = null;
		this.lastUptime = null;
		this.listeners = new Set();
		this.testTimers = new Map();
		this.appTopics = new Set();
		this.shownTopics = new Set();
		this.order = [];
		this.loop = null;
		this.orderTimer = null;
		this.orderInterval = null;
		this.orderBusy = Promise.resolve();
		this.orderPending = false;
		this.republishTimer = null;
		this.stopped = false;
		this.online = null;
		this.capabilities = null;
		this.displayCache = deps.displayCache || {};
		this.name = deps.name ? `${deps.name} (${deps.driver.prefix})` : deps.driver.prefix;
		this.displaySize = this.displayCache.size || null;
		this.enlarge = this.displayCache.enlarge ?? null;
		this.byTopic = new Map();
		this.tooLarge = new Map();
		this.deviceState = null;
		this.firmwareSeen = false;
		// Screen mirror
		this.screen = null;
		this.screenAt = 0;
		this.screenWanted = 0;
		this.screenTimer = null;
		this.screenUnsub = null;
	}

	get prefix() {
		return this.driver.prefix;
	}

	/** @returns {{width: number, height: number, scale: number, known: boolean, small: boolean}} display */
	get display() {
		if (!this.displaySize) {
			return { width: 32, height: 8, scale: 1, known: false, small: false };
		}
		const [width, height] = this.displaySize;
		const scale = height >= 16 && this.enlarge !== false ? 2 : 1;
		return { width, height, scale, known: true, small: height < 16 };
	}

	/**
	 * Call `listener` when an app changes or the clock switches app.
	 *
	 * @param {() => void} listener listener
	 * @returns {() => void} remove
	 */
	addListener(listener) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	notifyChanged() {
		for (const listener of [...this.listeners]) {
			listener();
		}
	}

	/** @returns {any} the dependencies of an app or a rule */
	itemDeps() {
		return {
			driver: this.driver,
			cache: this.cache,
			timers: this.timers,
			log: this.log,
			display: () => this.display,
		};
	}

	// -------------------------------------------------------------- items

	/**
	 * @param {Item} item item
	 * @returns {InstanceType<typeof LiveApp>} the app (not enabled yet)
	 */
	addApp(item) {
		const topic =
			item.kind === C.KIND_INDICATOR
				? this.driver.indicatorTopic(item.data[CONF.INDICATOR])
				: this.driver.appTopic(item.data[CONF.APP_NAME]);
		const app = new LiveApp(
			{
				...this.itemDeps(),
				publish: (t, p) => this.publish(t, p),
				prepare: (names, inline) => this.icons.prepare(names, inline ? null : this.files),
			},
			appConfig(item, this.display.small, this.log),
			topic,
		);
		app.setOnScreen(app.name === this.currentApp);
		app.addListener(() => this.notifyChanged());
		this.apps.set(item.id, app);
		this.items.set(item.id, item);
		this.sources.set(item.id, JSON.stringify(item.data));
		this.byTopic.set(topic, app);
		if (item.kind === C.KIND_APP) {
			this.appTopics.add(topic);
		}
		return app;
	}

	/**
	 * @param {Item} item item
	 * @returns {InstanceType<typeof NotificationRule>} the rule (not enabled yet)
	 */
	addNotification(item) {
		const rule = new NotificationRule(
			{ ...this.itemDeps(), publish: this.notificationPublisher(item.id) },
			configFromData(fitToScreen(item.data, this.display.small)),
		);
		rule.addListener(() => this.notifyChanged());
		this.notifications.set(item.id, rule);
		this.items.set(item.id, item);
		this.sources.set(item.id, JSON.stringify(item.data));
		return rule;
	}

	/**
	 * Publish for one notification, remembering which one spoke last: the clock's answer on
	 * `cmd/notify/result` does not say which notification it is about.
	 *
	 * @param {string} id item id
	 * @returns {(topic: string, payload: string) => Promise<string|null>} publish
	 */
	notificationPublisher(id) {
		return async (topic, payload) => {
			const error = await this.publishRaw(topic, payload);
			if (error === null && topic === this.driver.notifyTopic) {
				this.lastNotified = id;
			}
			return error;
		};
	}

	/**
	 * Bring the items in line with `items`, without touching the ones that did not change.
	 *
	 * @param {Item[]} items items
	 * @returns {Promise<string[]>} the ids of the new ones (their switch starts them)
	 */
	async sync(items) {
		const wanted = new Map(items.map(item => [item.id, item]));
		const added = [];
		for (const [id, app] of [...this.apps]) {
			if (wanted.has(id)) {
				continue;
			}
			this.apps.delete(id);
			await app.disable({ remove: false });
			await app.removeFromClock();
			await app.shutdown();
			this.byTopic.delete(app.topic);
			this.appTopics.delete(app.topic);
			this.shownTopics.delete(app.topic);
			this.tooLarge.delete(app.topic);
			this.sources.delete(id);
			this.items.delete(id);
		}
		for (const [id, rule] of [...this.notifications]) {
			if (wanted.has(id)) {
				continue;
			}
			this.notifications.delete(id);
			await rule.disable({ remove: false });
			await rule.removeFromClock();
			await rule.shutdown();
			this.sources.delete(id);
			this.items.delete(id);
		}
		for (const item of items) {
			const source = JSON.stringify(item.data);
			if (item.kind === C.KIND_NOTIFICATION) {
				const rule = this.notifications.get(item.id);
				if (!rule) {
					this.addNotification(item);
					added.push(item.id);
				} else if (this.sources.get(item.id) !== source) {
					await rule.updateConfig(configFromData(fitToScreen(item.data, this.display.small)));
					this.sources.set(item.id, source);
				}
			} else {
				const app = this.apps.get(item.id);
				if (!app) {
					this.addApp(item);
					added.push(item.id);
				} else if (this.sources.get(item.id) !== source) {
					await app.updateConfig(appConfig(item, this.display.small, this.log));
					this.sources.set(item.id, source);
				}
			}
			this.items.set(item.id, item);
		}
		return added;
	}

	/** Build again what has a layout, now that the screen size changed. */
	async refit() {
		const small = this.display.small;
		for (const [id, item] of this.items) {
			if (!item.data[CONF.LAYOUT]) {
				continue;
			}
			const app = this.apps.get(id);
			const rule = this.notifications.get(id);
			if (app) {
				await app.updateConfig(appConfig(item, small, this.log));
			} else if (rule) {
				await rule.updateConfig(configFromData(fitToScreen(item.data, small)));
			}
		}
	}

	// ------------------------------------------------------------ lifecycle

	/** Subscribe to the clock's topics. */
	start() {
		const d = this.driver;
		/** @type {[string, (topic: string, payload: string) => void][]} */
		const subscriptions = [
			[d.currentAppTopic, (_t, p) => this.onCurrentApp(p)],
			[d.statusTopic, (_t, p) => this.onStatus(p)],
			[d.onlineTopic, (_t, p) => this.onOnline(p)],
			[d.capabilitiesTopic, (_t, p) => this.onCapabilities(p)],
			[d.settingsTopic, (_t, p) => this.onSettings(p)],
			[d.errorTopic, (_t, p) => this.onError(p)],
			...d.resultTopics.map(
				topic =>
					/** @type {[string, (topic: string, payload: string) => void]} */ ([
						topic,
						(t, p) => this.onResult(t, p),
					]),
			),
		];
		for (const topic of d.detectionTopics()) {
			subscriptions.push([topic, () => this.onFirmwareSeen()]);
		}
		for (const [topic, handler] of subscriptions) {
			this.unsubscribers.push(this.transport.subscribe(topic, handler));
		}
		const onConnect = () => this.scheduleRepublish();
		this.transport.on('connect', onConnect);
		this.unsubscribers.push(() => this.transport.off('connect', onConnect));
		this.orderInterval = this.timers.setInterval(() => {
			this.applyOrder().catch(err => this.log.debug(`Order of ${this.prefix}: ${err}`));
		}, ORDER_CHECK_INTERVAL);
	}

	/** Stop all apps without touching the clock. */
	async stop() {
		this.stopped = true;
		while (this.unsubscribers.length) {
			this.unsubscribers.pop()();
		}
		this.stopScreen();
		for (const timer of this.testTimers.values()) {
			this.timers.clearTimeout(timer);
		}
		this.testTimers.clear();
		for (const key of ['orderTimer', 'republishTimer']) {
			if (this[key]) {
				this.timers.clearTimeout(this[key]);
				this[key] = null;
			}
		}
		if (this.orderInterval) {
			this.timers.clearInterval(this.orderInterval);
			this.orderInterval = null;
		}
		for (const app of this.apps.values()) {
			await app.shutdown();
		}
		for (const rule of this.notifications.values()) {
			await rule.shutdown();
		}
	}

	// ----------------------------------------------------------- publishing

	/**
	 * Publish a (topic, payload) command.
	 *
	 * @param {[string, string]|null} message message
	 */
	async send(message) {
		if (message) {
			await this.publish(message[0], message[1]);
		}
	}

	/**
	 * Why a message is too large for the clock (its limit counts the topic too), if it is.
	 *
	 * @param {string} topic topic
	 * @param {string} payload payload
	 * @returns {string|null} error
	 */
	sizeError(topic, payload) {
		const size = Buffer.byteLength(topic) + Buffer.byteLength(payload);
		if (size <= this.driver.maxPayload) {
			return null;
		}
		return `message too large: ${size} bytes with its topic (limit ${this.driver.maxPayload})`;
	}

	/**
	 * Publish a message that is not an app (a notification, a dismissal).
	 *
	 * @param {string} topic topic
	 * @param {string} payload payload
	 * @returns {Promise<string|null>} why it was not sent
	 */
	async publishRaw(topic, payload) {
		payload = await this.icons.resolve(payload, this.files, this.driver, topic);
		const error = this.sizeError(topic, payload);
		if (error) {
			this.log.warn(`Not sending to ${topic}: ${error}`);
			return error;
		}
		try {
			await this.transport.publish(topic, payload);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.log.debug(`Could not publish to ${topic}: ${message}`);
			return message;
		}
		return null;
	}

	/**
	 * Publish a payload; return why it was not sent if it is too large.
	 *
	 * @param {string} topic topic
	 * @param {string} payload payload
	 * @param {{test?: boolean}} [options] a test never changes what the tab says about the app
	 * @returns {Promise<string|null>} error
	 */
	async publish(topic, payload, options = {}) {
		payload = await this.icons.resolve(payload, this.files, this.driver, topic);
		const error = this.sizeError(topic, payload);
		if (error) {
			if (options.test) {
				this.log.warn(`Test payload not sent to ${topic}: ${error}`);
			} else {
				this.setTooLarge(topic, error);
			}
			return error;
		}
		try {
			await this.transport.publish(topic, payload);
		} catch (err) {
			this.log.debug(`Could not publish to ${topic}: ${err instanceof Error ? err.message : String(err)}`);
			return null;
		}
		if (!options.test && this.tooLarge.has(topic)) {
			const previous = this.tooLarge.get(topic);
			this.tooLarge.delete(topic);
			const app = this.byTopic.get(topic);
			if (app && app.clockError === previous) {
				app.setClockError(null);
			}
		}
		if (!this.appTopics.has(topic)) {
			return null;
		}
		if (payload === this.driver.removePayload) {
			this.shownTopics.delete(topic);
		} else if (!this.shownTopics.has(topic)) {
			// The clock added the app at the end of its loop.
			this.shownTopics.add(topic);
			this.scheduleOrderCheck();
		}
		return null;
	}

	/**
	 * @param {string} topic topic
	 * @param {string} error error
	 */
	setTooLarge(topic, error) {
		const app = this.byTopic.get(topic);
		if (this.tooLarge.get(topic) !== error) {
			this.log.warn(`Not sending ${app ? `app '${app.name}'` : topic} to the clock: ${error}`);
		}
		this.tooLarge.set(topic, error);
		app?.setClockError(error);
	}

	/**
	 * Show a payload for a while, then bring the real content back.
	 *
	 * @param {string} topic topic
	 * @param {string} payload payload
	 * @param {InstanceType<typeof LiveApp>|null} restore the app whose content comes back
	 * @returns {Promise<string|null>} why it was not sent
	 */
	async test(topic, payload, restore) {
		const error = await this.publish(topic, payload, { test: true });
		if (error) {
			return error;
		}
		const previous = this.testTimers.get(topic);
		if (previous) {
			this.timers.clearTimeout(previous);
		}
		this.testTimers.set(
			topic,
			this.timers.setTimeout(() => {
				this.testTimers.delete(topic);
				const done =
					restore && restore.enabled ? restore.republish() : this.publish(topic, this.driver.removePayload);
				done.catch(() => undefined);
			}, TEST_DURATION),
		);
		return null;
	}

	/** Publish every enabled app again (the clock may have lost them all). */
	async republishAll() {
		this.shownTopics.clear();
		for (const app of this.apps.values()) {
			await app.republish();
		}
	}

	scheduleRepublish() {
		if (this.stopped || this.republishTimer) {
			return;
		}
		this.republishTimer = this.timers.setTimeout(() => {
			this.republishTimer = null;
			if (!this.stopped) {
				this.republishAll().catch(err => this.log.debug(`Republish ${this.prefix}: ${err}`));
			}
		}, REPUBLISH_DELAY);
	}

	// ---------------------------------------------------------- screen mirror

	/**
	 * Someone watches the screen: keep asking the clock for it for a few seconds.
	 *
	 * @returns {{screen: import('./driver').Screen|null, at: number}} the last screen
	 */
	watchScreen() {
		this.screenWanted = Date.now();
		if (!this.screenTimer) {
			this.screenUnsub = this.transport.subscribe(this.driver.screenTopic, (_t, payload) => {
				const screen = this.driver.parseScreen(payload);
				if (screen) {
					this.screen = screen;
					this.screenAt = Date.now();
				}
			});
			const request = () => {
				if (Date.now() - this.screenWanted > SCREEN_IDLE) {
					this.stopScreen();
					return;
				}
				this.send(this.driver.screenRequest()).catch(() => undefined);
			};
			this.screenTimer = this.timers.setInterval(request, SCREEN_REFRESH);
			request();
		}
		return { screen: this.screen, at: this.screenAt };
	}

	/** @returns {boolean} the last screen is recent enough to be what the clock shows */
	get screenFresh() {
		return Boolean(this.screen) && Date.now() - this.screenAt < SCREEN_STALE;
	}

	stopScreen() {
		if (this.screenTimer) {
			this.timers.clearInterval(this.screenTimer);
			this.screenTimer = null;
		}
		if (this.screenUnsub) {
			this.screenUnsub();
			this.screenUnsub = null;
		}
	}

	// ------------------------------------------------------------ loop order

	/**
	 * Use a new loop order and apply it soon. A clock that stores the order itself already has it at
	 * start: it is only sent again when the user changes it.
	 *
	 * @param {any} order order
	 * @param {{initial?: boolean}} [options] options
	 */
	setOrder(order, options = {}) {
		this.order = cleanOrder(order);
		this.orderPending = this.order.length > 0 && !(options.initial && this.driver.keepsOrder);
		this.scheduleOrderCheck(0);
	}

	orderWanted() {
		if (!this.order.length) {
			return false;
		}
		return this.orderPending || !this.driver.keepsOrder;
	}

	/**
	 * @param {number} [delay] ms
	 */
	scheduleOrderCheck(delay = ORDER_CHECK_DELAY) {
		if (!this.orderWanted() || this.stopped) {
			return;
		}
		if (this.orderTimer) {
			this.timers.clearTimeout(this.orderTimer);
		}
		this.orderTimer = this.timers.setTimeout(() => {
			this.orderTimer = null;
			this.applyOrder().catch(err => this.log.debug(`Order of ${this.prefix}: ${err}`));
		}, delay);
	}

	/** @returns {Promise<string[]|null>} the loop read from the clock; null if it cannot be reached */
	async refreshLoop() {
		const state = await this.readLoop();
		return state ? state.apps : null;
	}

	/** @returns {Promise<import('./driver').LoopState|null>} the loop */
	async readLoop() {
		if (!this.files.address) {
			return null;
		}
		let state;
		try {
			state = this.driver.parseLoop(await this.files.getText(this.driver.loopPath));
		} catch (err) {
			this.log.debug(
				`Cannot read the app loop of ${this.prefix}: ${err instanceof Error ? err.message : String(err)}`,
			);
			return null;
		}
		const loop = state ? state.apps : null;
		if (JSON.stringify(loop) !== JSON.stringify(this.loop)) {
			this.loop = loop;
			this.notifyChanged();
		}
		return state;
	}

	/** Rearrange the clock's loop to follow the chosen order, if needed (one at a time). */
	applyOrder() {
		const run = async () => {
			if (!this.orderWanted()) {
				return;
			}
			// The loop is read first: AWTRIX NG needs the apps switched off on the clock.
			const state = await this.readLoop();
			if (!state) {
				return;
			}
			const wanted = desiredLoop(state.apps, this.order, { keepAbsent: this.driver.keepsOrder });
			await this.send(this.driver.orderMessage(wanted, state.disabled));
			this.orderPending = false;
			this.loop = desiredLoop(state.apps, this.order);
			this.notifyChanged();
		};
		this.orderBusy = this.orderBusy.then(run, run);
		return this.orderBusy;
	}

	// -------------------------------------------------------- clock messages

	/**
	 * @param {string} payload app name
	 */
	onCurrentApp(payload) {
		const current = this.driver.parseCurrentApp(payload);
		if (current === this.currentApp) {
			return;
		}
		this.currentApp = current;
		for (const app of this.apps.values()) {
			app.setOnScreen(app.name === current);
		}
		this.notifyChanged();
	}

	onFirmwareSeen() {
		if (!this.firmwareSeen) {
			this.firmwareSeen = true;
			this.notifyChanged();
		}
	}

	/**
	 * @param {string} payload device state
	 */
	onStatus(payload) {
		this.onFirmwareSeen();
		try {
			const data = JSON.parse(payload);
			this.deviceState = data && typeof data === 'object' ? data : null;
		} catch {
			this.deviceState = null;
		}
		const address = this.driver.parseAddress(payload);
		// Animated icons can now be stored on the clock, and the loop order checked.
		const addressChanged = address !== null && this.files.setAddress(address);
		let republish = addressChanged;
		const version = this.driver.parseVersion(payload);
		const versionChanged = Boolean(version && JSON.stringify(version) !== JSON.stringify(this.driver.version));
		if (addressChanged || versionChanged) {
			const firmware = version ? `AWTRIX NG ${version.join('.')}` : 'AWTRIX NG';
			this.log.info(`Clock ${this.name}: ${firmware}${this.files.address ? ` at ${this.files.address}` : ''}`);
		}
		if (version && versionChanged) {
			// Inline icons depend on the version: send them again in its form.
			this.driver.version = version;
			republish = true;
		}
		if (republish) {
			this.scheduleRepublish();
			this.scheduleOrderCheck();
		}
		const uptime = this.driver.parseUptime(payload);
		if (uptime !== null) {
			const rebooted = this.lastUptime !== null && uptime < this.lastUptime;
			this.lastUptime = uptime;
			if (rebooted) {
				this.log.debug(`Clock ${this.prefix} restarted, publishing apps again`);
				this.files.forgetListing();
				this.scheduleRepublish();
			}
		}
		this.notifyChanged();
	}

	/**
	 * @param {string} payload capabilities
	 */
	onCapabilities(payload) {
		const capabilities = this.driver.parseCapabilities(payload);
		const size = this.driver.parseDisplaySize(payload);
		let changed = false;
		if (capabilities && JSON.stringify(capabilities) !== JSON.stringify(this.capabilities)) {
			this.capabilities = capabilities;
			changed = true;
		}
		if (size && JSON.stringify(size) !== JSON.stringify(this.displaySize)) {
			this.log.info(`Clock ${this.name}: screen of ${size[0]} x ${size[1]} LEDs`);
			const small = this.display.small;
			this.displaySize = size;
			this.displayCache.size = size;
			changed = true;
			if (this.display.small !== small) {
				this.refit().catch(err => this.log.debug(`Refit ${this.prefix}: ${err}`));
			}
			// Templates may draw for the size (display()).
			for (const app of this.apps.values()) {
				app.render().catch(err => this.log.debug(`Render ${app.name}: ${err}`));
			}
		}
		if (changed) {
			this.notifyChanged();
		}
	}

	/**
	 * @param {string} payload settings
	 */
	onSettings(payload) {
		const enlarge = this.driver.parseEnlarge(payload);
		if (enlarge !== null && enlarge !== this.enlarge) {
			this.enlarge = enlarge;
			this.displayCache.enlarge = enlarge;
			this.notifyChanged();
		}
	}

	/**
	 * @param {string} topic topic
	 * @param {string} payload answer
	 */
	onResult(topic, payload) {
		const result = this.driver.parseResult(topic, payload);
		if (result) {
			this.setClockError(result[0], result[1]);
		}
	}

	/**
	 * Record the clock's answer on the app publishing to `topic`.
	 *
	 * @param {string} topic command topic
	 * @param {string|null} error refusal
	 */
	setClockError(topic, error) {
		if (topic === this.driver.notifyTopic) {
			const rule = this.notifications.get(this.lastNotified || '');
			if (rule) {
				if (error && error !== rule.clockError) {
					this.log.warn(`The clock refused notification '${rule.name}': ${error}`);
				}
				rule.setClockError(error);
			}
			return;
		}
		const app = this.byTopic.get(topic);
		if (!app || this.tooLarge.has(topic)) {
			return;
		}
		if (error && error !== app.clockError) {
			this.log.warn(`The clock refused app '${app.name}': ${error}`);
		}
		app.setClockError(error);
	}

	/**
	 * @param {string} payload error event
	 */
	onError(payload) {
		const event = this.driver.parseError(payload);
		if (!event) {
			return;
		}
		const [topic, error] = event;
		if (topic && this.byTopic.has(topic)) {
			this.setClockError(topic, error);
		} else {
			this.log.debug(`The clock ${this.prefix} refused ${topic}: ${error}`);
		}
	}

	/**
	 * @param {string} payload availability
	 */
	onOnline(payload) {
		const online = this.driver.parseOnline(payload);
		if (online === null) {
			return;
		}
		// Also the first "online": with the adapter's own broker, the clock connects after the apps
		// were first published, and those went nowhere.
		const cameBack = online && this.online !== true;
		const wentOffline = !online && this.online === true;
		this.online = online;
		if (wentOffline) {
			this.log.info(`Clock ${this.name} went offline`);
		}
		if (cameBack) {
			this.log.info(
				`Clock ${this.name} is online${this.files.address ? ` at ${this.files.address}` : ''}, sending its apps`,
			);
			this.files.forgetListing();
			this.scheduleRepublish();
		}
		this.notifyChanged();
	}
}

module.exports = { ClockManager, appConfig, itemTemplate };
