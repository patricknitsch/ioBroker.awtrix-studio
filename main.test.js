'use strict';

const { expect } = require('chai');

/**
 * Loads main.js with a minimal stand-in for @iobroker/adapter-core, so the clock states can be
 * tested without a js-controller.
 *
 * @returns {(options: object) => any} adapter factory
 */
function loadAdapter() {
	const corePath = require.resolve('@iobroker/adapter-core');
	const mainPath = require.resolve('./main');
	const saved = require.cache[corePath];
	class Adapter {
		constructor() {
			this.namespace = 'awtrix-studio.0';
			this.config = {};
			this.log = { debug() {}, info() {}, warn() {}, error() {} };
		}
		on() {}
	}
	require.cache[corePath] = /** @type {any} */ ({
		id: corePath,
		filename: corePath,
		loaded: true,
		exports: { Adapter },
	});
	delete require.cache[mainPath];
	try {
		return require('./main');
	} finally {
		delete require.cache[mainPath];
		if (saved) {
			require.cache[corePath] = saved;
		} else {
			delete require.cache[corePath];
		}
	}
}

describe('main – clock info states', () => {
	let adapter;
	let objects;
	let states;

	beforeEach(() => {
		adapter = loadAdapter()({});
		objects = {};
		states = {};
		adapter.setObjectNotExistsAsync = async (id, obj) => {
			objects[id] ??= obj;
		};
		adapter.setStateChangedAsync = async (id, val, ack) => {
			states[id] = { val, ack };
		};
		adapter.setTimeout = (fn, _ms) => fn();
	});

	it('creates info.unreachable with role indicator.maintenance.unreach', async () => {
		await adapter.createClockStates('clock1');
		expect(objects['clock1.info.online'].common.role).to.equal('indicator.reachable');
		expect(objects['clock1.info.unreachable'].common).to.include({
			type: 'boolean',
			role: 'indicator.maintenance.unreach',
			write: false,
			def: true,
		});
	});

	it('writes info.unreachable as the inverse of info.online', async () => {
		const clock = { dev: 'clock1', manager: { online: true, files: {}, driver: {} } };
		adapter.scheduleInfo(clock);
		await Promise.resolve();
		expect(states['clock1.info.online']).to.deep.equal({ val: true, ack: true });
		expect(states['clock1.info.unreachable']).to.deep.equal({ val: false, ack: true });

		clock.manager.online = false;
		adapter.infoTimers.clear();
		adapter.scheduleInfo(clock);
		await Promise.resolve();
		expect(states['clock1.info.online']).to.deep.equal({ val: false, ack: true });
		expect(states['clock1.info.unreachable']).to.deep.equal({ val: true, ack: true });
	});
});

describe('main – getHealth', () => {
	let adapter;
	let answers;

	beforeEach(() => {
		adapter = loadAdapter()({});
		answers = [];
		adapter.sendTo = (_to, _command, answer) => answers.push(answer);
	});

	/**
	 * @param {string} title clock title
	 * @param {object[]} apps live apps
	 * @param {object[]} [rules] notification rules
	 * @returns {object} a clock as main.js keeps it
	 */
	const clock = (title, apps, rules = []) => ({
		title,
		manager: { apps: new Map(apps.map((a, i) => [i, a])), notifications: new Map(rules.map((r, i) => [i, r])) },
	});

	it('reports a missing clock and what the clocks run', async () => {
		await adapter.onMessage({ command: 'getHealth', message: {}, from: 'admin', callback: { id: 1 } });
		expect(answers.pop().map(f => f.check)).to.deep.equal(['noClock']);

		const failing = { name: 'power', enabled: true, lastError: 'x is not defined', clockError: null };
		adapter.clocks.set(
			'kitchen',
			clock('Kitchen', [failing, { name: 'off', enabled: false, lastError: 'ignored', clockError: 'too large' }]),
		);
		adapter.clocks.set(
			'office',
			clock(
				'Office',
				[{ ...failing }],
				[{ name: 'door', enabled: true, error: null, clockError: 'payload too large' }],
			),
		);
		adapter.health.ignoredPrefixes.push('bad prefix');
		await adapter.onMessage({ command: 'getHealth', message: {}, from: 'admin', callback: { id: 1 } });
		const findings = answers.pop();
		expect(findings.map(f => [f.check, f.subject])).to.deep.equal([
			['clockIgnored', 'bad prefix'],
			['templateError', 'power'],
			['clockRefused', 'Office'],
		]);
		expect(findings[1].message.en).to.include('Kitchen, Office');
	});
});
