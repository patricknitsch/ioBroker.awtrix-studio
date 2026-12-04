'use strict';

const { expect } = require('chai');
const { ItemStore, itemId, itemTitle, normalizeClocks, runsOn } = require('./itemStore');
const { fakeAdapter, log } = require('../test/helpers');

const NS = 'awtrix-studio.0';
const app = (name, extra = {}) => ({ mode: 'simple', app_name: name, entity_id: 'a.0.x', ...extra });

/**
 * Put an item the way 0.0.x kept it: in the clock's own channel.
 *
 * @param {ReturnType<typeof fakeAdapter>} adapter adapter
 * @param {string} path path below the instance
 * @param {string} kind kind
 * @param {Record<string, any>} data data
 * @param {boolean} [enabled] its switch
 */
async function oldItem(adapter, path, kind, data, enabled = true) {
	await adapter.setObjectAsync(path, {
		type: 'channel',
		common: { name: 'x' },
		native: { awtrixStudio: { kind, data } },
	});
	await adapter.setObjectAsync(`${path}.enabled`, { type: 'state', common: {}, native: {} });
	await adapter.setStateAsync(`${path}.enabled`, enabled, true);
}

describe('itemStore', () => {
	it('names indicators by their name, older ones by their position', () => {
		expect(itemId('indicator', { indicator: '2' })).to.equal('indicator:2');
		expect(itemId('indicator', { indicator: '2', indicator_name: 'door' })).to.equal('indicator:door');
		expect(itemTitle('indicator', { indicator: '2' })).to.equal('Indicator 2');
		expect(itemTitle('indicator', { indicator: '2', indicator_name: 'door' })).to.equal('door (2)');
	});

	it('cleans the list of clocks', () => {
		expect(normalizeClocks('*')).to.equal('*');
		expect(normalizeClocks(['b', 'a', 'b'])).to.deep.equal(['a', 'b']);
		expect(normalizeClocks(['a.b'])).to.equal(null);
		expect(normalizeClocks('a')).to.equal(null);
		expect(runsOn({ clocks: '*' }, 'x')).to.equal(true);
		expect(runsOn({ clocks: ['a'] }, 'x')).to.equal(false);
	});

	it('keeps an item once, and gives each clock it runs on a switch', async () => {
		const adapter = fakeAdapter();
		const store = new ItemStore(/** @type {any} */ (adapter));
		await store.ensureFolders();
		await store.save('app', app('pv'), ['wz']);
		await store.save('notification', { notification_name: 'door', mode: 'simple' }, '*');
		const items = await store.load();
		expect(items.map(i => [i.id, i.clocks])).to.deep.equal([
			['app:pv', ['wz']],
			['notification:door', '*'],
		]);
		expect(adapter.objects.get(`${NS}.items.apps.pv`).native.awtrixStudio.clocks).to.deep.equal(['wz']);

		await store.syncClock('wz', items);
		await store.syncClock(
			'kueche',
			items.filter(i => runsOn(i, 'kueche')),
		);
		expect(adapter.objects.has(`${NS}.wz.apps.pv.enabled`)).to.equal(true);
		expect(adapter.objects.has(`${NS}.wz.notifications.door.send`)).to.equal(true);
		expect(adapter.objects.has(`${NS}.kueche.apps.pv`)).to.equal(false);
		expect(adapter.objects.has(`${NS}.kueche.notifications.door.dismiss`)).to.equal(true);

		// No longer on wz: its switch goes.
		await store.save('app', app('pv'), ['kueche']);
		const after = await store.load();
		await store.syncClock(
			'wz',
			after.filter(i => runsOn(i, 'wz')),
		);
		expect(adapter.objects.has(`${NS}.wz.apps.pv`)).to.equal(false);
		expect(adapter.objects.has(`${NS}.wz.apps.pv.enabled`)).to.equal(false);

		await store.remove('app:pv');
		expect((await store.load()).map(i => i.id)).to.deep.equal(['notification:door']);
	});

	it('moves the items of the clocks to the shared items once', async () => {
		const adapter = fakeAdapter();
		const store = new ItemStore(/** @type {any} */ (adapter));
		await store.ensureFolders();
		// The same app on both clocks, an app of the same name that differs, and an indicator each.
		await oldItem(adapter, 'wz.apps.co2', 'app', app('co2'));
		await oldItem(adapter, 'kueche.apps.co2', 'app', app('co2'));
		await oldItem(adapter, 'wz.apps.pv', 'app', app('pv', { color: [1, 2, 3] }), false);
		await oldItem(adapter, 'kueche.apps.pv', 'app', app('pv', { color: [9, 9, 9] }));
		await oldItem(adapter, 'wz.indicators.1', 'indicator', { mode: 'simple', indicator: '1', entity_id: 'a.0.d' });
		await oldItem(adapter, 'kueche.indicators.1', 'indicator', {
			mode: 'simple',
			indicator: '1',
			entity_id: 'a.0.e',
		});
		await adapter.setObjectAsync('wz', { type: 'device', common: {}, native: { order: ['pv', 'co2'] } });

		expect(await store.migrate(log)).to.equal(6);
		const items = await store.load();
		const byId = Object.fromEntries(items.map(i => [i.id, i]));
		expect(Object.keys(byId).sort()).to.deep.equal([
			'app:co2',
			'app:pv',
			'app:pv_wz',
			'indicator:1',
			'indicator:1_wz',
		]);
		expect(byId['app:co2'].clocks).to.deep.equal(['kueche', 'wz']);
		expect(byId['app:pv'].data.color).to.deep.equal([9, 9, 9]);
		expect(byId['app:pv_wz'].data.color).to.deep.equal([1, 2, 3]);
		expect(byId['indicator:1'].data).to.include({ indicator: '1', indicator_name: '1', entity_id: 'a.0.e' });
		expect(byId['indicator:1_wz'].data).to.include({ indicator: '1', entity_id: 'a.0.d' });

		// The switches stay, with their values, and hold no settings any more.
		expect(adapter.objects.get(`${NS}.wz.apps.co2`).native).to.deep.equal({ item: 'app:co2' });
		expect(adapter.objects.has(`${NS}.wz.apps.pv`)).to.equal(false);
		expect((await adapter.getStateAsync('wz.apps.pv_wz.enabled')).val).to.equal(false);
		expect((await adapter.getObjectAsync('wz')).native.order).to.deep.equal(['pv_wz', 'co2']);

		// Nothing left to move.
		expect(await store.migrate(log)).to.equal(0);
	});
});
