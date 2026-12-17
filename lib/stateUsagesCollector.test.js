'use strict';

const { expect } = require('chai');
const { fork } = require('node:child_process');
const path = require('node:path');
const { collect } = require('./stateUsagesCollector');
const { ItemStore } = require('./itemStore');
const { fakeAdapter } = require('../test/helpers');

const NS = 'awtrix-studio.1';

/**
 * The methods js-controller offers the collector, on the objects of a fake adapter.
 *
 * @param {ReturnType<typeof fakeAdapter>} adapter adapter with the items
 * @param {object} request the request
 * @returns {(method: string, ...args: any[]) => Promise<any>} call
 */
function fakeController(adapter, request) {
	return async (method, ...args) => {
		if (method === 'getRequest') {
			return request;
		}
		if (method === 'getObjectView') {
			return adapter.getObjectViewAsync(args[0], args[1], args[2]);
		}
		throw new Error(`unknown method ${method}`);
	};
}

describe('stateUsagesCollector', () => {
	it('reads the items of the instance like the running instance', async () => {
		const adapter = fakeAdapter(NS);
		const store = new ItemStore(/** @type {any} */ (adapter));
		await store.ensureFolders();
		await store.save('app', { mode: 'simple', app_name: 'pv', entity_id: 'modbus.0.pv' }, '*');
		const answer = await collect(fakeController(adapter, { instance: NS, lang: 'de' }));
		expect(answer).to.deep.equal({
			version: 1,
			usages: [
				{
					id: 'modbus.0.pv',
					where: ['App: pv', 'Wert'],
					access: ['read', 'trigger'],
					objectId: `${NS}.items.apps.pv`,
				},
			],
		});
	});

	it('answers without usages when the instance has no items', async () => {
		const answer = await collect(fakeController(fakeAdapter(NS), { instance: NS }));
		expect(answer).to.deep.equal({ version: 1, usages: [] });
	});

	it('answers with an error when js-controller refuses a call', async function () {
		this.timeout(10000);
		const child = fork(path.join(__dirname, 'stateUsagesCollector.js'), [], { stdio: 'ignore' });
		try {
			const result = await new Promise(resolve => {
				child.on('message', msg => {
					const m = /** @type {any} */ (msg);
					if (m.type === 'call') {
						child.send({ type: 'reply', id: m.id, error: 'no access' });
					} else if (m.type === 'result') {
						resolve(m.result);
					}
				});
			});
			expect(result).to.deep.equal({ version: 1, usages: [], error: 'no access' });
		} finally {
			child.kill();
		}
	});
});
