'use strict';

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const { COMMAND, collectHealth } = require('./health');

describe('health', () => {
	it('is declared in io-package.json', () => {
		const io = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'io-package.json'), 'utf8'));
		expect(COMMAND).to.equal('getHealth');
		expect(io.common.supportedMessages.health).to.equal(true);
	});

	it('answers with no findings when all is well', () => {
		expect(collectHealth(undefined)).to.deep.equal([]);
		expect(collectHealth({ ignoredPrefixes: [], templateErrors: [], refusals: [] })).to.deep.equal([]);
	});

	it('reports the instance first, then items and clocks', () => {
		const findings = collectHealth({
			refusals: [{ clock: 'Kitchen', items: [{ name: 'weather', error: 'payload too large' }] }],
			templateErrors: [{ name: 'power', clocks: ['Kitchen', 'Office'], error: 'x is not defined' }],
			ignoredPrefixes: ['bad prefix'],
			noClock: true,
			mqttStartFailed: true,
		});
		expect(findings.map(f => [f.check, f.severity, f.lens, f.subject])).to.deep.equal([
			['mqttStartFailed', 'error', 'running', undefined],
			['noClock', 'warning', 'config', undefined],
			['clockIgnored', 'warning', 'config', 'bad prefix'],
			['templateError', 'warning', 'running', 'power'],
			['clockRefused', 'warning', 'devices', 'Kitchen'],
		]);
		expect(findings[3].message.en).to.include('Kitchen, Office').and.to.include('x is not defined');
		expect(findings[4].message.de).to.include('"weather" (payload too large)');
		expect(findings[4].link).to.equal('#tab-awtrix-studio');
	});

	it('keeps to the limits of admin', () => {
		const long = 'x'.repeat(600);
		const findings = collectHealth({
			mqttStartFailed: true,
			noClock: true,
			ignoredPrefixes: [long],
			templateErrors: [{ name: long, clocks: [long, long], error: long }],
			refusals: [
				{
					clock: long,
					items: [
						{ name: long, error: long },
						{ name: long, error: long },
					],
				},
			],
		});
		for (const f of findings) {
			expect(f.check).to.match(/^[A-Za-z0-9_-]{1,64}$/);
			expect(['error', 'warning', 'info']).to.include(f.severity);
			expect(['running', 'config', 'devices', 'security', 'recovery', 'tidy']).to.include(f.lens);
			expect((f.subject || '').length).to.be.at.most(200);
			for (const lang of ['en', 'de']) {
				expect(f.title[lang].length, f.check).to.be.at.most(120);
				expect(f.message[lang].length, f.check).to.be.at.most(500);
			}
		}
	});
});
