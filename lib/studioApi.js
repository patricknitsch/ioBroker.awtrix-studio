'use strict';

/*
 * The commands of the studio tab, received with sendTo.
 *
 * Every value that reaches a template, a topic or the stored items goes through `validation`.
 * Nothing here writes states, so watching the tab leaves the history untouched.
 *
 * Ported from Awtrix Studio for Home Assistant (websocket.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 * Home Assistant streams subscriptions over its websocket; here the tab asks again (long polling for
 * the snapshot, polling for the screen mirror and the preview).
 */

const C = require('./constants');
const { CONF } = C;
const { ICON_NAME_RE } = require('./clockFiles');
const { applyDisplay, defaultIcon } = require('./display');
const { convert, largePixels } = require('./images');
const { iconId } = require('./icons');
const { itemId, itemName, normalizeClocks, runsOn } = require('./itemStore');
const { ImageError } = require('./imageStore');
const { MAX_APP_NAME, MAX_LOOP, cleanOrder } = require('./loop');
const { NotificationRule, configFromData, notificationTemplate } = require('./notifications');
const { InvalidPagesError, parsePages, serializePage } = require('./pages');
const {
	InvalidSimpleOptionsError,
	buildAppTemplate,
	buildIndicatorTemplate,
	fitToScreen,
} = require('./simpleTemplates');
const { Template, HELPERS } = require('./templateEngine');
const {
	ACTION_ADD,
	ACTION_REPLACE,
	MAX_ITEMS,
	InvalidDocumentError,
	exportDocument,
	parseDocument,
	planImport,
	planToDict,
} = require('./transfer');
const { Invalid, normalize, normalizeNotification } = require('./validation');

/** How long a snapshot request waits for a change before it answers anyway (ms). */
const LONG_POLL = 9000;
/** Changes are gathered this long before a waiting snapshot request is answered (ms). */
const SNAPSHOT_COALESCE = 100;
/** How long the list of states for the pickers is kept (ms). */
const INDEX_MAX_AGE = 60000;

class ApiError extends Error {
	/**
	 * @param {string} code code
	 * @param {string} message message
	 */
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

/**
 * @typedef {object} ClockRuntime
 * @property {string} dev object id of the clock (also its id in the tab)
 * @property {string} title name
 * @property {string} prefix MQTT prefix
 * @property {InstanceType<typeof import('./clockManager').ClockManager>} manager manager
 * @property {import('./clockManager').Item[]} items the items it runs
 * @property {string[]} order loop order
 * @property {number} version incremented on every change
 * @property {Set<() => void>} waiters snapshot requests waiting for a change
 * @property {any} coalesce timer
 */

/**
 * @typedef {object} StudioHost
 * @property {Map<string, ClockRuntime>} clocks clocks
 * @property {InstanceType<typeof import('./itemStore').ItemStore>} store item store
 * @property {InstanceType<typeof import('./stateCache').StateCache>} cache states
 * @property {import('./stateCache').CacheBackend} backend how states are read
 * @property {InstanceType<typeof import('./icons').IconStore>} icons icons
 * @property {InstanceType<typeof import('./imageStore').ImageStore>} images the image library
 * @property {() => Promise<void>} imagesChanged render the apps again (an image they use may have changed)
 * @property {ioBroker.Logger} log logger
 * @property {import('./liveApp').Timers} timers timers
 * @property {() => import('./clockManager').Item[]} items all items (shared by the clocks)
 * @property {() => Promise<void>} applyItems reload the items and bring every clock in line
 * @property {(clock: ClockRuntime, id: string, enabled: boolean) => Promise<boolean>} setEnabled switch an item
 * @property {() => Promise<Record<string, any>[]>} listStates every state, for the pickers
 */

class StudioApi {
	/**
	 * @param {StudioHost} host the adapter's side
	 */
	constructor(host) {
		this.host = host;
		this.index = null;
	}

	/**
	 * A clock changed: answer the snapshot requests waiting for it.
	 *
	 * @param {ClockRuntime} clock clock
	 */
	changed(clock) {
		clock.version++;
		if (clock.coalesce) {
			return;
		}
		clock.coalesce = this.host.timers.setTimeout(() => {
			clock.coalesce = null;
			const waiters = [...clock.waiters];
			clock.waiters.clear();
			waiters.forEach(resolve => resolve());
		}, SNAPSHOT_COALESCE);
	}

	/** Answer every waiting request (on unload). */
	releaseWaiters() {
		for (const clock of this.host.clocks.values()) {
			const waiters = [...clock.waiters];
			clock.waiters.clear();
			waiters.forEach(resolve => resolve());
		}
	}

	/**
	 * Run a command.
	 *
	 * @param {string} command command
	 * @param {any} message message
	 * @returns {Promise<any>} the answer: `{result}` or `{error: {code, message}}`
	 */
	async handle(command, message) {
		const msg = message && typeof message === 'object' && !Array.isArray(message) ? message : {};
		const commands = {
			clocks: () => this.clocks(),
			snapshot: m => this.snapshot(m),
			screen: m => this.screen(m),
			display: m => this.display(m),
			preview: m => this.preview(m),
			save: m => this.save(m),
			'notification/save': m => this.notificationSave(m),
			'notification/test': m => this.notificationTest(m),
			delete: m => this.delete(m),
			assign: m => this.assign(m),
			enable: m => this.enable(m),
			test: m => this.test(m),
			show: m => this.show(m),
			navigate: m => this.navigate(m),
			republish: m => this.republish(m),
			loop: m => this.loop(m),
			order: m => this.order(m),
			export: m => this.export(m),
			import: m => this.import(m),
			'icons/search': m => this.iconSearch(m),
			'icons/get': m => this.iconGet(m),
			'icons/clock': m => this.iconClock(m),
			'images/list': () => this.host.images.list(),
			'images/get': m => this.imageGet(m),
			'images/save': m => this.imageSave(m),
			'images/delete': m => this.imageDelete(m),
			'states/index': () => this.statesIndex(),
			'states/get': m => this.statesGet(m),
			helpers: async () => HELPERS,
		};
		const run = Object.hasOwn(commands, command) ? commands[command] : null;
		if (!run) {
			return { error: { code: 'unknown_command', message: `Unknown command ${command}` } };
		}
		try {
			return { result: await run(msg) };
		} catch (err) {
			if (err instanceof ApiError) {
				return { error: { code: err.code, message: err.message } };
			}
			this.host.log.warn(
				`Studio command ${command} failed: ${err instanceof Error ? err.stack || err.message : String(err)}`,
			);
			return { error: { code: 'failed', message: err instanceof Error ? err.message : String(err) } };
		}
	}

	// -------------------------------------------------------------- images

	/**
	 * One image of the library, with its data URI.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async imageGet(msg) {
		const image = this.host.images.get(msg.name);
		if (!image) {
			throw new ApiError('not_found', 'Unknown image');
		}
		return image;
	}

	/**
	 * Store an image (new, or replacing the one of that name); apps using it are rendered again.
	 *
	 * @param {Record<string, any>} msg message: name, and data (data URI or Base64 of a GIF or JPEG) or
	 *   lametric (the id of a LaMetric icon; name defaults to lametric_<id>)
	 */
	async imageSave(msg) {
		let data = msg.data;
		let name = msg.name;
		if (msg.lametric !== undefined) {
			const id = Number(String(msg.lametric).replace(/^lametric:/, ''));
			if (!Number.isInteger(id) || id < 1 || id > 9999999) {
				return { errors: { image: 'invalid_image' }, detail: 'Invalid LaMetric icon' };
			}
			const icon = await this.host.icons.get(id);
			if (!icon) {
				return { errors: { image: 'lametric_unavailable' }, detail: `LaMetric icon ${id} is not available` };
			}
			// The animation as LaMetric has it, else the still image.
			data = icon.gif ? `data:image/gif;base64,${icon.gif}` : `data:image/jpeg;base64,${icon.jpeg}`;
			name = name || `lametric_${id}`;
		}
		try {
			const info = await this.host.images.save(name, data);
			await this.host.imagesChanged();
			return info;
		} catch (err) {
			if (err instanceof ImageError) {
				return {
					errors: { [err.code === 'invalid_image_name' ? 'name' : 'image']: err.code },
					detail: err.message,
				};
			}
			throw err;
		}
	}

	/**
	 * @param {Record<string, any>} msg message: name
	 */
	async imageDelete(msg) {
		if (!(await this.host.images.remove(msg.name))) {
			throw new ApiError('not_found', 'Unknown image');
		}
		await this.host.imagesChanged();
		return null;
	}

	// -------------------------------------------------------------- helpers

	/**
	 * @param {Record<string, any>} msg message
	 * @returns {ClockRuntime} the clock
	 */
	clock(msg) {
		const clock = typeof msg.entry_id === 'string' ? this.host.clocks.get(msg.entry_id) : undefined;
		if (!clock) {
			throw new ApiError('not_found', 'Unknown clock');
		}
		return clock;
	}

	/**
	 * @param {ClockRuntime} clock clock
	 * @param {any} id item id
	 * @param {string} [kind] its kind, if it must be one
	 * @returns {import('./clockManager').Item|null} the item (null: none given)
	 */
	item(clock, id, kind) {
		if (id === undefined || id === null) {
			return null;
		}
		// Any item, also one that runs on other clocks only: it can be edited from every clock.
		const item = this.host.items().find(i => i.id === id);
		if (!item || (kind && item.kind !== kind)) {
			throw new ApiError('not_found', 'Unknown item');
		}
		return item;
	}

	/**
	 * The context validation needs.
	 *
	 * @param {ClockRuntime} clock clock
	 * @param {import('./clockManager').Item|null} existing the item being edited
	 * @param {boolean} [preview] the form is still being filled in
	 * @returns {import('./validation').NormalizeContext} context
	 */
	context(clock, existing, preview = false) {
		return {
			cache: this.host.cache,
			existing: existing ? existing.data : null,
			preview,
			// Names are shared by all clocks.
			taken: (kind, name) => this.host.items().some(i => i.kind === kind && itemName(i.kind, i.data) === name),
		};
	}

	/**
	 * @param {Record<string, any>} msg message
	 * @returns {Record<string, any>} the form data, checked to be an object
	 */
	data(msg) {
		const data = msg.data;
		if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length > 96) {
			throw new ApiError('invalid_format', 'Invalid data');
		}
		return data;
	}

	/**
	 * What the tab shows of a clock.
	 *
	 * @param {ClockRuntime} clock clock
	 * @returns {Record<string, any>} snapshot
	 */
	snapshotOf(clock) {
		const manager = clock.manager;
		const items = clock.items.map(item => {
			if (item.kind === C.KIND_NOTIFICATION) {
				const rule = manager.notifications.get(item.id);
				return {
					subentry_id: item.id,
					kind: item.kind,
					title: item.title,
					data: item.data,
					clocks: item.clocks,
					enabled: Boolean(rule && rule.enabled),
					active: Boolean(rule && rule.active),
					last_sent: rule && rule.lastSent ? rule.lastSent.toISOString() : null,
					error: rule ? rule.lastError : null,
				};
			}
			const app = manager.apps.get(item.id);
			return {
				subentry_id: item.id,
				kind: item.kind,
				title: item.title,
				data: item.data,
				clocks: item.clocks,
				enabled: Boolean(app && app.enabled),
				on_screen: Boolean(app && app.onScreen),
				pages: app ? app.pages.map(p => JSON.parse(p)) : [],
				page_index: app ? app.pageIndex : 0,
				error: app ? app.lastError : null,
				clock_error: app ? app.clockError : null,
			};
		});
		const display = manager.display;
		return {
			entry_id: clock.dev,
			title: clock.title,
			prefix: clock.prefix,
			firmware: manager.driver.firmware,
			loaded: true,
			connected: manager.transport.connected,
			online: manager.online,
			firmware_seen: manager.firmwareSeen,
			current_app: manager.currentApp,
			address: manager.files.address,
			version: manager.driver.version ? manager.driver.version.join('.') : null,
			order: clock.order,
			loop: manager.loop,
			capabilities: manager.capabilities,
			display: { width: display.width, height: display.height, scale: display.scale, known: display.known },
			features: { screen: true, navigate: true, order: true, icon_files: true, notifications: true },
			items,
			// The items of the other clocks, to use on this one too.
			library: this.host
				.items()
				.filter(item => !runsOn(item, clock.dev))
				.map(item => ({
					subentry_id: item.id,
					kind: item.kind,
					title: item.title,
					data: item.data,
					clocks: item.clocks,
				})),
		};
	}

	/**
	 * The template an item renders (what the clock would get: no layout on a screen too low).
	 *
	 * @param {ClockRuntime} clock clock
	 * @param {string} kind kind
	 * @param {Record<string, any>} data clean data
	 * @returns {string} template
	 */
	buildTemplate(clock, kind, data) {
		const fitted = fitToScreen(data, clock.manager.display.small);
		if (kind === C.KIND_NOTIFICATION) {
			return notificationTemplate(configFromData(fitted));
		}
		if (fitted[CONF.MODE] !== C.MODE_SIMPLE) {
			return fitted[CONF.TEMPLATE];
		}
		return kind === C.KIND_INDICATOR ? buildIndicatorTemplate(fitted) : buildAppTemplate(fitted);
	}

	/**
	 * The clocks an item is to run on: as the message says, or as before, or all of them.
	 *
	 * @param {Record<string, any>} msg message
	 * @param {import('./clockManager').Item|null} existing the item being edited
	 * @returns {string|string[]} clocks
	 */
	clocksOf(msg, existing) {
		if (msg.clocks === undefined) {
			return existing && existing.clocks ? existing.clocks : C.ALL_CLOCKS;
		}
		const clocks = normalizeClocks(msg.clocks);
		if (clocks === null) {
			throw new ApiError('invalid_format', 'Invalid clocks');
		}
		return clocks;
	}

	/**
	 * An indicator another one already lights on a clock both run on.
	 *
	 * @param {string} kind kind
	 * @param {Record<string, any>} data clean data
	 * @param {string|string[]} clocks the clocks it is to run on
	 * @returns {Record<string, any>|null} the answer the form shows, or null: no clash
	 */
	positionClash(kind, data, clocks) {
		if (kind !== C.KIND_INDICATOR) {
			return null;
		}
		const id = itemId(kind, data);
		for (const clock of this.host.clocks.values()) {
			if (!runsOn({ clocks }, clock.dev)) {
				continue;
			}
			const other = this.host
				.items()
				.find(
					i =>
						i.kind === C.KIND_INDICATOR &&
						i.id !== id &&
						runsOn(i, clock.dev) &&
						String(i.data[CONF.INDICATOR]) === String(data[CONF.INDICATOR]),
				);
			if (other) {
				return { errors: { [CONF.INDICATOR]: 'indicator_in_use' }, detail: `${other.title} – ${clock.title}` };
			}
		}
		return null;
	}

	/**
	 * Store a new or changed item on the clocks it is to run on, and apply it.
	 *
	 * @param {string} kind kind
	 * @param {Record<string, any>} data clean data
	 * @param {string|string[]} clocks clocks
	 * @returns {Promise<Record<string, any>>} the answer
	 */
	async keep(kind, data, clocks) {
		const clash = this.positionClash(kind, data, clocks);
		if (clash) {
			return clash;
		}
		const { item } = await this.host.store.save(kind, data, clocks);
		await this.host.applyItems();
		return { subentry_id: item.id };
	}

	/**
	 * @param {unknown} err error
	 * @returns {Record<string, any>} the answer the form shows
	 */
	formError(err) {
		if (err instanceof Invalid) {
			return { errors: { [err.field]: err.key }, detail: err.detail };
		}
		throw err;
	}

	// ------------------------------------------------------------- commands

	async clocks() {
		return [...this.host.clocks.values()].map(clock => ({
			entry_id: clock.dev,
			title: clock.title,
			prefix: clock.prefix,
			firmware: clock.manager.driver.firmware,
			loaded: true,
		}));
	}

	/**
	 * The snapshot of a clock; with `since`, waits until it changed (or a few seconds passed).
	 *
	 * @param {Record<string, any>} msg message
	 */
	async snapshot(msg) {
		const clock = this.clock(msg);
		if (Number.isInteger(msg.since) && msg.since === clock.version) {
			await new Promise(resolve => {
				const done = () => {
					this.host.timers.clearTimeout(timer);
					clock.waiters.delete(done);
					resolve(undefined);
				};
				const timer = this.host.timers.setTimeout(done, LONG_POLL);
				clock.waiters.add(done);
			});
		}
		return { version: clock.version, snapshot: this.snapshotOf(clock) };
	}

	/**
	 * The clock's real screen, asked for every second while the tab asks for it.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async screen(msg) {
		const clock = this.clock(msg);
		const { screen, at } = clock.manager.watchScreen();
		return screen ? { width: screen.width, height: screen.height, pixels: screen.pixels, at } : null;
	}

	/**
	 * What a clock's display shows now, for the web component: always with the size of the display, the pixels
	 * only while they are current.
	 *
	 * @param {Record<string, any>} msg message: clock (object id), empty for the first clock
	 */
	async display(msg) {
		const { manager, title } = this.clock({ entry_id: msg.clock || [...this.host.clocks.keys()][0] });
		const { screen } = manager.watchScreen();
		const current = manager.screenFresh ? screen : null;
		const { width, height } = current || manager.display;
		return { name: title, online: manager.online === true, width, height, pixels: current && current.pixels };
	}

	/**
	 * Render an item being edited, once, without saving it.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async preview(msg) {
		const clock = this.clock(msg);
		const kind = msg.kind;
		if (!C.KINDS.includes(kind)) {
			throw new ApiError('invalid_format', 'Invalid kind');
		}
		const existing = this.item(clock, msg.subentry_id);
		let data;
		let source;
		try {
			const ctx = this.context(clock, existing, true);
			data =
				kind === C.KIND_NOTIFICATION
					? normalizeNotification(this.data(msg), ctx)
					: normalize(kind, this.data(msg), ctx);
			source = this.buildTemplate(clock, kind, data);
		} catch (err) {
			if (err instanceof Invalid) {
				return { pages: [], error: err.key, detail: err.detail, field: err.field };
			}
			if (err instanceof InvalidSimpleOptionsError) {
				return { pages: [], error: 'invalid_template', detail: err.message };
			}
			throw err;
		}
		const generated = data[CONF.MODE] === C.MODE_SIMPLE ? source : null;
		let result;
		try {
			result = await new Template(source, this.host.cache, {
				filename: 'preview.js',
				display: () => clock.manager.display,
			}).render();
		} catch (err) {
			return {
				pages: [],
				error: 'invalid_template',
				detail: err instanceof Error ? err.message : String(err),
				template: generated,
			};
		}
		if (result.error) {
			return { pages: [], error: 'invalid_template', detail: result.error, template: generated };
		}
		let pages;
		try {
			pages = parsePages(result.result);
		} catch (err) {
			if (err instanceof InvalidPagesError) {
				return { pages: [], error: 'invalid_pages', detail: err.message, template: generated };
			}
			throw err;
		}
		if (kind === C.KIND_NOTIFICATION || kind === C.KIND_INDICATOR) {
			pages = pages.slice(0, 1);
		} else {
			pages = applyDisplay(pages, data[CONF.DISPLAY], { icon: defaultIcon(data) });
		}
		return { pages, error: null, template: generated };
	}

	/**
	 * Create or update an app or indicator.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async save(msg) {
		const clock = this.clock(msg);
		const kind = msg.kind;
		if (!C.MANAGED_KINDS.includes(kind)) {
			throw new ApiError('invalid_format', 'Invalid kind');
		}
		const existing = this.item(clock, msg.subentry_id, kind);
		const clocks = this.clocksOf(msg, existing);
		let data;
		try {
			data = normalize(kind, this.data(msg), this.context(clock, existing));
		} catch (err) {
			return this.formError(err);
		}
		if (existing && existing.id !== itemId(kind, data)) {
			throw new ApiError('invalid_format', 'An item cannot be renamed');
		}
		return this.keep(kind, data, clocks);
	}

	/**
	 * Create or update a notification.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async notificationSave(msg) {
		const clock = this.clock(msg);
		const existing = this.item(clock, msg.subentry_id, C.KIND_NOTIFICATION);
		const clocks = this.clocksOf(msg, existing);
		let data;
		try {
			data = normalizeNotification(this.data(msg), this.context(clock, existing));
		} catch (err) {
			return this.formError(err);
		}
		return this.keep(C.KIND_NOTIFICATION, data, clocks);
	}

	/**
	 * Show an unsaved notification on the clock for a few seconds.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async notificationTest(msg) {
		const clock = this.clock(msg);
		const existing = this.item(clock, msg.subentry_id);
		let data;
		try {
			data = normalizeNotification(this.data(msg), this.context(clock, existing));
		} catch (err) {
			return this.formError(err);
		}
		const manager = clock.manager;
		const rule = new NotificationRule(
			{
				driver: manager.driver,
				cache: this.host.cache,
				timers: this.host.timers,
				log: this.host.log,
				publish: (topic, payload) => manager.publishRaw(topic, payload),
				display: () => manager.display,
			},
			configFromData(fitToScreen(data, manager.display.small)),
		);
		const error = await rule.test();
		if (error) {
			return { errors: { base: 'notification_failed' }, detail: error };
		}
		return { published: true };
	}

	/**
	 * Delete an item, on every clock (it is removed from them too).
	 *
	 * @param {Record<string, any>} msg message
	 */
	async delete(msg) {
		const clock = this.clock(msg);
		const item = this.item(clock, msg.subentry_id);
		if (!item) {
			throw new ApiError('not_found', 'Unknown item');
		}
		await this.host.store.remove(item.id);
		await this.host.applyItems();
		return null;
	}

	/**
	 * Let an item run on this clock too, or no longer.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async assign(msg) {
		const clock = this.clock(msg);
		const item = this.item(clock, msg.subentry_id);
		if (!item || typeof msg.assigned !== 'boolean') {
			throw new ApiError('not_found', 'Unknown item');
		}
		if (msg.assigned === runsOn(item, clock.dev)) {
			return { subentry_id: item.id };
		}
		let clocks;
		if (msg.assigned) {
			clocks = normalizeClocks([...(Array.isArray(item.clocks) ? item.clocks : []), clock.dev]);
		} else {
			// From "all clocks" to all the others.
			const from = Array.isArray(item.clocks) ? item.clocks : [...this.host.clocks.keys()];
			clocks = normalizeClocks(from.filter(dev => dev !== clock.dev));
		}
		return this.keep(item.kind, item.data, /** @type {string[]} */ (clocks));
	}

	/**
	 * Turn an item on or off, through its switch.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async enable(msg) {
		const clock = this.clock(msg);
		const item = this.item(clock, msg.subentry_id);
		if (!item || typeof msg.enabled !== 'boolean') {
			throw new ApiError('not_found', 'Switch not available');
		}
		await this.host.setEnabled(clock, item.id, msg.enabled);
		return null;
	}

	/**
	 * Show an unsaved app or indicator on the clock for a few seconds.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async test(msg) {
		const clock = this.clock(msg);
		const kind = msg.kind;
		if (!C.MANAGED_KINDS.includes(kind)) {
			throw new ApiError('invalid_format', 'Invalid kind');
		}
		const existing = this.item(clock, msg.subentry_id);
		const page = Number.isInteger(msg.page) ? Math.max(0, Math.min(50, msg.page)) : 0;
		let data;
		let pages;
		try {
			data = normalize(kind, this.data(msg), this.context(clock, existing));
			const result = await new Template(this.buildTemplate(clock, kind, data), this.host.cache, {
				display: () => clock.manager.display,
			}).render();
			if (result.error) {
				return { errors: { [CONF.TEMPLATE]: 'invalid_template' }, detail: result.error };
			}
			pages = applyDisplay(parsePages(result.result), data[CONF.DISPLAY], { icon: defaultIcon(data) });
		} catch (err) {
			if (err instanceof Invalid) {
				return this.formError(err);
			}
			if (err instanceof InvalidSimpleOptionsError || err instanceof InvalidPagesError) {
				return { errors: { [CONF.TEMPLATE]: 'invalid_template' }, detail: err.message };
			}
			throw err;
		}
		const manager = clock.manager;
		const topic =
			kind === C.KIND_INDICATOR
				? manager.driver.indicatorTopic(data[CONF.INDICATOR])
				: manager.driver.appTopic(data[CONF.APP_NAME]);
		const payload = pages.length
			? serializePage(pages[Math.min(page, pages.length - 1)])
			: manager.driver.removePayload;
		const restore = existing ? manager.apps.get(existing.id) || null : null;
		const error = await manager.test(topic, payload, restore);
		if (error) {
			return { errors: { base: 'payload_too_large' }, detail: error };
		}
		if (kind === C.KIND_APP && pages.length) {
			await manager.send(manager.driver.showApp(data[CONF.APP_NAME]));
		}
		return { published: pages.length > 0 };
	}

	/**
	 * Bring an app on screen now.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async show(msg) {
		const clock = this.clock(msg);
		if (typeof msg.app_name !== 'string' || !C.APP_NAME_RE.test(msg.app_name)) {
			throw new ApiError('invalid_format', 'Invalid app name');
		}
		await clock.manager.send(clock.manager.driver.showApp(msg.app_name));
		return null;
	}

	/**
	 * @param {Record<string, any>} msg message
	 */
	async navigate(msg) {
		const clock = this.clock(msg);
		await clock.manager.send(clock.manager.driver.navigate(Boolean(msg.forward)));
		return null;
	}

	/**
	 * @param {Record<string, any>} msg message
	 */
	async republish(msg) {
		const clock = this.clock(msg);
		await clock.manager.republishAll();
		return null;
	}

	/**
	 * @param {Record<string, any>} msg message
	 */
	async loop(msg) {
		const clock = this.clock(msg);
		return { loop: await clock.manager.refreshLoop() };
	}

	/**
	 * Store the order of the app loop; the clock follows it from then on.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async order(msg) {
		const clock = this.clock(msg);
		if (
			!Array.isArray(msg.order) ||
			msg.order.length > MAX_LOOP ||
			msg.order.some(n => typeof n !== 'string' || !n || n.length > MAX_APP_NAME)
		) {
			throw new ApiError('invalid_format', 'Invalid order');
		}
		const order = cleanOrder(msg.order);
		await this.host.store.saveOrder(clock.dev, order);
		clock.order = order;
		clock.manager.setOrder(order);
		this.changed(clock);
		return { order };
	}

	/**
	 * @param {Record<string, any>} msg message
	 */
	async export(msg) {
		const clock = this.clock(msg);
		/** @type {string[]|null} */
		let ids = null;
		if (msg.subentry_ids !== undefined) {
			if (
				!Array.isArray(msg.subentry_ids) ||
				!msg.subentry_ids.length ||
				msg.subentry_ids.length > MAX_ITEMS ||
				msg.subentry_ids.some(id => typeof id !== 'string')
			) {
				throw new ApiError('invalid_format', 'Invalid items');
			}
			ids = msg.subentry_ids;
		}
		return exportDocument(clock.items, ids);
	}

	/**
	 * Check an export (dry run), then import the chosen items.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async import(msg) {
		const clock = this.clock(msg);
		let rawItems;
		try {
			rawItems = parseDocument(msg.document);
		} catch (err) {
			if (err instanceof InvalidDocumentError) {
				return { error: err.key, items: [] };
			}
			throw err;
		}
		const choices = Array.isArray(msg.choices) ? msg.choices.slice(0, MAX_ITEMS) : null;
		const plans = await planImport(
			{ items: clock.items, allItems: this.host.items(), cache: this.host.cache, backend: this.host.backend },
			rawItems,
			choices,
		);
		let imported = 0;
		if (!msg.dry_run) {
			for (const plan of plans) {
				if (!plan.data || !plan.kind) {
					continue;
				}
				if (plan.action === ACTION_ADD || (plan.action === ACTION_REPLACE && plan.replaces)) {
					// Imported into this clock: a replaced item keeps its other clocks.
					const replaced = plan.replaces ? this.host.items().find(i => i.id === plan.replaces) : null;
					const clocks =
						replaced && replaced.clocks === C.ALL_CLOCKS
							? C.ALL_CLOCKS
							: normalizeClocks([
									...(replaced && Array.isArray(replaced.clocks) ? replaced.clocks : []),
									clock.dev,
								]);
					await this.host.store.save(plan.kind, plan.data, /** @type {string|string[]} */ (clocks));
					imported++;
				}
			}
			if (imported) {
				await this.host.applyItems();
			}
		}
		return { error: null, imported, items: plans.map(planToDict) };
	}

	/**
	 * Search the LaMetric icon gallery.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async iconSearch(msg) {
		const query = typeof msg.query === 'string' ? msg.query.trim().slice(0, 64) : '';
		const page = Number.isInteger(msg.page) ? Math.max(1, Math.min(100, msg.page)) : 1;
		try {
			return await this.host.icons.search(query, page);
		} catch (err) {
			throw new ApiError('icons_unavailable', err instanceof Error ? err.message : String(err));
		}
	}

	/**
	 * Download a LaMetric icon (once) and return its pixels for the preview.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async iconGet(msg) {
		const id = Number(msg.icon_id);
		if (!Number.isInteger(id) || id < 1 || id > 9999999) {
			throw new ApiError('invalid_format', 'Invalid icon');
		}
		const icon = await this.host.icons.get(id);
		if (!icon) {
			throw new ApiError('icons_unavailable', 'Icon not available');
		}
		return { pixels: icon.pixels, animated: icon.animated };
	}

	/**
	 * The pixels of an icon stored on the clock, for the preview (null when there is no such file).
	 *
	 * @param {Record<string, any>} msg message
	 */
	async iconClock(msg) {
		const clock = this.clock(msg);
		if (typeof msg.name !== 'string' || !ICON_NAME_RE.test(msg.name)) {
			throw new ApiError('invalid_format', 'Invalid icon name');
		}
		try {
			const data = await clock.manager.files.readIcon(msg.name);
			if (!data) {
				return { pixels: null, large: null };
			}
			return { pixels: convert(data).pixels, large: largePixels(data) };
		} catch (err) {
			throw new ApiError('icons_unavailable', err instanceof Error ? err.message : String(err));
		}
	}

	/** Every state, with its name, unit and value list, for the pickers (kept a minute). */
	async statesIndex() {
		if (!this.index || Date.now() - this.index.at > INDEX_MAX_AGE) {
			this.index = { at: Date.now(), items: await this.host.listStates() };
		}
		return this.index.items;
	}

	/**
	 * The current values of a few states.
	 *
	 * @param {Record<string, any>} msg message
	 */
	async statesGet(msg) {
		const ids = Array.isArray(msg.ids) ? msg.ids.filter(id => typeof id === 'string').slice(0, 50) : [];
		const out = {};
		for (const id of ids) {
			try {
				const state = await this.host.backend.getState(id);
				out[id] = state ? state.val : null;
			} catch {
				out[id] = null;
			}
		}
		return out;
	}
}

module.exports = { StudioApi, ApiError, itemId, iconId };
