'use strict';

const { expect } = require('chai');
const { exportDocument, parseDocument, planImport, InvalidDocumentError } = require('./transfer');
const { Invalid, normalize, normalizeNotification } = require('./validation');
const { fakeStates } = require('../test/helpers');

const { cache } = fakeStates({ 'a.0.temp': { val: 1 } });
const ctx = { cache, taken: () => false, existing: null };

describe('validation', () => {
	it('cleans a simple app and drops unknown keys', () => {
		const data = normalize(
			'app',
			{ mode: 'simple', app_name: 'co2', entity_id: 'a.0.temp', evil: 1, color: '#FF0000' },
			ctx,
		);
		expect(data).to.include({ mode: 'simple', app_name: 'co2', entity_id: 'a.0.temp' });
		expect(data.color).to.deep.equal([255, 0, 0]);
		expect(data).to.not.have.property('evil');
	});

	it('refuses bad names, ids and templates', () => {
		expect(() => normalize('app', { mode: 'simple', app_name: 'a b', entity_id: 'a.0.temp' }, ctx)).to.throw(
			Invalid,
		);
		expect(() => normalize('app', { mode: 'simple', app_name: 'ok', entity_id: 'x' }, ctx)).to.throw(Invalid);
		expect(() => normalize('app', { mode: 'template', app_name: 'ok', template: 'return {' }, ctx)).to.throw(
			Invalid,
		);
		expect(() =>
			normalize('app', { mode: 'simple', app_name: 'ok', entity_id: 'a.0.temp' }, { ...ctx, taken: () => true }),
		).to.throw(Invalid);
	});

	it('cleans a notification', () => {
		const data = normalizeNotification(
			{ notification_name: 'door', trigger_entity_id: 'a.0.temp', label: 'Door', duration: 99999 },
			ctx,
		);
		expect(data).to.include({ notification_name: 'door', trigger_state: 'true', duration: 3600 });
	});
});

describe('transfer', () => {
	it('exports and plans an import with free names and missing states', async () => {
		const items = [
			{
				id: 'app:co2',
				kind: 'app',
				title: 'co2',
				data: { mode: 'simple', app_name: 'co2', entity_id: 'a.0.temp' },
			},
		];
		const document = exportDocument(items, null);
		document.items.push({ type: 'app', mode: 'simple', app_name: 'other', entity_id: 'sensor.ha_entity' });
		const backend = {
			getState: async () => null,
			getObject: async (/** @type {string} */ id) =>
				id === 'a.0.temp' ? /** @type {any} */ ({ common: {} }) : null,
			subscribe: () => undefined,
			unsubscribe: () => undefined,
		};
		const plans = await planImport({ items, cache, backend }, parseDocument(document), null);
		expect(plans[0]).to.include({ action: 'add', target: 'co2_2' });
		expect(plans[1].missing_entities).to.deep.equal(['sensor.ha_entity']);
	});

	it('names an imported indicator, apart from those of the other clocks', async () => {
		const backend = { getState: async () => null, getObject: async () => ({}) };
		// Indicator "1" runs on another clock; this clock has none.
		const other = {
			id: 'indicator:1',
			kind: 'indicator',
			title: 'Indicator 1',
			data: { mode: 'simple', indicator: '1', indicator_name: '1' },
			clocks: ['other'],
		};
		const document = {
			awtrix_studio: 1,
			items: [{ type: 'indicator', mode: 'simple', indicator: '1', entity_id: 'a.0.temp' }],
		};
		const plans = await planImport({ items: [], allItems: [other], cache, backend }, parseDocument(document), null);
		expect(plans[0]).to.include({ action: 'add', target: '1' });
		expect(plans[0].data).to.include({ indicator: '1', indicator_name: '1_2' });
	});

	it('refuses what is not an export', () => {
		expect(() => parseDocument({ items: [] })).to.throw(InvalidDocumentError);
	});
});
