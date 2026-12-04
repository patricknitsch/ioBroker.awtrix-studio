'use strict';

/*
 * Created with @iobroker/create-adapter v3.1.5
 *
 * ioBroker.awtrix-studio: apps, indicators and notifications for AWTRIX NG clocks over MQTT, edited
 * in a studio tab with a live preview and a mirror of the clock's screen.
 *
 * Concepts and most of the logic follow Awtrix Studio for Home Assistant by 3615nulsi,
 * https://github.com/3615nulsi/ha-awtrix-studio (MIT). The ported modules name their original file.
 */

const utils = require('@iobroker/adapter-core');
const { ClockManager } = require('./lib/clockManager');
const C = require('./lib/constants');
const { AwtrixNGDriver } = require('./lib/driver');
const { IconStore } = require('./lib/icons');
const { ItemStore, itemPath } = require('./lib/itemStore');
const { MqttTransport } = require('./lib/mqttTransport');
const { StateCache } = require('./lib/stateCache');
const { StudioApi } = require('./lib/studioApi');

/** How often the info states of a clock are written at most (ms). */
const INFO_DELAY = 1000;
const PREFIX_RE = /^[A-Za-z0-9_-][A-Za-z0-9_/-]{0,63}$/;

/**
 * The object id of a clock, from its MQTT prefix.
 *
 * @param {string} prefix prefix
 * @returns {string} id
 */
function clockId(prefix) {
	return prefix.replace(/[^A-Za-z0-9_-]/g, '_');
}

class AwtrixStudio extends utils.Adapter {
	/**
	 * @param {Partial<utils.AdapterOptions>} [options] - Adapter options
	 */
	constructor(options) {
		super({
			...options,
			name: 'awtrix-studio',
		});
		this.clocks = new Map();
		this.transport = null;
		this.cache = null;
		this.icons = null;
		this.api = null;
		this.store = new ItemStore(this);
		this.infoTimers = new Map();
		this.unloading = false;
		this.on('ready', this.onReady.bind(this));
		this.on('stateChange', this.onStateChange.bind(this));
		this.on('message', this.onMessage.bind(this));
		this.on('unload', this.onUnload.bind(this));
	}

	/** @returns {import('./lib/clockManager').ClockManager['timers']} the adapter's timers */
	get timers() {
		return {
			setTimeout: (cb, ms) => this.setTimeout(cb, ms),
			clearTimeout: handle => this.clearTimeout(handle),
			setInterval: (cb, ms) => this.setInterval(cb, ms),
			clearInterval: handle => this.clearInterval(handle),
		};
	}

	/**
	 * Is called when databases are connected and adapter received configuration.
	 */
	async onReady() {
		await this.setState('info.connection', false, true);
		const config = this.config;

		/** @type {import('./lib/stateCache').CacheBackend} */
		const backend = {
			getState: id => this.getForeignStateAsync(id),
			getObject: async id => /** @type {ioBroker.Object|null|undefined} */ (await this.getForeignObjectAsync(id)),
			subscribe: id => this.subscribeForeignStates(id),
			unsubscribe: id => this.unsubscribeForeignStates(id),
		};
		this.cache = new StateCache(backend);
		this.icons = new IconStore({
			dataDir: utils.getAbsoluteInstanceDataDir(this),
			log: this.log,
			timers: this.timers,
		});
		await this.icons.load();

		const mode = config.mqttMode === 'server' ? 'server' : 'client';
		const port = Number(config.port) || 1883;
		if (mode === 'client' && !config.host) {
			this.log.warn(
				'No MQTT broker is set: enter its address in the instance settings, or let the adapter be the broker.',
			);
			return;
		}
		this.transport = new MqttTransport(
			{
				mode,
				host: String(config.host || '').trim(),
				port,
				ip: String(config.ip || '').trim(),
				ssl: Boolean(config.ssl),
				username: String(config.username || ''),
				password: String(config.password || ''),
				clientId: `iobroker_${this.namespace.replace('.', '_')}_${Math.random().toString(16).slice(2, 8)}`,
			},
			this.log,
		);
		this.transport.on('connect', () =>
			this.setStateChangedAsync('info.connection', true, true).catch(() => undefined),
		);
		this.transport.on('disconnect', () =>
			this.setStateChangedAsync('info.connection', false, true).catch(() => undefined),
		);

		this.api = new StudioApi({
			clocks: this.clocks,
			store: this.store,
			cache: this.cache,
			backend,
			icons: this.icons,
			log: this.log,
			timers: this.timers,
			applyItems: clock => this.applyItems(clock),
			setEnabled: (clock, id, enabled) => this.setEnabled(clock, id, enabled),
			listStates: () => this.listStates(),
		});

		const seen = new Set();
		for (const entry of Array.isArray(config.clocks) ? config.clocks : []) {
			const prefix = String(entry && entry.prefix ? entry.prefix : '').trim();
			if (!entry || entry.enabled === false) {
				continue;
			}
			if (!PREFIX_RE.test(prefix) || prefix.includes('//') || prefix.endsWith('/')) {
				this.log.warn(`Ignoring the clock with the invalid MQTT prefix "${prefix}"`);
				continue;
			}
			const dev = clockId(prefix);
			if (seen.has(dev)) {
				this.log.warn(`Ignoring the second clock with the MQTT prefix "${prefix}"`);
				continue;
			}
			seen.add(dev);
			await this.setupClock(dev, prefix, String(entry.name || prefix).trim() || prefix);
		}
		if (!this.clocks.size) {
			this.log.warn('No clock is set up yet: add one in the instance settings.');
		}
		this.subscribeStates('*.enabled');
		this.subscribeStates('*.send');
		this.subscribeStates('*.dismiss');
		this.subscribeStates('*.control.*');

		try {
			await this.transport.start();
		} catch (err) {
			this.log.error(`Cannot start MQTT: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/**
	 * Create a clock's objects and start its manager.
	 *
	 * @param {string} dev object id
	 * @param {string} prefix MQTT prefix
	 * @param {string} title name
	 */
	async setupClock(dev, prefix, title) {
		await this.extendObjectAsync(dev, {
			type: 'device',
			common: { name: title, statusStates: { onlineId: `${this.namespace}.${dev}.info.online` } },
			native: { prefix },
		});
		await this.createClockStates(dev);
		await this.store.ensureFolders(dev);

		const manager = new ClockManager({
			driver: new AwtrixNGDriver(prefix),
			transport: /** @type {MqttTransport} */ (this.transport),
			icons: /** @type {IconStore} */ (this.icons),
			cache: /** @type {StateCache} */ (this.cache),
			timers: this.timers,
			log: this.log,
		});
		manager.files.setCredentials(this.config.httpUsername, this.config.httpPassword);
		const clock = {
			dev,
			title,
			prefix,
			manager,
			items: [],
			order: await this.store.loadOrder(dev),
			version: 1,
			waiters: new Set(),
			coalesce: null,
		};
		this.clocks.set(dev, clock);
		manager.addListener(() => {
			if (this.unloading) {
				return;
			}
			this.api?.changed(clock);
			this.scheduleInfo(clock);
		});
		manager.start();
		manager.setOrder(clock.order, { initial: true });
		await this.applyItems(clock);
	}

	/**
	 * @param {string} dev clock id
	 */
	async createClockStates(dev) {
		/** @type {[string, ioBroker.SettableObject][]} */
		const objects = [
			[
				`${dev}.info`,
				{ type: 'channel', common: { name: { en: 'Information', de: 'Informationen' } }, native: {} },
			],
			[
				`${dev}.info.online`,
				{
					type: 'state',
					common: {
						name: { en: 'Clock online', de: 'Uhr online' },
						type: 'boolean',
						role: 'indicator.reachable',
						read: true,
						write: false,
						def: false,
					},
					native: {},
				},
			],
			[
				`${dev}.info.currentApp`,
				{
					type: 'state',
					common: {
						name: { en: 'App on screen', de: 'Angezeigte App' },
						type: 'string',
						role: 'text',
						read: true,
						write: false,
						def: '',
					},
					native: {},
				},
			],
			[
				`${dev}.info.ip`,
				{
					type: 'state',
					common: {
						name: { en: 'IP address', de: 'IP-Adresse' },
						type: 'string',
						role: 'info.ip',
						read: true,
						write: false,
						def: '',
					},
					native: {},
				},
			],
			[
				`${dev}.info.firmware`,
				{
					type: 'state',
					common: {
						name: { en: 'Firmware version', de: 'Firmware-Version' },
						type: 'string',
						role: 'info.firmware',
						read: true,
						write: false,
						def: '',
					},
					native: {},
				},
			],
			[`${dev}.control`, { type: 'channel', common: { name: { en: 'Control', de: 'Steuerung' } }, native: {} }],
			[
				`${dev}.control.next`,
				{
					type: 'state',
					common: {
						name: { en: 'Next app', de: 'Nächste App' },
						type: 'boolean',
						role: 'button.next',
						read: false,
						write: true,
					},
					native: {},
				},
			],
			[
				`${dev}.control.previous`,
				{
					type: 'state',
					common: {
						name: { en: 'Previous app', de: 'Vorherige App' },
						type: 'boolean',
						role: 'button.prev',
						read: false,
						write: true,
					},
					native: {},
				},
			],
			[
				`${dev}.control.republish`,
				{
					type: 'state',
					common: {
						name: { en: 'Publish every app again', de: 'Alle Apps neu senden' },
						type: 'boolean',
						role: 'button',
						read: false,
						write: true,
					},
					native: {},
				},
			],
			[
				`${dev}.control.switchApp`,
				{
					type: 'state',
					common: {
						name: { en: 'Show this app now', de: 'Diese App jetzt anzeigen' },
						type: 'string',
						role: 'text',
						read: true,
						write: true,
						def: '',
					},
					native: {},
				},
			],
			[
				`${dev}.control.notify`,
				{
					type: 'state',
					common: {
						name: {
							en: 'Send a notification (AWTRIX NG JSON)',
							de: 'Benachrichtigung senden (AWTRIX-NG-JSON)',
						},
						type: 'string',
						role: 'json',
						read: true,
						write: true,
						def: '',
					},
					native: {},
				},
			],
		];
		for (const [id, obj] of objects) {
			await this.setObjectNotExistsAsync(id, obj);
		}
	}

	/**
	 * Write a clock's info states, at most once a second, and only what changed.
	 *
	 * @param {import('./lib/studioApi').ClockRuntime} clock clock
	 */
	scheduleInfo(clock) {
		if (this.infoTimers.has(clock.dev)) {
			return;
		}
		this.infoTimers.set(
			clock.dev,
			this.setTimeout(() => {
				this.infoTimers.delete(clock.dev);
				const m = clock.manager;
				const writes = [
					this.setStateChangedAsync(`${clock.dev}.info.online`, m.online === true, true),
					this.setStateChangedAsync(`${clock.dev}.info.currentApp`, m.currentApp || '', true),
					this.setStateChangedAsync(`${clock.dev}.info.ip`, m.files.address || '', true),
					this.setStateChangedAsync(
						`${clock.dev}.info.firmware`,
						m.driver.version ? m.driver.version.join('.') : '',
						true,
					),
				];
				Promise.all(writes).catch(err => this.log.debug(`Info of ${clock.dev}: ${err}`));
			}, INFO_DELAY),
		);
	}

	/**
	 * Read a clock's items from their objects, and bring its manager in line; new items start when
	 * their `enabled` state says so (on by default).
	 *
	 * @param {import('./lib/studioApi').ClockRuntime} clock clock
	 */
	async applyItems(clock) {
		clock.items = await this.store.load(clock.dev);
		const added = await clock.manager.sync(clock.items);
		for (const id of added) {
			const path = itemPath(id);
			const state = path ? await this.getStateAsync(`${clock.dev}.${path}.enabled`) : null;
			const enabled = !state || state.val !== false;
			if (path) {
				await this.setStateChangedAsync(`${clock.dev}.${path}.enabled`, enabled, true);
			}
			const target = clock.manager.apps.get(id) || clock.manager.notifications.get(id);
			if (!target) {
				continue;
			}
			if (enabled) {
				await target.enable();
			} else {
				// Make sure a disabled app is not left on the clock.
				await target.removeFromClock();
			}
		}
		this.api?.changed(clock);
	}

	/**
	 * Turn an item on or off.
	 *
	 * @param {import('./lib/studioApi').ClockRuntime} clock clock
	 * @param {string} id item id
	 * @param {boolean} enabled on
	 * @returns {Promise<boolean>} the item exists
	 */
	async setEnabled(clock, id, enabled) {
		const target = clock.manager.apps.get(id) || clock.manager.notifications.get(id);
		const path = itemPath(id);
		if (!target || !path) {
			return false;
		}
		if (enabled) {
			await target.enable();
		} else {
			await target.disable({ remove: true });
		}
		await this.setStateAsync(`${clock.dev}.${path}.enabled`, enabled, true);
		if (!this.unloading) {
			this.api?.changed(clock);
		}
		return true;
	}

	/**
	 * Every state of the installation, for the pickers of the tab.
	 *
	 * @returns {Promise<Record<string, any>[]>} states
	 */
	async listStates() {
		const view = await this.getObjectViewAsync('system', 'state', { startkey: '', endkey: '香' });
		const lang = (await this.getForeignObjectAsync('system.config'))?.common?.language || 'en';
		const out = [];
		for (const row of view.rows) {
			const common = row.value && row.value.common;
			if (!common || row.id.startsWith('system.')) {
				continue;
			}
			const name =
				typeof common.name === 'string'
					? common.name
					: common.name
						? common.name[lang] || common.name.en || Object.values(common.name)[0] || ''
						: '';
			const entry = { id: row.id, name: String(name).slice(0, 80) };
			if (common.unit) {
				entry.unit = String(common.unit).slice(0, 16);
			}
			if (common.type) {
				entry.type = common.type;
			}
			if (common.role) {
				entry.role = common.role;
			}
			if (common.states && typeof common.states === 'object' && !Array.isArray(common.states)) {
				// Value → label, as ioBroker names the values.
				entry.states = Object.fromEntries(
					Object.entries(common.states)
						.slice(0, 40)
						.map(([key, label]) => [key, String(label).slice(0, 40)]),
				);
			}
			out.push(entry);
		}
		return out;
	}

	/**
	 * Is called when adapter shuts down - callback has to be called under any circumstances!
	 *
	 * @param {() => void} callback - Callback function
	 */
	async onUnload(callback) {
		this.unloading = true;
		try {
			this.api?.releaseWaiters();
			for (const timer of this.infoTimers.values()) {
				this.clearTimeout(timer);
			}
			this.infoTimers.clear();
			for (const clock of this.clocks.values()) {
				if (clock.coalesce) {
					this.clearTimeout(clock.coalesce);
				}
				await clock.manager.stop();
			}
			this.clocks.clear();
			if (this.transport) {
				await this.transport.stop();
				this.transport = null;
			}
			if (this.icons) {
				await this.icons.flush();
			}
			callback();
		} catch (error) {
			this.log.error(`Error during unloading: ${error instanceof Error ? error.message : String(error)}`);
			callback();
		}
	}

	/**
	 * Is called if a subscribed state changes
	 *
	 * @param {string} id - State ID
	 * @param {ioBroker.State | null | undefined} state - State object
	 */
	onStateChange(id, state) {
		if (!id.startsWith(`${this.namespace}.`)) {
			this.cache?.update(id, state);
			return;
		}
		// Our own states only carry commands (ack: false).
		if (!state || state.ack) {
			return;
		}
		this.handleCommand(id.slice(this.namespace.length + 1), state).catch(err =>
			this.log.warn(`Command ${id} failed: ${err instanceof Error ? err.message : String(err)}`),
		);
	}

	/**
	 * @param {string} rel id below the namespace
	 * @param {ioBroker.State} state state
	 */
	async handleCommand(rel, state) {
		const parts = rel.split('.');
		const clock = this.clocks.get(parts[0]);
		if (!clock) {
			return;
		}
		const m = clock.manager;
		const leaf = parts[parts.length - 1];
		if (parts[1] === 'control') {
			switch (leaf) {
				case 'next':
				case 'previous':
					await m.send(m.driver.navigate(leaf === 'next'));
					break;
				case 'republish':
					await m.republishAll();
					break;
				case 'switchApp':
					if (typeof state.val === 'string' && C.APP_NAME_RE.test(state.val)) {
						await m.send(m.driver.showApp(state.val));
						await this.setStateAsync(rel, state.val, true);
					}
					break;
				case 'notify':
					await this.sendRawNotification(clock, state.val);
					await this.setStateAsync(rel, String(state.val ?? ''), true);
					break;
			}
			return;
		}
		if (parts.length !== 4) {
			return;
		}
		const kind = { apps: C.KIND_APP, indicators: C.KIND_INDICATOR, notifications: C.KIND_NOTIFICATION }[parts[1]];
		if (!kind) {
			return;
		}
		const itemKey = `${kind}:${parts[2]}`;
		if (leaf === 'enabled') {
			await this.setEnabled(clock, itemKey, Boolean(state.val));
			return;
		}
		const rule = m.notifications.get(itemKey);
		if (!rule) {
			return;
		}
		if (leaf === 'send') {
			await rule.send();
		} else if (leaf === 'dismiss') {
			await rule.removeFromClock();
			rule.notify();
		}
	}

	/**
	 * Send a notification written by a script (AWTRIX NG's own JSON).
	 *
	 * @param {import('./lib/studioApi').ClockRuntime} clock clock
	 * @param {any} value JSON text or object
	 * @returns {Promise<string|null>} why it was not sent
	 */
	async sendRawNotification(clock, value) {
		let payload = value;
		if (typeof payload === 'string') {
			if (!payload.trim()) {
				return 'empty';
			}
			try {
				payload = JSON.parse(payload);
			} catch {
				// A plain text is shown as such.
				payload = { text: payload };
			}
		}
		if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
			return 'invalid notification';
		}
		return await clock.manager.publishRaw(clock.manager.driver.notifyTopic, JSON.stringify(payload));
	}

	/**
	 * Commands of the studio tab, and `notify` for scripts:
	 * sendTo('awtrix-studio.0', 'notify', {clock: '<prefix>', text: 'Hello', ...}).
	 *
	 * @param {ioBroker.Message} obj message
	 */
	async onMessage(obj) {
		if (!obj || typeof obj !== 'object' || !obj.command) {
			return;
		}
		let answer;
		if (obj.command === 'notify') {
			const { clock: prefix, ...payload } = obj.message || {};
			const clock =
				typeof prefix === 'string'
					? this.clocks.get(clockId(prefix)) || [...this.clocks.values()].find(c => c.title === prefix)
					: this.clocks.size === 1
						? [...this.clocks.values()][0]
						: undefined;
			if (!clock) {
				answer = { error: 'unknown clock' };
			} else {
				const error = await this.sendRawNotification(clock, payload);
				answer = error ? { error } : { result: true };
			}
		} else if (this.api) {
			answer = await this.api.handle(obj.command, obj.message);
		} else {
			answer = { error: { code: 'not_ready', message: 'The adapter is not running' } };
		}
		if (obj.callback) {
			this.sendTo(obj.from, obj.command, answer, obj.callback);
		}
	}
}

if (require.main !== module) {
	// Export the constructor in compact mode
	/**
	 * @param {Partial<utils.AdapterOptions>} [options] - Adapter options
	 */
	module.exports = options => new AwtrixStudio(options);
} else {
	// otherwise start the instance directly
	new AwtrixStudio();
}
