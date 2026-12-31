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
const { resolveLogin, renameCredentialSettings } = require('./lib/credentials');
const { ClockDeviceManagement } = require('./lib/deviceManagement');
const { COMMANDS, HELP } = require('./lib/help');
const stateUsages = require('./lib/stateUsages');
const health = require('./lib/health');
const C = require('./lib/constants');
const { AwtrixNGDriver } = require('./lib/driver');
const { IconStore } = require('./lib/icons');
const { ItemStore, itemPath, runsOn, ROOT } = require('./lib/itemStore');
const { ImageStore } = require('./lib/imageStore');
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
		/** @type {InstanceType<typeof import('./lib/imageStore').ImageStore>|null} */
		this.images = null;
		this.api = null;
		this.store = new ItemStore(this);
		/** @type {import('./lib/clockManager').Item[]} all items, shared by the clocks */
		this.items = [];
		this.infoTimers = new Map();
		/** @type {Map<string, {prefix: string, ip: string, version: string, seen: number}>} */
		this.seen = new Map();
		/** @type {Set<string>} */
		this.configuredPrefixes = new Set();
		/**
		 * What only the instance knows is wrong, for admin's system health (lib/health.js).
		 *
		 * @type {{mqttStartFailed: boolean, ignoredPrefixes: string[]}}
		 */
		this.health = { mqttStartFailed: false, ignoredPrefixes: [] };
		this.unloading = false;
		/** @type {(() => Promise<void>)[]} */
		this.credentialUnsubscribers = [];
		/** @type {import('./lib/credentials').Login} */
		this.httpLogin = { username: '', password: '', credentialId: null };
		/** The cards of the device manager; it answers the messages `dm:*` itself. */
		this.deviceManagement = new ClockDeviceManagement(this, () => this.clocks.values());
		this.on('ready', this.onReady.bind(this));
		this.on('stateChange', this.onStateChange.bind(this));
		this.on('message', this.onMessage.bind(this));
		this.on('unload', this.onUnload.bind(this));
	}

	/** @returns {InstanceType<typeof import('./lib/clockManager').ClockManager>['timers']} the adapter's timers */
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
		// The image library: templates use it with image('name').
		this.images = new ImageStore({ adapter: this, log: this.log });
		try {
			await this.images.load();
		} catch (err) {
			this.log.warn(`Cannot read the image library: ${err instanceof Error ? err.message : String(err)}`);
		}
		this.cache.images = name => (this.images ? this.images.uri(name) : null);

		// Logins: typed in the settings, or picked from ioBroker's credential storage.
		try {
			await renameCredentialSettings(this);
		} catch (err) {
			this.log.warn(
				`Cannot take the selected credential over: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		const mqttLogin = await this.login('mqtt', 'MQTT login');
		this.httpLogin = await this.login('http', "clocks' web page");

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
				username: mqttLogin.username,
				password: mqttLogin.password,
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

		// Clocks seen on MQTT, configured or not: for the settings, and a hint in the log.
		for (const filter of ['+/state/device', '+/+/state/device']) {
			this.transport.subscribe(filter, (topic, payload) => this.onDeviceSeen(topic, payload));
		}

		this.api = new StudioApi({
			clocks: this.clocks,
			store: this.store,
			cache: this.cache,
			backend,
			icons: this.icons,
			images: /** @type {InstanceType<typeof import('./lib/imageStore').ImageStore>} */ (this.images),
			imagesChanged: () => this.imagesChanged(),
			log: this.log,
			timers: this.timers,
			items: () => this.items,
			applyItems: () => this.applyItems(),
			setEnabled: (clock, id, enabled) => this.setEnabled(clock, id, enabled),
			listStates: () => this.listStates(),
		});

		// The apps, indicators and notifications, shared by the clocks.
		await this.store.ensureFolders();
		try {
			await this.store.migrate(this.log);
		} catch (err) {
			this.log.error(
				`Cannot move the items of the clocks to the shared items: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		this.items = await this.store.load();

		const seen = new Set();
		for (const entry of Array.isArray(config.clocks) ? config.clocks : []) {
			const prefix = String(entry && entry.prefix ? entry.prefix : '').trim();
			if (!entry || entry.enabled === false) {
				continue;
			}
			if (!PREFIX_RE.test(prefix) || prefix.includes('//') || prefix.endsWith('/')) {
				this.log.warn(`Ignoring the clock with the invalid MQTT prefix "${prefix}"`);
				this.health.ignoredPrefixes.push(prefix);
				continue;
			}
			const dev = clockId(prefix);
			if (dev === ROOT || dev === 'info') {
				this.log.warn(
					`Ignoring the clock with the MQTT prefix "${prefix}": its objects would clash with "${dev}"`,
				);
				this.health.ignoredPrefixes.push(prefix);
				continue;
			}
			if (seen.has(dev)) {
				this.log.warn(`Ignoring the second clock with the MQTT prefix "${prefix}"`);
				this.health.ignoredPrefixes.push(prefix);
				continue;
			}
			seen.add(dev);
			this.configuredPrefixes.add(prefix);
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
			this.health.mqttStartFailed = true;
		}
	}

	/**
	 * What the instance knows is wrong now, for the answer to getHealth.
	 *
	 * @returns {import('./lib/health').HealthStatus} the status
	 */
	healthStatus() {
		/** @type {Map<string, {name: string, clocks: string[], error: string}>} */
		const templateErrors = new Map();
		/** @type {{clock: string, items: {name: string, error: string}[]}[]} */
		const refusals = [];
		for (const clock of this.clocks.values()) {
			/** @type {{name: string, error: string}[]} */
			const refused = [];
			const running = [
				...[...clock.manager.apps.values()].map(app => ({ app, error: app.lastError })),
				...[...clock.manager.notifications.values()].map(rule => ({ app: rule, error: rule.error })),
			];
			for (const { app, error } of running) {
				if (!app.enabled) {
					continue;
				}
				if (error) {
					// the same item fails alike on every clock: one finding per item
					const entry = templateErrors.get(app.name);
					if (entry) {
						entry.clocks.push(clock.title);
					} else {
						templateErrors.set(app.name, { name: app.name, clocks: [clock.title], error });
					}
				}
				if (app.clockError) {
					refused.push({ name: app.name, error: app.clockError });
				}
			}
			if (refused.length) {
				refusals.push({ clock: clock.title, items: refused });
			}
		}
		return {
			mqttStartFailed: this.health.mqttStartFailed,
			noClock: this.clocks.size === 0,
			ignoredPrefixes: this.health.ignoredPrefixes,
			templateErrors: [...templateErrors.values()],
			refusals,
		};
	}

	/**
	 * A login of the settings, typed or from the credential storage. A credential is followed: when
	 * it changes, the adapter restarts with it.
	 *
	 * @param {'mqtt'|'http'} key which login
	 * @param {string} what what it is for, for the log
	 * @returns {Promise<import('./lib/credentials').Login>} the login
	 */
	async login(key, what) {
		const config = /** @type {Record<string, any>} */ (this.config);
		const login = await resolveLogin({
			adapter: this,
			api: utils.Credentials,
			source: config[`${key}LoginSource`],
			credential: config[`${key}CredentialId`],
			username: key === 'mqtt' ? config.username : config.httpUsername,
			password: key === 'mqtt' ? config.password : config.httpPassword,
			what,
		});
		if (login.credentialId && utils.Credentials && typeof utils.Credentials.subscribeCredentials === 'function') {
			try {
				const unsubscribe = await utils.Credentials.subscribeCredentials(this, login.credentialId, () => {
					if (!this.unloading) {
						this.log.info(`The credential ${login.credentialId} changed: restarting with it`);
						this.restart();
					}
				});
				this.credentialUnsubscribers.push(unsubscribe);
			} catch (err) {
				this.log.debug(
					`Cannot follow ${login.credentialId}: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		}
		if (login.credentialId) {
			this.log.info(`Using the credential ${login.credentialId} for the ${what}`);
		}
		return login;
	}

	/**
	 * A clock published its device state: remember it, and say once when it is not in the settings.
	 *
	 * @param {string} topic `<prefix>/state/device`
	 * @param {string} payload device state
	 */
	onDeviceSeen(topic, payload) {
		const prefix = topic.slice(0, -'/state/device'.length);
		let data;
		try {
			data = JSON.parse(payload);
		} catch {
			return;
		}
		// Only what looks like AWTRIX NG: it reports its version and its uptime.
		if (!data || typeof data !== 'object' || typeof data.version !== 'string' || !('uptimeSeconds' in data)) {
			return;
		}
		const first = !this.seen.has(prefix);
		this.seen.set(prefix, {
			prefix,
			ip: typeof data.ipAddress === 'string' ? data.ipAddress.slice(0, 40) : '',
			version: data.version.slice(0, 20),
			seen: Date.now(),
		});
		if (first && !this.configuredPrefixes.has(prefix)) {
			this.log.info(
				`Found an AWTRIX NG clock with the MQTT prefix "${prefix}"${data.ipAddress ? ` at ${data.ipAddress}` : ''}: add it in the instance settings (Clocks) to use it`,
			);
		}
	}

	/** @returns {{prefix: string, ip: string, version: string, configured: boolean}[]} clocks seen on MQTT */
	discovered() {
		return [...this.seen.values()]
			.sort((a, b) => a.prefix.localeCompare(b.prefix))
			.map(({ prefix, ip, version }) => ({
				prefix,
				ip,
				version,
				configured: this.configuredPrefixes.has(prefix),
			}));
	}

	/**
	 * The clocks seen on MQTT, as the settings show them.
	 *
	 * @param {{prefix: string, ip: string, version: string, configured: boolean}[]} clocks clocks
	 * @returns {Promise<string>} text
	 */
	async discoveredText(clocks) {
		const language = (await this.getForeignObjectAsync('system.config'))?.common?.language;
		const de = language === 'de';
		if (!this.transport || !this.transport.connected) {
			return de
				? 'Keine MQTT-Verbindung: Einstellungen speichern und die Instanz starten, dann erscheinen hier die gefundenen Uhren.'
				: 'Not connected to MQTT: save the settings and start the instance, then the clocks found appear here.';
		}
		if (!clocks.length) {
			return de
				? 'Noch keine AWTRIX-NG-Uhr gesehen. Ist MQTT auf der Uhr eingeschaltet und zeigt es auf denselben Broker?'
				: 'No AWTRIX NG clock seen yet. Is MQTT on in the clock, pointing to the same broker?';
		}
		const lines = clocks.map(c => {
			const where = [c.ip, c.version && `NG ${c.version}`].filter(Boolean).join(', ');
			const state = c.configured ? (de ? 'eingerichtet' : 'set up') : de ? 'neu' : 'new';
			return `${c.prefix}${where ? ` (${where})` : ''}: ${state}`;
		});
		return `${de ? 'Gefundene Uhren' : 'Clocks found'}: ${lines.join(' · ')}`;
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
		await this.store.ensureClockFolders(dev);

		const manager = new ClockManager({
			driver: new AwtrixNGDriver(prefix),
			transport: /** @type {InstanceType<typeof MqttTransport>} */ (this.transport),
			icons: /** @type {InstanceType<typeof IconStore>} */ (this.icons),
			cache: /** @type {InstanceType<typeof StateCache>} */ (this.cache),
			timers: this.timers,
			log: this.log,
			name: title,
		});
		manager.files.setCredentials(this.httpLogin.username, this.httpLogin.password);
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
		await this.applyClock(clock);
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
			// typedetector (vis, iot) only knows indicator.maintenance.unreach; info.online stays for existing scripts
			[
				`${dev}.info.unreachable`,
				{
					type: 'state',
					common: {
						name: { en: 'Clock unreachable', de: 'Uhr nicht erreichbar' },
						type: 'boolean',
						role: 'indicator.maintenance.unreach',
						read: true,
						write: false,
						def: true,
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
					this.setStateChangedAsync(`${clock.dev}.info.unreachable`, m.online !== true, true),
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
	 * Render every running app and indicator again: an image of the library they use may have changed.
	 */
	async imagesChanged() {
		for (const clock of this.clocks.values()) {
			for (const app of clock.manager.apps.values()) {
				await app.render();
			}
		}
	}

	/**
	 * Read the items from their objects, and bring every clock in line.
	 */
	async applyItems() {
		this.items = await this.store.load();
		for (const clock of this.clocks.values()) {
			await this.applyClock(clock);
		}
	}

	/**
	 * Bring a clock in line with the items it runs: their switches, and its manager. New items start
	 * when their `enabled` state says so (on by default).
	 *
	 * @param {import('./lib/studioApi').ClockRuntime} clock clock
	 */
	async applyClock(clock) {
		clock.items = this.items.filter(item => runsOn(item, clock.dev));
		await this.store.syncClock(clock.dev, clock.items);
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
			for (const unsubscribe of this.credentialUnsubscribers) {
				await unsubscribe().catch(() => undefined);
			}
			this.credentialUnsubscribers = [];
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
	 * The states each app's and indicator's template read in its last render, over all clocks.
	 *
	 * @returns {Map<string, Set<string>>} item id → state ids
	 */
	templateStateIds() {
		/** @type {Map<string, Set<string>>} */
		const out = new Map();
		for (const clock of this.clocks.values()) {
			for (const [itemId, app] of clock.manager.apps) {
				const ids = app.enabled && app.watchedKey ? String(app.watchedKey).split('\n').filter(Boolean) : [];
				if (ids.length) {
					out.set(itemId, new Set([...(out.get(itemId) || []), ...ids]));
				}
			}
		}
		return out;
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
		if (obj.command.startsWith('dm:')) {
			// the device manager: lib/deviceManagement.js answers
			return;
		}
		let answer;
		if (obj.command === 'help') {
			answer = { help: HELP, commands: COMMANDS };
		} else if (obj.command === 'getHealth') {
			// admin's system health (common.supportedMessages.health)
			answer = health.collectHealth(this.healthStatus());
		} else if (obj.command === 'getStateUsages') {
			// admin >= 8.3.28 / js-controller 8: objects tab "Used in" (common.supportedMessages.stateUsages)
			answer = stateUsages.collectStateUsages(
				{ namespace: this.namespace, items: this.items, templateIds: this.templateStateIds() },
				obj.message,
			);
		} else if (obj.command === 'getDisplays') {
			// the options of the web component's setting "clock" (a selectSendTo)
			answer = [...this.clocks.values()].map(({ dev, title }) => ({ value: dev, label: title }));
		} else if (obj.command === 'discover') {
			const clocks = this.discovered();
			// `text` is what the settings show (a textSendTo).
			answer = { result: clocks, text: await this.discoveredText(clocks) };
		} else if (obj.command === 'notify') {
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
