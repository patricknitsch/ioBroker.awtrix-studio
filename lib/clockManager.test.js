'use strict';

const { expect } = require('chai');
const mqtt = require('mqtt');
const { ClockManager } = require('./clockManager');
const { AwtrixNGDriver } = require('./driver');
const { IconStore } = require('./icons');
const { MqttTransport, topicMatches } = require('./mqttTransport');
const { SETTLE_MS } = require('./notifications');
const { fakeStates, log, timers, sleep } = require('../test/helpers');

const PORT = 18900 + Math.floor(Math.random() * 90);

describe('clockManager over the adapter’s own broker', function () {
	this.timeout(20000);
	/** @type {InstanceType<typeof MqttTransport>} */
	let transport;
	/** @type {InstanceType<typeof ClockManager>} */
	let manager;
	/** @type {any} */
	let clock;
	/** @type {[string, string][]} */
	const received = [];
	const states = fakeStates({ 'a.0.temp': { val: 21.4, common: { unit: '°C' } }, 'a.0.door': { val: false } });

	before(async () => {
		transport = new MqttTransport(
			{ mode: 'server', host: '', port: PORT, ip: '127.0.0.1', ssl: false, username: '', password: '' },
			log,
		);
		await transport.start();
		manager = new ClockManager({
			driver: new AwtrixNGDriver('awtrix_t'),
			transport,
			icons: new IconStore({
				dataDir: '/tmp/awtrix-studio-test',
				log,
				timers,
				fetch: async () => {
					throw new Error('offline');
				},
			}),
			cache: states.cache,
			timers,
			log,
		});
		manager.start();
		clock = mqtt.connect(`mqtt://127.0.0.1:${PORT}`, { clientId: 'clock' });
		clock.on('message', (/** @type {string} */ topic, /** @type {Buffer} */ payload) =>
			received.push([topic, payload.toString()]),
		);
		await new Promise(resolve => clock.on('connect', resolve));
		await new Promise(resolve => clock.subscribe('awtrix_t/cmd/#', resolve));
	});

	after(async () => {
		await manager.stop();
		clock.end(true);
		await transport.stop();
	});

	it('publishes an app, and again when its state changes', async () => {
		await manager.sync([
			{
				id: 'app:temp',
				kind: 'app',
				title: 'temp',
				data: { mode: 'simple', app_name: 'temp', entity_id: 'a.0.temp', decimals: 1, show_unit: true },
			},
		]);
		await manager.apps.get('app:temp')?.enable();
		await sleep(300);
		expect(received).to.deep.include(['awtrix_t/cmd/apps/pushed/temp', '{"text":"21.4°C","textColor":"#FFFFFF"}']);
		states.set('a.0.temp', 22.55);
		await sleep(1500);
		expect(received.map(r => r[1])).to.include('{"text":"22.6°C","textColor":"#FFFFFF"}');
	});

	it('learns the display, the app on screen and the refusals', async () => {
		clock.publish('awtrix_t/state/capabilities', JSON.stringify({ display: { width: 52, height: 16 } }));
		clock.publish('awtrix_t/state/apps/active', 'temp');
		clock.publish('awtrix_t/cmd/apps/pushed/temp/result', '{"ok":false,"error":{"field":"icon","message":"bad"}}');
		await sleep(300);
		expect(manager.display).to.include({ width: 52, height: 16, scale: 2 });
		expect(manager.apps.get('app:temp')?.onScreen).to.equal(true);
		expect(manager.apps.get('app:temp')?.clockError).to.equal('icon: bad');
	});

	it('renders an app for the size of its clock, again when the size changes', async () => {
		await manager.sync([
			...manager.items.values(),
			{
				id: 'app:size',
				kind: 'app',
				title: 'size',
				data: {
					mode: 'template',
					app_name: 'size',
					template: "return { text: display().width + 'x' + display().height };",
				},
			},
		]);
		await manager.apps.get('app:size')?.enable();
		await sleep(300);
		expect(received.map(r => r.join(' '))).to.include('awtrix_t/cmd/apps/pushed/size {"text":"52x16"}');
		clock.publish('awtrix_t/state/capabilities', JSON.stringify({ display: { width: 64, height: 8 } }));
		await sleep(1500);
		expect(received.map(r => r.join(' '))).to.include('awtrix_t/cmd/apps/pushed/size {"text":"64x8"}');
	});

	it('sends a notification when its state enters the value, and takes it off after', async () => {
		await manager.sync([
			...manager.items.values(),
			{
				id: 'notification:door',
				kind: 'notification',
				title: 'door',
				data: {
					mode: 'simple',
					notification_name: 'door',
					trigger_entity_id: 'a.0.door',
					trigger_state: 'true',
					dismiss_on_clear: true,
					entity_id: '',
					label: 'Door',
					color: [255, 0, 0],
					duration: 10,
				},
			},
		]);
		await manager.notifications.get('notification:door')?.enable();
		states.set('a.0.door', true);
		await sleep(SETTLE_MS + 300);
		const sent = received.find(r => r[0] === 'awtrix_t/cmd/notify');
		expect(sent).to.not.equal(undefined);
		expect(JSON.parse(/** @type {any} */ (sent)[1])).to.include({ name: 'door', text: 'Door', durationMs: 10000 });
		states.set('a.0.door', false);
		await sleep(300);
		expect(received.map(r => r[0])).to.include('awtrix_t/cmd/notify/dismiss/door');
	});

	it('refuses a message too large for the clock', async () => {
		const error = await manager.publishRaw('awtrix_t/cmd/notify', JSON.stringify({ text: 'x'.repeat(9000) }));
		expect(error).to.match(/too large/);
	});

	it('removes a deleted app from the clock', async () => {
		received.length = 0;
		await manager.sync([]);
		await sleep(200);
		expect(received).to.deep.include(['awtrix_t/cmd/apps/pushed/temp', '']);
	});
});

describe('topicMatches', () => {
	it('understands + and #', () => {
		expect(topicMatches('a/+/c', 'a/b/c')).to.equal(true);
		expect(topicMatches('a/#', 'a/b/c')).to.equal(true);
		expect(topicMatches('a/+', 'a/b/c')).to.equal(false);
	});
});
