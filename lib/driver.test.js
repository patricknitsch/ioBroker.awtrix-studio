'use strict';

const { expect } = require('chai');
const { AwtrixNGDriver, lanIpv4 } = require('./driver');
const { cleanOrder, desiredLoop, validName } = require('./loop');

describe('driver (AWTRIX NG)', () => {
	const d = new AwtrixNGDriver('awtrix_x');

	it('builds the topics', () => {
		expect(d.appTopic('co2')).to.equal('awtrix_x/cmd/apps/pushed/co2');
		expect(d.indicatorTopic('2')).to.equal('awtrix_x/cmd/indicators/2');
		expect(d.dismissMessage('door')).to.deep.equal(['awtrix_x/cmd/notify/dismiss/door', '']);
	});

	it('accepts only home network addresses', () => {
		expect(lanIpv4('192.168.1.20')).to.equal('192.168.1.20');
		expect(lanIpv4('10.0.0.1')).to.equal('10.0.0.1');
		expect(lanIpv4('172.20.1.1')).to.equal('172.20.1.1');
		expect(lanIpv4('169.254.169.254')).to.equal(null);
		expect(lanIpv4('127.0.0.1')).to.equal(null);
		expect(lanIpv4('8.8.8.8')).to.equal(null);
		expect(lanIpv4('192.168.001.1')).to.equal(null);
	});

	it('reads the screen, the loop and the answers of the clock', () => {
		expect(d.parseScreen(JSON.stringify({ width: 2, height: 1, pixels: [0, 0xffffff] }))).to.deep.equal({
			width: 2,
			height: 1,
			pixels: [0, 0xffffff],
		});
		expect(d.parseScreen(JSON.stringify({ width: 2, height: 1, pixels: [0] }))).to.equal(null);
		const loop = d.parseLoop(
			JSON.stringify([
				{ name: 'b', slot: 2, inLoop: true },
				{ name: 'a', slot: 1, inLoop: true },
				{ name: 'off', enabled: false, inLoop: false },
			]),
		);
		expect(loop).to.deep.equal({ apps: ['a', 'b'], disabled: ['off'] });
		expect(
			d.parseResult('awtrix_x/cmd/apps/pushed/x/result', '{"ok":false,"error":{"field":"icon","message":"bad"}}'),
		).to.deep.equal(['awtrix_x/cmd/apps/pushed/x', 'icon: bad']);
		expect(d.parseError('{"source":"mqtt","request":"other/cmd/x","error":{}}')).to.deep.equal([null, 'refused']);
	});

	it('sends icons in the form the firmware version takes', () => {
		const old = new AwtrixNGDriver('x');
		old.version = [1, 1, 9];
		expect(old.inlineIcon('JPEG', 'GIF')).to.equal('JPEG');
		expect(d.inlineIcon('JPEG', 'GIF')).to.equal('data:image/gif;base64,GIF');
	});
});

describe('loop', () => {
	it('keeps names clean', () => {
		expect(cleanOrder(['a', 'a', '', 5, 'b'])).to.deep.equal(['a', 'b']);
		expect(validName('ok\u0001')).to.equal(false);
	});

	it('rearranges the loop and keeps unknown apps in place', () => {
		expect(desiredLoop(['Time', 'x', 'Date', 'y'], ['Date', 'Time'])).to.deep.equal(['Date', 'y', 'Time', 'x']);
		expect(desiredLoop(['Time'], ['co2', 'Time'], { keepAbsent: true })).to.deep.equal(['co2', 'Time']);
	});
});
