'use strict';

/*
 * The clocks in the device manager of admin: one card per clock, with what its display shows right now
 * (the web component admin/webcomponents/awtrix-studio-display).
 */

const { DeviceManagement } = require('@iobroker/dm-utils');

/** Width of the display on a card of the device manager (px). */
const CARD_DISPLAY_WIDTH = 270;

/**
 * @typedef {object} CardClock
 * @property {string} dev object id
 * @property {string} title name
 * @property {string} prefix MQTT prefix
 * @property {{display: {width: number, height: number}}} manager its manager
 */

/**
 * The card of a clock.
 *
 * @param {string} namespace the instance
 * @param {CardClock} clock clock
 * @returns {import('@iobroker/dm-utils').DeviceInfo<string>} the card
 */
function clockCard(namespace, clock) {
	const { width, height } = clock.manager.display;
	const schema = {
		type: 'panel',
		items: {
			_display: {
				type: 'custom',
				webComponent: 'webcomponents/awtrix-studio-display.json',
				settings: { instance: namespace, clock: clock.dev },
				// as high as the clock's display is for the width of the card
				height: Math.round((CARD_DISPLAY_WIDTH * height) / width),
				xs: 12,
			},
		},
	};
	return {
		id: clock.dev,
		identifier: clock.prefix,
		name: clock.title,
		model: `AWTRIX NG, ${width} × ${height}`,
		status: {
			connection: {
				stateId: `${namespace}.${clock.dev}.info.online`,
				mapping: { true: 'connected', false: 'disconnected' },
			},
		},
		customInfo: {
			id: clock.dev,
			// the types of dm-utils do not know `webComponent` yet
			schema: /** @type {import('@iobroker/dm-utils').JsonFormSchema} */ (/** @type {unknown} */ (schema)),
		},
	};
}

/**
 * @augments {DeviceManagement<import('@iobroker/adapter-core').AdapterInstance, string>}
 */
class ClockDeviceManagement extends DeviceManagement {
	/**
	 * @param {import('@iobroker/adapter-core').AdapterInstance} adapter adapter
	 * @param {() => Iterable<CardClock>} clocks the clocks set up
	 */
	constructor(adapter, clocks) {
		super(adapter);
		this.clocks = clocks;
	}

	/**
	 * @param {import('@iobroker/dm-utils').DeviceLoadContext<string>} context where the cards go
	 */
	loadDevices(context) {
		const clocks = [...this.clocks()];
		context.setTotalDevices(clocks.length);
		for (const clock of clocks) {
			context.addDevice(clockCard(this.adapter.namespace, clock));
		}
	}
}

module.exports = { ClockDeviceManagement, clockCard };
