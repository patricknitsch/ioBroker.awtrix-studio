'use strict';

/*
 * Where the apps, indicators and notifications of a clock are kept: one channel object each, the
 * settings in its `native`, with an `enabled` switch under it (and buttons for notifications).
 *
 *   awtrix-studio.0.<clock>.apps.<name>
 *   awtrix-studio.0.<clock>.indicators.<1|2|3>
 *   awtrix-studio.0.<clock>.notifications.<name>
 *
 * Objects, not the instance settings: saving an app must not restart the adapter, and the items are
 * part of every ioBroker backup.
 */

const C = require('./constants');
const { CONF } = C;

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

/**
 * The stable id of an item.
 *
 * @param {string} kind kind
 * @param {Record<string, any>} data data
 * @returns {string} id
 */
function itemId(kind, data) {
	if (kind === C.KIND_INDICATOR) {
		return `${C.KIND_INDICATOR}:${data[CONF.INDICATOR]}`;
	}
	if (kind === C.KIND_NOTIFICATION) {
		return `${C.KIND_NOTIFICATION}:${data[CONF.NOTIFICATION_NAME]}`;
	}
	return `${C.KIND_APP}:${data[CONF.APP_NAME]}`;
}

/**
 * @param {string} kind kind
 * @param {Record<string, any>} data data
 * @returns {string} shown name
 */
function itemTitle(kind, data) {
	if (kind === C.KIND_INDICATOR) {
		return `Indicator ${data[CONF.INDICATOR]}`;
	}
	if (kind === C.KIND_NOTIFICATION) {
		return String(data[CONF.NOTIFICATION_NAME]);
	}
	return String(data[CONF.APP_NAME]);
}

/**
 * The object path (below the clock) of an item id; null for an id that names nothing.
 *
 * @param {string} id item id
 * @returns {string|null} path
 */
function itemPath(id) {
	const match = /^(app|indicator|notification):([A-Za-z0-9_-]{1,32})$/.exec(String(id));
	if (!match) {
		return null;
	}
	const kind = match[1];
	if (kind === C.KIND_INDICATOR && !C.INDICATORS.includes(match[2])) {
		return null;
	}
	return `${FOLDERS[kind]}.${match[2]}`;
}

/**
 * The items of the clocks, in objects.
 */
class ItemStore {
	/**
	 * @param {ioBroker.Adapter} adapter adapter
	 */
	constructor(adapter) {
		this.adapter = adapter;
	}

	/**
	 * Create the folders of a clock.
	 *
	 * @param {string} dev clock id
	 */
	async ensureFolders(dev) {
		for (const [folder, name] of Object.entries(FOLDER_NAMES)) {
			await this.adapter.setObjectNotExistsAsync(`${dev}.${folder}`, {
				type: 'folder',
				common: { name },
				native: {},
			});
		}
	}

	/**
	 * The items of a clock.
	 *
	 * @param {string} dev clock id
	 * @returns {Promise<import('./clockManager').Item[]>} items
	 */
	async load(dev) {
		const prefix = `${this.adapter.namespace}.${dev}.`;
		const view = await this.adapter.getObjectViewAsync('system', 'channel', {
			startkey: prefix,
			endkey: `${prefix}香`,
		});
		const items = [];
		for (const row of view.rows) {
			const native = row.value && row.value.native;
			const stored = native && native.awtrixStudio;
			if (!stored || !C.KINDS.includes(stored.kind) || !stored.data || typeof stored.data !== 'object') {
				continue;
			}
			const id = itemId(stored.kind, stored.data);
			if (itemPath(id) === null) {
				continue;
			}
			items.push({ id, kind: stored.kind, title: itemTitle(stored.kind, stored.data), data: stored.data });
		}
		// Apps first, then indicators, then notifications; by name within each.
		items.sort((a, b) => C.KINDS.indexOf(a.kind) - C.KINDS.indexOf(b.kind) || a.title.localeCompare(b.title));
		return items;
	}

	/**
	 * Store an item (new or changed) and create its states.
	 *
	 * @param {string} dev clock id
	 * @param {string} kind kind
	 * @param {Record<string, any>} data clean data
	 * @returns {Promise<{item: import('./clockManager').Item, created: boolean}>} the item
	 */
	async save(dev, kind, data) {
		const id = itemId(kind, data);
		const path = itemPath(id);
		if (path === null) {
			throw new Error(`invalid item ${id}`);
		}
		const full = `${dev}.${path}`;
		const existing = await this.adapter.getObjectAsync(full);
		const title = itemTitle(kind, data);
		/** @type {ioBroker.SettableChannelObject} */
		const obj = {
			type: 'channel',
			common: { name: title, desc: `${kind}, ${data[CONF.MODE]} mode` },
			native: { awtrixStudio: { kind, data } },
		};
		// Written whole: settings removed in the tab must not survive in the object.
		await this.adapter.setObjectAsync(full, existing ? { ...existing, ...obj } : obj);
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
		if (kind === C.KIND_NOTIFICATION) {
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
		return { item: { id, kind, title, data }, created: !existing };
	}

	/**
	 * Delete an item and its states.
	 *
	 * @param {string} dev clock id
	 * @param {string} id item id
	 */
	async remove(dev, id) {
		const path = itemPath(id);
		if (path !== null) {
			await this.adapter.delObjectAsync(`${dev}.${path}`, { recursive: true });
		}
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

module.exports = { ItemStore, itemId, itemTitle, itemPath, FOLDERS };
