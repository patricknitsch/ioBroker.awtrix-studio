'use strict';

const { expect } = require('chai');
const { NotificationRule, configFromData, SETTLE_MS } = require('./notifications');
const { AwtrixNGDriver } = require('./driver');
const { fakeStates, log, timers, sleep } = require('../test/helpers');

/**
 * A rule whose template reads a state written after its trigger (as hass writes attributes after
 * the state of an entity).
 */
async function setup() {
	const { cache, set } = fakeStates({
		'hass.0.alarm.state': { val: 'off' },
		'hass.0.alarm.items': { val: '[]' },
	});
	const sent = [];
	const config = configFromData({
		notification_name: 'Alarm',
		mode: 'template',
		trigger_entity_id: 'hass.0.alarm.state',
		trigger_state: 'on',
		dismiss_on_clear: true,
		template:
			"const items = JSON.parse(str('hass.0.alarm.items') || '[]');\nreturn items.length ? [{ text: items.join(' + ') }] : [];",
	});
	const rule = new NotificationRule(
		{
			driver: new AwtrixNGDriver('clock'),
			cache,
			timers,
			log,
			publish: async (topic, payload) => {
				sent.push([topic, payload]);
				return null;
			},
		},
		config,
	);
	await rule.enable();
	return { rule, set, sent };
}

describe('notifications', () => {
	it('waits for the states written right after the trigger', async () => {
		const { rule, set, sent } = await setup();
		set('hass.0.alarm.state', 'on');
		await sleep(50);
		set('hass.0.alarm.items', '["Sturm","Frost"]');
		expect(sent).to.deep.equal([]);
		await sleep(SETTLE_MS + 100);
		expect(sent.length).to.equal(1);
		expect(JSON.parse(sent[0][1])).to.include({ text: 'Sturm + Frost', name: 'Alarm' });
		expect(rule.lastError).to.equal(null);
		await rule.shutdown();
	});

	it('drops a waiting notification when the state leaves the value or the rule stops', async () => {
		const { rule, set, sent } = await setup();
		set('hass.0.alarm.items', '["Sturm"]');
		set('hass.0.alarm.state', 'on');
		set('hass.0.alarm.state', 'off');
		await sleep(SETTLE_MS + 100);
		// Only the dismissal went out.
		expect(sent.map(([topic]) => topic)).to.deep.equal(['clock/cmd/notify/dismiss/Alarm']);
		set('hass.0.alarm.state', 'on');
		await rule.disable({ remove: false });
		await sleep(SETTLE_MS + 100);
		expect(sent.length).to.equal(1);
	});
});
