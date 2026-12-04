'use strict';

const { expect } = require('chai');
const { Template, matchesState, formatTime } = require('./templateEngine');
const { fakeStates } = require('../test/helpers');

describe('templateEngine', () => {
	it('renders states, units and helpers, and records what it read', async () => {
		const { cache } = fakeStates({ 'a.0.temp': { val: 21.456, common: { unit: '°C' } } });
		const result = await new Template(
			"const t = num('a.0.temp'); return { text: fixed(t, 1) + unit('a.0.temp'), color: gradient(t, [[0, '#0000FF'], [30, [255, 0, 0]]]) };",
			cache,
		).render();
		expect(result.error).to.equal(null);
		expect(result.result).to.deep.equal({ text: '21.5°C', color: [182, 0, 73] });
		expect([...result.ids]).to.deep.equal(['a.0.temp']);
		expect(result.usesTime).to.equal(false);
	});

	it('tells the template the screen it renders for', async () => {
		const { cache } = fakeStates({});
		const sized = await new Template('return display();', cache, {
			display: () => ({ width: 64, height: 8 }),
		}).render();
		expect(sized.result).to.deep.equal({ width: 64, height: 8 });
		// Without a clock (as in imports): a TC001.
		const bare = await new Template('return display();', cache).render();
		expect(bare.result).to.deep.equal({ width: 32, height: 8 });
	});

	it('flags a template that reads the clock', async () => {
		const { cache } = fakeStates({});
		const result = await new Template("return { text: time('HH:mm') };", cache).render();
		expect(result.usesTime).to.equal(true);
		expect(result.result.text).to.match(/^\d\d:\d\d$/);
	});

	it('stops endless loops and refuses code generation', async () => {
		const { cache } = fakeStates({});
		expect((await new Template('while (true) {}', cache).render()).error).to.match(/timed out/);
		expect((await new Template('return { get x() { while (true) {} } };', cache).render()).error).to.match(
			/timed out/,
		);
		expect(
			(await new Template("return val.constructor.constructor('return process')();", cache).render()).error,
		).to.match(/Code generation/);
		expect(
			(await new Template("return now().constructor.constructor('return 1')();", cache).render()).error,
		).to.match(/Code generation/);
	});

	it('reports syntax errors when compiled', () => {
		const { cache } = fakeStates({});
		expect(() => new Template('return {', cache)).to.throw();
	});

	it('refuses invalid state ids', async () => {
		const { cache } = fakeStates({});
		expect((await new Template("return val('no id');", cache).render()).error).to.match(/invalid state id/);
	});

	it('compares states the way ioBroker stores them', () => {
		expect(matchesState(true, 'on')).to.equal(true);
		expect(matchesState(true, 'true')).to.equal(true);
		expect(matchesState(false, 'off')).to.equal(true);
		expect(matchesState(1, '1')).to.equal(true);
		expect(matchesState('Open', 'open')).to.equal(true);
		expect(matchesState(null, 'false')).to.equal(false);
	});

	it('formats time', () => {
		expect(formatTime(new Date(2026, 0, 5, 7, 3, 9), 'DD.MM.YYYY HH:mm:ss')).to.equal('05.01.2026 07:03:09');
	});
});
