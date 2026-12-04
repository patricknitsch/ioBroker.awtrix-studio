const path = require('path');
const { tests } = require('@iobroker/testing');
const { expect } = require('chai');

const PORT = 18950;

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
	defineAdditionalTests({ suite }) {
		suite('With its own broker and a clock', getHarness => {
			let harness;
			before(async function () {
				this.timeout(30000);
				harness = getHarness();
				await harness.changeAdapterConfig('awtrix-studio', {
					native: {
						mqttMode: 'server',
						ip: '127.0.0.1',
						port: PORT,
						clocks: [{ enabled: true, name: 'Test', prefix: 'awtrix_it' }],
					},
				});
				await harness.startAdapterAndWait();
				await new Promise(resolve => setTimeout(resolve, 3000));
			});
			after(async function () {
				this.timeout(10000);
				await harness.stopAdapter();
			});

			it('creates the clock and connects', async () => {
				const device = await harness.objects.getObjectAsync('awtrix-studio.0.awtrix_it');
				expect(device?.type).to.equal('device');
				const connection = await harness.states.getStateAsync('awtrix-studio.0.info.connection');
				expect(connection?.val).to.equal(true);
			}).timeout(20000);

			it('saves an app sent by the studio tab and publishes it to the clock', async () => {
				const mqtt = require('mqtt');
				const clock = mqtt.connect(`mqtt://127.0.0.1:${PORT}`, { clientId: 'clock' });
				const received = [];
				clock.on('message', (topic, payload) => received.push([topic, payload.toString()]));
				await new Promise(resolve => clock.on('connect', resolve));
				await new Promise(resolve => clock.subscribe('awtrix_it/cmd/#', resolve));

				const answer = await new Promise(resolve =>
					harness.sendTo(
						'awtrix-studio.0',
						'save',
						{
							entry_id: 'awtrix_it',
							kind: 'app',
							data: { mode: 'template', app_name: 'hello', template: "return { text: 'Hi' };" },
						},
						resolve,
					),
				);
				expect(answer.result).to.deep.equal({ subentry_id: 'app:hello' });
				await new Promise(resolve => setTimeout(resolve, 1500));
				expect(received).to.deep.include(['awtrix_it/cmd/apps/pushed/hello', '{"text":"Hi"}']);
				const enabled = await harness.states.getStateAsync('awtrix-studio.0.awtrix_it.apps.hello.enabled');
				expect(enabled?.val).to.equal(true);
				// Kept once for all clocks; the clock has its switch.
				const obj = await harness.objects.getObjectAsync('awtrix-studio.0.items.apps.hello');
				expect(obj?.native?.awtrixStudio?.kind).to.equal('app');
				expect(obj?.native?.awtrixStudio?.clocks).to.equal('*');
				const own = await harness.objects.getObjectAsync('awtrix-studio.0.awtrix_it.apps.hello');
				expect(own?.native).to.deep.equal({ item: 'app:hello' });
				clock.end(true);
			}).timeout(20000);

			it('answers help for AI agents and lists the clocks seen on MQTT', async () => {
				const help = await new Promise(resolve => harness.sendTo('awtrix-studio.0', 'help', {}, resolve));
				expect(help.help).to.include('notify');
				expect(help.commands.map(c => c.command)).to.include('discover');
				const mqtt = require('mqtt');
				const clock = mqtt.connect(`mqtt://127.0.0.1:${PORT}`, { clientId: 'newclock' });
				await new Promise(resolve => clock.on('connect', resolve));
				clock.publish(
					'awtrix_new/state/device',
					JSON.stringify({ version: '1.2.3', uptimeSeconds: 5, ipAddress: '192.168.1.77' }),
				);
				await new Promise(resolve => setTimeout(resolve, 500));
				const found = await new Promise(resolve => harness.sendTo('awtrix-studio.0', 'discover', {}, resolve));
				expect(found.result).to.deep.include({
					prefix: 'awtrix_new',
					ip: '192.168.1.77',
					version: '1.2.3',
					configured: false,
				});
				expect(found.text).to.include('awtrix_new');
				clock.end(true);
			}).timeout(20000);
		});
	},
});
