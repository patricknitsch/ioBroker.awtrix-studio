'use strict';

/*
 * Where the apps, indicators and notifications are kept. They are shared by all clocks: each is
 * stored once, with the clocks it runs on, and every clock it runs on gets an `enabled` switch for
 * it (and buttons for notifications).
 *
 *   awtrix-studio.0.items.apps.<name>            settings (native.awtrixStudio: kind, data, clocks)
 *   awtrix-studio.0.items.indicators.<name>
 *   awtrix-studio.0.items.notifications.<name>
 *   awtrix-studio.0.<clock>.apps.<name>.enabled  per clock (and .send/.dismiss for notifications)
 *
 * Objects, not the instance settings: saving an app must not restart the adapter, and the items are
 * part of every ioBroker backup.
 *
 * Up to 0.0.x the settings were kept in the clock's own channel (`<clock>.apps.<name>`): `migrate`
 * moves them here once.
 */

const C = require('./constants');
const { CONF } = C;

/** The folder of the shared items, beside the clocks. */
const ROOT = 'items';

const FOLDERS = {
	[C.KIND_APP]: 'apps',
	[C.KIND_INDICATOR]: 'indicators',
	[C.KIND_NOTIFICATION]: 'notifications',
};

const FOLDER_NAMES = {
	apps: { en: 'Apps', de: 'Apps' },
	indicators: { en: 'Indicators', de: 'Indikatoren' },
	notifications: { en: 'Notifications', de: 'Benachrichtigungen' },
};

const CLOCK_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The name of an item: what its id and objects are named after.
 *
 * @param {string} kind kind
 * @param {Record<string, any>} data data
 * @returns {string} name
 */
function itemName(kind, data) {
	if (kind === C.KIND_INDICATOR) {
		return String(data[CONF.INDICATOR_NAME] || data[CONF.INDICATOR]);
	}
	if (kind === C.KIND_NOTIFICATION) {
		return String(data[CONF.NOTIFICATION_NAME]);
	}
	return String(data[CONF.APP_NAME]);
}

/**
 * The stable id of an item.
 *
 * @param {string} kind kind
 * @param {Record<string, any>} data data
 * @returns {string} id
 */
function itemId(kind, data) {
	return `${kind}:${itemName(kind, data)}`;
}

/**
 * @param {string} kind kind
 * @param {Record<string, any>} data data
 * @returns {string} shown name
 */
function itemTitle(kind, data) {
	if (kind === C.KIND_INDICATOR) {
		const name = itemName(kind, data);
		const position = String(data[CONF.INDICATOR]);
		return name === position ? `Indicator ${position}` : `${name} (${position})`;
	}
	return itemName(kind, data);
}

/**
 * The object path (below `items` or a clock) of an item id; null for an id that names nothing.
 *
 * @param {string} id item id
 * @returns {string|null} path
 */
function itemPath(id) {
	const match = /^(app|indicator|notification):([A-Za-z0-9_-]{1,32})$/.exec(String(id));
	if (!match) {
		return null;
	}
	return `${FOLDERS[match[1]]}.${match[2]}`;
}

/**
 * The clocks an item runs on, cleaned: ALL_CLOCKS or a list of clock ids; null when invalid.
 *
 * @param {any} value value
 * @returns {string|string[]|null} clocks
 */
function normalizeClocks(value) {
	if (value === C.ALL_CLOCKS) {
		return C.ALL_CLOCKS;
	}
	if (
		!Array.isArray(value) ||
		value.length > 64 ||
		value.some(dev => typeof dev !== 'string' || !CLOCK_ID_RE.test(dev))
	) {
		return null;
	}
	return [...new Set(value)].sort();
}

/**
 * Does an item run on a clock?
 *
 * @param {{clocks?: string|string[]}} item item
 * @param {string} dev clock id
 * @returns {boolean} it does
 */
function runsOn(item, dev) {
	return item.clocks === C.ALL_CLOCKS || (Array.isArray(item.clocks) && item.clocks.includes(dev));
}

/**
 * The items, in objects.
 */
class ItemStore {
	/**
	 * @param {ioBroker.Adapter} adapter adapter
	 */
	constructor(adapter) {
		this.adapter = adapter;
	}

	/**
	 * Create the folders of the shared items.
	 */
	async ensureFolders() {
		await this.adapter.setObjectNotExistsAsync(ROOT, {
			type: 'folder',
			common: {
				name: { en: 'Apps, indicators and notifications', de: 'Apps, Indikatoren und Benachrichtigungen' },
			},
			native: {},
		});
		for (const [folder, name] of Object.entries(FOLDER_NAMES)) {
			await this.adapter.setObjectNotExistsAsync(`${ROOT}.${folder}`, {
				type: 'folder',
				common: { name },
				native: {},
			});
		}
	}

	/**
	 * Create the folders of a clock.
	 *
	 * @param {string} dev clock id
	 */
	async ensureClockFolders(dev) {
		for (const [folder, name] of Object.entries(FOLDER_NAMES)) {
			await this.adapter.setObjectNotExistsAsync(`${dev}.${folder}`, {
				type: 'folder',
				common: { name },
				native: {},
			});
		}
	}

	/**
	 * The channels below a path, with their objects.
	 *
	 * @param {string} path path below the instance
	 * @returns {Promise<{id: string, value: any}[]>} rows (ids relative to the instance)
	 */
	async channels(path) {
		const prefix = `${this.adapter.namespace}.${path}`;
		const view = await this.adapter.getObjectViewAsync('system', 'channel', {
			startkey: prefix,
			endkey: `${prefix}香`,
		});
		return view.rows.map(row => ({ id: row.id.slice(this.adapter.namespace.length + 1), value: row.value }));
	}

	/**
	 * All items, with the clocks they run on.
	 *
	 * @returns {Promise<import('./clockManager').Item[]>} items
	 */
	async load() {
		const items = [];
		for (const row of await this.channels(`${ROOT}.`)) {
			const stored = row.value && row.value.native && row.value.native.awtrixStudio;
			if (!stored || !C.KINDS.includes(stored.kind) || !stored.data || typeof stored.data !== 'object') {
				continue;
			}
			const id = itemId(stored.kind, stored.data);
			if (itemPath(id) === null || row.id !== `${ROOT}.${itemPath(id)}`) {
				continue;
			}
			const clocks = normalizeClocks(stored.clocks) ?? C.ALL_CLOCKS;
			items.push({
				id,
				kind: stored.kind,
				title: itemTitle(stored.kind, stored.data),
				data: stored.data,
				clocks,
			});
		}
		// Apps first, then indicators, then notifications; by name within each.
		items.sort((a, b) => C.KINDS.indexOf(a.kind) - C.KINDS.indexOf(b.kind) || a.title.localeCompare(b.title));
		return items;
	}

	/**
	 * Store an item (new or changed).
	 *
	 * @param {string} kind kind
	 * @param {Record<string, any>} data clean data
	 * @param {string|string[]} clocks the clocks it runs on
	 * @returns {Promise<{item: import('./clockManager').Item, created: boolean}>} the item
	 */
	async save(kind, data, clocks) {
		const id = itemId(kind, data);
		const path = itemPath(id);
		const cleanClocks = normalizeClocks(clocks);
		if (path === null || cleanClocks === null) {
			throw new Error(`invalid item ${id}`);
		}
		const full = `${ROOT}.${path}`;
		const existing = await this.adapter.getObjectAsync(full);
		const title = itemTitle(kind, data);
		/** @type {ioBroker.SettableChannelObject} */
		const obj = {
			type: 'channel',
			common: { name: title, desc: `${kind}, ${data[CONF.MODE]} mode` },
			native: { awtrixStudio: { kind, data, clocks: cleanClocks } },
		};
		// Written whole: settings removed in the tab must not survive in the object.
		await this.adapter.setObjectAsync(full, existing ? { ...existing, ...obj } : obj);
		return { item: { id, kind, title, data, clocks: cleanClocks }, created: !existing };
	}

	/**
	 * Delete an item (its switches on the clocks go with the next `syncClock`).
	 *
	 * @param {string} id item id
	 */
	async remove(id) {
		const path = itemPath(id);
		if (path !== null) {
			await this.adapter.delObjectAsync(`${ROOT}.${path}`, { recursive: true });
		}
	}

	/**
	 * Give a clock the switches of the items it runs, and take away those of the others.
	 *
	 * @param {string} dev clock id
	 * @param {import('./clockManager').Item[]} items the items it runs
	 */
	async syncClock(dev, items) {
		const wanted = new Map(items.map(item => [`${dev}.${itemPath(item.id)}`, item]));
		for (const row of await this.channels(`${dev}.`)) {
			const parts = row.id.split('.');
			if (parts.length === 3 && Object.values(FOLDERS).includes(parts[1]) && !wanted.has(row.id)) {
				await this.adapter.delObjectAsync(row.id, { recursive: true });
			}
		}
		for (const [full, item] of wanted) {
			await this.ensureClockObjects(full, item);
		}
	}

	/**
	 * The channel of an item on a clock, with its switch (and buttons).
	 *
	 * @param {string} full object id below the instance
	 * @param {import('./clockManager').Item} item item
	 */
	async ensureClockObjects(full, item) {
		const title = item.title;
		const existing = await this.adapter.getObjectAsync(full);
		const common = {
			name: title,
			desc: { en: `Settings: ${ROOT}.${itemPath(item.id)}`, de: `Einstellungen: ${ROOT}.${itemPath(item.id)}` },
		};
		if (!existing || JSON.stringify(existing.common.name) !== JSON.stringify(title)) {
			await this.adapter.setObjectAsync(full, { type: 'channel', common, native: { item: item.id } });
		}
		await this.adapter.setObjectNotExistsAsync(`${full}.enabled`, {
			type: 'state',
			common: {
				name: { en: `${title} enabled`, de: `${title} aktiviert` },
				type: 'boolean',
				role: 'switch.enable',
				read: true,
				write: true,
				def: true,
			},
			native: {},
		});
		if (item.kind === C.KIND_NOTIFICATION) {
			await this.adapter.setObjectNotExistsAsync(`${full}.send`, {
				type: 'state',
				common: {
					name: { en: `Show ${title} now`, de: `${title} jetzt anzeigen` },
					type: 'boolean',
					role: 'button',
					read: false,
					write: true,
				},
				native: {},
			});
			await this.adapter.setObjectNotExistsAsync(`${full}.dismiss`, {
				type: 'state',
				common: {
					name: { en: `Take ${title} off the clock`, de: `${title} von der Uhr nehmen` },
					type: 'boolean',
					role: 'button',
					read: false,
					write: true,
				},
				native: {},
			});
		}
	}

	/**
	 * Move items kept per clock (up to 0.0.x) to the shared items. The same item on two clocks
	 * becomes one that runs on both; items of the same name that differ keep apart, the second with
	 * the clock's id added to its name. Switches stay where they were (their value too).
	 *
	 * @param {ioBroker.Logger} log log
	 * @returns {Promise<number>} how many were moved
	 */
	async migrate(log) {
		const rows = (await this.channels('')).filter(row => {
			const parts = row.id.split('.');
			const stored = row.value && row.value.native && row.value.native.awtrixStudio;
			return (
				parts.length === 3 &&
				parts[0] !== ROOT &&
				Object.values(FOLDERS).includes(parts[1]) &&
				stored &&
				C.KINDS.includes(stored.kind) &&
				stored.data &&
				typeof stored.data === 'object'
			);
		});
		if (!rows.length) {
			return 0;
		}
		const items = new Map((await this.load()).map(item => [item.id, item]));
		for (const row of rows) {
			const [dev, folder, oldName] = row.id.split('.');
			const { kind } = row.value.native.awtrixStudio;
			const data = { ...row.value.native.awtrixStudio.data };
			if (kind === C.KIND_INDICATOR && !data[CONF.INDICATOR_NAME]) {
				data[CONF.INDICATOR_NAME] = String(data[CONF.INDICATOR]);
			}
			let id = itemId(kind, data);
			let target = items.get(id);
			if (target && JSON.stringify(target.data) !== JSON.stringify(data)) {
				// Another item of that name: this one gets a name of its own.
				const key =
					kind === C.KIND_INDICATOR
						? CONF.INDICATOR_NAME
						: kind === C.KIND_NOTIFICATION
							? CONF.NOTIFICATION_NAME
							: CONF.APP_NAME;
				let name = `${oldName}_${dev}`.slice(0, 32);
				for (let n = 2; items.has(`${kind}:${name}`) && n < 1000; n++) {
					name = `${oldName.slice(0, 26)}_${n}`;
				}
				data[key] = name;
				id = itemId(kind, data);
				target = undefined;
				log.warn(
					`${kind} "${oldName}" of clock ${dev} differs from the one of the same name on another clock: it is now "${name}"`,
				);
			}
			const clocks = target
				? normalizeClocks([...(Array.isArray(target.clocks) ? target.clocks : []), dev])
				: [dev];
			const { item } = await this.save(kind, data, /** @type {string[]} */ (clocks));
			items.set(id, item);
			const newFull = `${dev}.${itemPath(id)}`;
			if (newFull === row.id) {
				// Keep the switch; the settings now live in the shared item.
				await this.adapter.setObjectAsync(row.id, { ...row.value, native: { item: id } });
			} else {
				const enabled = await this.adapter.getStateAsync(`${row.id}.enabled`);
				await this.adapter.delObjectAsync(row.id, { recursive: true });
				await this.ensureClockObjects(newFull, item);
				if (enabled) {
					await this.adapter.setStateAsync(`${newFull}.enabled`, enabled.val, true);
				}
				if (kind === C.KIND_APP) {
					const order = await this.loadOrder(dev);
					if (order.includes(oldName)) {
						await this.saveOrder(
							dev,
							order.map(name => (name === oldName ? data[CONF.APP_NAME] : name)),
						);
					}
				}
			}
			log.debug(`Moved ${folder}.${oldName} of clock ${dev} to ${ROOT}.${itemPath(id)}`);
		}
		log.info(
			`Moved ${rows.length} apps, indicators and notifications of the clocks to the shared items (${ROOT}.*)`,
		);
		return rows.length;
	}

	/**
	 * The loop order stored for a clock.
	 *
	 * @param {string} dev clock id
	 * @returns {Promise<string[]>} order
	 */
	async loadOrder(dev) {
		const obj = await this.adapter.getObjectAsync(dev);
		const order = obj && obj.native ? obj.native.order : null;
		return Array.isArray(order) ? order : [];
	}

	/**
	 * @param {string} dev clock id
	 * @param {string[]} order order
	 */
	async saveOrder(dev, order) {
		// Not extendObject: it would merge the old list into the new one.
		const obj = await this.adapter.getObjectAsync(dev);
		if (obj) {
			obj.native = { ...obj.native, order };
			await this.adapter.setObjectAsync(dev, obj);
		}
	}
}

module.exports = { ItemStore, itemId, itemName, itemTitle, itemPath, normalizeClocks, runsOn, FOLDERS, ROOT };
