'use strict';

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const { collectStateUsages, toRequest } = require('./stateUsages');

const NS = 'awtrix-studio.0';

const items = [
	{
		id: 'app:power',
		kind: 'app',
		title: 'power',
		clocks: '*',
		data: {
			mode: 'simple',
			entity_id: 'shelly.0.power',
			icon_entity_id: 'shelly.0.on',
			progress_entity: '',
			segments: [{ entity_id: 'shelly.0.energy' }],
		},
	},
	{ id: 'app:tpl', kind: 'app', title: 'tpl', clocks: '*', data: { mode: 'template', template: "val('x.0.a')" } },
	{
		id: 'notification:door',
		kind: 'notification',
		title: 'door',
		clocks: '*',
		data: { mode: 'simple', trigger_entity_id: 'zigbee.0.door', entity_id: '' },
	},
];

describe('stateUsages', () => {
	it('is declared in io-package.json', () => {
		const io = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'io-package.json'), 'utf8'));
		expect(io.common.supportedMessages.stateUsages).to.equal(true);
	});

	it('lists the states picked in simple items with the item object', () => {
		const { usages } = collectStateUsages({ namespace: NS, items }, {});
		expect(usages).to.deep.equal([
			{
				id: 'shelly.0.power',
				where: ['App: power', 'Value'],
				access: ['read', 'trigger'],
				objectId: `${NS}.items.apps.power`,
			},
			{
				id: 'shelly.0.on',
				where: ['App: power', 'Icon'],
				access: ['read', 'trigger'],
				objectId: `${NS}.items.apps.power`,
			},
			{
				id: 'shelly.0.energy',
				where: ['App: power', 'Segment 2: Value'],
				access: ['read', 'trigger'],
				objectId: `${NS}.items.apps.power`,
			},
			{
				id: 'zigbee.0.door',
				where: ['Notification: door', 'Trigger'],
				access: ['read', 'trigger'],
				objectId: `${NS}.items.notifications.door`,
			},
		]);
	});

	it('adds the states a template read at runtime, without repeating picked ones', () => {
		const templateIds = new Map([
			['app:tpl', new Set(['x.0.a', 'x.0.b'])],
			['app:power', new Set(['shelly.0.power'])],
		]);
		const { usages } = collectStateUsages({ namespace: NS, items, templateIds }, { lang: 'de' });
		const runtime = usages.filter(u => u.runtime);
		expect(runtime.map(u => u.id)).to.deep.equal(['x.0.a', 'x.0.b']);
		expect(runtime[0].where).to.deep.equal(['App: tpl', 'Vorlage']);
		expect(usages.filter(u => u.id === 'shelly.0.power')).to.have.length(1);
	});

	it('answers only the requested ids', () => {
		const { usages } = collectStateUsages({ namespace: NS, items }, { ids: ['zigbee.0.door'] });
		expect(usages.map(u => u.id)).to.deep.equal(['zigbee.0.door']);
	});

	it('treats an invalid message as a request for everything', () => {
		expect(toRequest(undefined)).to.deep.equal({ lang: 'en' });
		expect(toRequest({ ids: ['a', 2, ''], lang: 'de' })).to.deep.equal({ ids: ['a'], lang: 'de' });
	});

	it('answers with version 1', () => {
		expect(collectStateUsages({ namespace: NS, items: [] }, {})).to.deep.equal({ version: 1, usages: [] });
	});
});
