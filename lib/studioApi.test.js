'use strict';

const { expect } = require('chai');
const { StudioApi } = require('./studioApi');
const { ItemStore, runsOn } = require('./itemStore');
const { fakeAdapter, fakeStates, log, timers } = require('../test/helpers');

/** Two clocks sharing an item store in memory; applyItems hands each clock what it runs. */
async function setup() {
	const adapter = fakeAdapter();
	const store = new ItemStore(/** @type {any} */ (adapter));
	await store.ensureFolders();
	const { cache, backend } = fakeStates({ 'a.0.door': { val: true } });
	const clock = (dev, title) => ({
		dev,
		title,
		prefix: dev,
		items: [],
		order: [],
		version: 1,
		waiters: new Set(),
		coalesce: null,
	});
	const clocks = new Map([
		['wz', clock('wz', 'Wohnzimmer')],
		['kueche', clock('kueche', 'Küche')],
	]);
	let items = [];
	const host = /** @type {any} */ ({
		clocks,
		store,
		cache,
		backend,
		log,
		timers,
		items: () => items,
		async applyItems() {
			items = await store.load();
			for (const c of clocks.values()) {
				c.items = items.filter(i => runsOn(i, c.dev));
			}
		},
		setEnabled: async () => true,
		listStates: async () => [],
	});
	return { api: new StudioApi(host), host, clocks };
}

const indicator = (name, position) => ({
	mode: 'simple',
	indicator_name: name,
	indicator: position,
	entity_id: 'a.0.door',
});

describe('studioApi: items shared by the clocks', () => {
	it('runs a new item on every clock unless clocks are given', async () => {
		const { api, clocks } = await setup();
		const answer = await api.handle('save', { entry_id: 'wz', kind: 'indicator', data: indicator('door', '1') });
		expect(answer.result).to.deep.equal({ subentry_id: 'indicator:door' });
		expect(clocks.get('kueche').items.map(i => i.id)).to.deep.equal(['indicator:door']);

		const only = await api.handle('save', {
			entry_id: 'wz',
			kind: 'indicator',
			data: indicator('rain', '2'),
			clocks: ['wz'],
		});
		expect(only.result.subentry_id).to.equal('indicator:rain');
		expect(clocks.get('kueche').items.map(i => i.id)).to.deep.equal(['indicator:door']);
		const bad = await api.handle('save', {
			entry_id: 'wz',
			kind: 'indicator',
			data: indicator('x', '3'),
			clocks: 'wz',
		});
		expect(bad.error.code).to.equal('invalid_format');
	});

	it('refuses two indicators at one position of a clock, and a name taken on another clock', async () => {
		const { api } = await setup();
		await api.handle('save', { entry_id: 'wz', kind: 'indicator', data: indicator('door', '1'), clocks: ['wz'] });
		const clash = await api.handle('save', { entry_id: 'kueche', kind: 'indicator', data: indicator('rain', '1') });
		expect(clash.result.errors).to.deep.equal({ indicator: 'indicator_in_use' });
		expect(clash.result.detail).to.equal('door (1) – Wohnzimmer');
		// Only on the kitchen clock: position 1 is free there.
		const ok = await api.handle('save', {
			entry_id: 'kueche',
			kind: 'indicator',
			data: indicator('rain', '1'),
			clocks: ['kueche'],
		});
		expect(ok.result.subentry_id).to.equal('indicator:rain');
		const taken = await api.handle('save', { entry_id: 'kueche', kind: 'indicator', data: indicator('door', '2') });
		expect(taken.result.errors).to.deep.equal({ indicator_name: 'app_name_exists' });
	});

	it('adds an item to a clock and takes it off again', async () => {
		const { api, host, clocks } = await setup();
		await api.handle('save', { entry_id: 'wz', kind: 'indicator', data: indicator('door', '1') });
		// Off the kitchen clock: "all clocks" becomes the others.
		await api.handle('assign', { entry_id: 'kueche', subentry_id: 'indicator:door', assigned: false });
		expect(host.items()[0].clocks).to.deep.equal(['wz']);
		expect(clocks.get('kueche').items).to.deep.equal([]);
		const snapshot = api.snapshotOf(/** @type {any} */ ({ ...clocks.get('kueche'), manager: fakeManager() }));
		expect(snapshot.library.map(i => i.subentry_id)).to.deep.equal(['indicator:door']);

		await api.handle('assign', { entry_id: 'kueche', subentry_id: 'indicator:door', assigned: true });
		expect(host.items()[0].clocks).to.deep.equal(['kueche', 'wz']);

		await api.handle('delete', { entry_id: 'kueche', subentry_id: 'indicator:door' });
		expect(host.items()).to.deep.equal([]);
		expect(clocks.get('wz').items).to.deep.equal([]);
	});
});

/** What snapshotOf reads of a clock manager. */
function fakeManager() {
	return {
		apps: new Map(),
		notifications: new Map(),
		display: { width: 32, height: 8, scale: 1, known: true },
		driver: { firmware: 'ng', version: null },
		transport: { connected: true },
		files: { address: null },
		loop: [],
		capabilities: {},
	};
}
