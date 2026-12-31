'use strict';

const { expect } = require('chai');
const { StudioApi } = require('./studioApi');
const { ItemStore, runsOn } = require('./itemStore');
const { ImageStore } = require('./imageStore');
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
	const images = new ImageStore({ adapter: /** @type {any} */ (adapter), log });
	await images.load();
	const host = /** @type {any} */ ({
		images,
		imagesChanged: async () => {
			host.rendered = (host.rendered || 0) + 1;
		},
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

describe('studioApi: display', () => {
	const pixels = new Array(52 * 16).fill(255);
	const manager = (screen, screenFresh) => ({
		online: true,
		display: { width: 52, height: 16 },
		screenFresh,
		watchScreen: () => ({ screen, at: 1 }),
	});

	it('answers the size of the display, and the pixels only while they are current', async () => {
		const { api, clocks } = await setup();
		const screen = { width: 52, height: 16, pixels };
		clocks.get('kueche').manager = manager(screen, true);
		expect((await api.handle('display', { clock: 'kueche' })).result).to.deep.equal({
			name: 'Küche',
			online: true,
			width: 52,
			height: 16,
			pixels,
		});
		clocks.get('kueche').manager = manager(screen, false);
		expect((await api.handle('display', { clock: 'kueche' })).result).to.include({ width: 52, height: 16, pixels: null });
	});

	it('takes the first clock when none is given, and refuses an unknown one', async () => {
		const { api, clocks } = await setup();
		clocks.get('wz').manager = manager(null, false);
		expect((await api.handle('display', { clock: '' })).result.name).to.equal('Wohnzimmer');
		expect((await api.handle('display', { clock: 'bad' })).error.code).to.equal('not_found');
	});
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

describe('studioApi: image library', () => {
	const gif = 'R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=';
	it('stores, lists and deletes images, and renders the apps again', async () => {
		const { api, host } = await setup();
		const saved = await api.handle('images/save', { name: 'dot', data: `data:image/gif;base64,${gif}` });
		expect(saved.result).to.include({ name: 'dot', type: 'gif', width: 1, height: 1 });
		expect(host.rendered).to.equal(1);
		expect((await api.handle('images/list', {})).result.map(i => i.name)).to.deep.equal(['dot']);
		expect((await api.handle('images/get', { name: 'dot' })).result.uri).to.equal(`data:image/gif;base64,${gif}`);
		const bad = await api.handle('images/save', { name: 'a/b', data: gif });
		expect(bad.result.errors).to.deep.equal({ name: 'invalid_image_name' });
		expect((await api.handle('images/delete', { name: 'dot' })).result).to.equal(null);
		expect(host.rendered).to.equal(2);
		expect((await api.handle('images/get', { name: 'dot' })).error.code).to.equal('not_found');
	});

	it('takes an icon of the LaMetric gallery, animated as it is', async () => {
		const { api, host } = await setup();
		host.icons = { get: async id => (id === 2355 ? { jpeg: 'x', gif: gif, animated: true } : null) };
		const saved = await api.handle('images/save', { lametric: 'lametric:2355' });
		expect(saved.result).to.include({ name: 'lametric_2355', type: 'gif' });
		expect(host.images.uri('lametric_2355')).to.equal(`data:image/gif;base64,${gif}`);
		const missing = await api.handle('images/save', { lametric: 99 });
		expect(missing.result.errors).to.deep.equal({ image: 'lametric_unavailable' });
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
