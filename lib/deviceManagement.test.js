'use strict';

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const { ClockDeviceManagement } = require('./deviceManagement');

const admin = path.join(__dirname, '..', 'admin');
const clock = (dev, width, height) => ({
	dev,
	title: `Clock ${dev}`,
	prefix: dev,
	manager: { display: { width, height } },
});

/** @returns {any[]} the cards the device manager gets for these clocks */
function cards(clocks) {
	const adapter = /** @type {any} */ ({ namespace: 'awtrix-studio.0', on() {} });
	const devices = [];
	new ClockDeviceManagement(adapter, () => clocks).loadDevices({
		addDevice: device => devices.push(device),
		setTotalDevices() {},
	});
	return devices;
}

describe('deviceManagement', () => {
	it('shows the display of every clock with the web component', () => {
		const [a, b] = cards([clock('wz', 32, 8), clock('kueche', 52, 16)]);
		expect(a.id).to.equal('wz');
		expect(a.status.connection.stateId).to.equal('awtrix-studio.0.wz.info.online');
		const item = b.customInfo.schema.items._display;
		expect(item.settings).to.deep.equal({ instance: 'awtrix-studio.0', clock: 'kueche' });
		expect(fs.existsSync(path.join(admin, item.webComponent))).to.equal(true);
	});

	it('makes the display as high as its size asks for', () => {
		const height = (w, h) => cards([clock('c', w, h)])[0].customInfo.schema.items._display.height;
		expect(height(32, 16)).to.be.closeTo(2 * height(32, 8), 1);
		expect(height(52, 16)).to.be.greaterThan(height(32, 8));
	});
});

describe('web component', () => {
	it('has a valid manifest, listed in io-package.json', async () => {
		const { checkManifest } = await import('@iobroker/web-components');
		const read = file => fs.readFileSync(path.join(admin, file), 'utf8');
		const entries = JSON.parse(read('../io-package.json')).common.webComponents;
		const manifest = JSON.parse(read(entries[0]));
		expect(checkManifest(manifest)).to.equal(null);
		for (const file of [manifest.module, manifest.icon]) {
			expect(fs.existsSync(path.join(admin, 'webcomponents', file))).to.equal(true);
		}
	});
});
