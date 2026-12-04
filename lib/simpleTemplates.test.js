'use strict';

const { expect } = require('chai');
const S = require('./simpleTemplates');
const { Template } = require('./templateEngine');
const { fakeStates } = require('../test/helpers');

const STATES = {
	'a.0.temp': { val: 21.456, common: { unit: '°C' } },
	'a.0.co2': { val: 950, common: { unit: 'ppm' } },
	'a.0.bat': { val: 63, common: { unit: '%' } },
	'a.0.zero': { val: 0 },
	'a.0.door': { val: true },
	'a.0.weather': { val: 'rainy' },
};

/**
 * @param {string} source template
 * @returns {Promise<any>} what it returns
 */
async function render(source) {
	const { cache } = fakeStates(JSON.parse(JSON.stringify(STATES)));
	const result = await new Template(source, cache).render();
	expect(result.error).to.equal(null);
	return result.result;
}

describe('simpleTemplates', () => {
	it('writes one state with its unit, decimals and gradient', async () => {
		const page = await render(
			S.buildAppTemplate({
				entity_id: 'a.0.temp',
				label: 'Out',
				decimals: 1,
				show_unit: true,
				icon: '2355',
				color_mode: 'gradient',
				gradient: 'cold_hot',
				gradient_min: -10,
				gradient_max: 35,
			}),
		);
		expect(page.text).to.equal('Out 21.5°C');
		expect(page.icon).to.equal('2355');
		expect(page.textColor).to.be.an('array').with.length(3);
	});

	it('hides an app without a value, or at 0 when asked', async () => {
		expect(await render(S.buildAppTemplate({ entity_id: 'a.0.missing' }))).to.deep.equal([]);
		expect(await render(S.buildAppTemplate({ entity_id: 'a.0.zero', hide_when_zero: true }))).to.deep.equal([]);
	});

	it('puts several states on one line, each in its color', async () => {
		const page = await render(
			S.buildAppTemplate({
				entity_id: 'a.0.temp',
				decimals: 0,
				show_unit: true,
				separator: ' | ',
				segments: [
					{
						entity_id: 'a.0.co2',
						show_unit: true,
						color_mode: 'steps',
						threshold_1: 800,
						color_1: [255, 0, 0],
					},
					{ entity_id: 'a.0.zero', hide_when_zero: true },
				],
			}),
		);
		expect(page.text).to.deep.equal([
			{ text: '21°C', color: '#FFFFFF' },
			{ text: ' | 950 ppm', color: '#FF0000' },
		]);
	});

	it('picks the icon by state and by value, with a progress bar', async () => {
		const byValue = await render(
			S.buildAppTemplate({
				entity_id: 'a.0.bat',
				show_unit: true,
				progress: true,
				icon_mode: 'value',
				icon: '1',
				icon_steps: [
					{ min: 0, icon: '10' },
					{ min: 50, icon: '50' },
					{ min: 80, icon: '80' },
				],
			}),
		);
		expect(byValue.icon).to.equal('50');
		expect(byValue.progress).to.equal(63);
		const byState = await render(
			S.buildAppTemplate({
				entity_id: 'a.0.temp',
				icon_mode: 'state',
				icon: 'x',
				icon_entity_id: 'a.0.weather',
				icon_states: { rainy: '2284', constructor: 'no' },
			}),
		);
		expect(byState.icon).to.equal('2284');
	});

	it('draws layouts for a TC002', async () => {
		const page = await render(
			S.buildAppTemplate({
				entity_id: 'a.0.temp',
				label: 'Garten',
				decimals: 1,
				show_unit: true,
				layout: 'title_value',
				icon: '2355',
			}),
		);
		expect(page.layout.regions.map((/** @type {any} */ r) => r.id)).to.deep.equal(['icon', 'title', 'value']);
		const two = await render(
			S.buildAppTemplate({ entity_id: 'a.0.temp', layout: 'two_lines', segments: [{ entity_id: 'a.0.co2' }] }),
		);
		expect(two.layout.regions).to.have.length(2);
	});

	it('lights an indicator in a state', async () => {
		expect(
			await render(
				S.buildIndicatorTemplate({
					entity_id: 'a.0.door',
					active_state: 'on',
					color: [255, 0, 0],
					effect: 'blink',
				}),
			),
		).to.deep.equal({ color: '#FF0000', blinkMs: 1000 });
		expect(await render(S.buildIndicatorTemplate({ entity_id: 'a.0.door', active_state: 'false' }))).to.deep.equal(
			{},
		);
	});

	it('writes notification lines', async () => {
		expect(
			await render(S.buildLinesTemplate({ entity_id: '', label: 'Tür offen', color: [255, 0, 0], icon: '123' })),
		).to.deep.equal({ text: 'Tür offen', textColor: '#FF0000', icon: '123' });
	});

	it('never pastes user text as code', async () => {
		const page = await render(
			S.buildAppTemplate({ entity_id: 'a.0.temp', label: '"; process.exit(); "', show_unit: false }),
		);
		expect(page.text).to.equal('"; process.exit(); " 21.456');
		expect(() => S.buildAppTemplate({ entity_id: 'a.0.temp"); x("' })).to.throw(S.InvalidSimpleOptionsError);
	});

	it('drops layouts on a small screen', () => {
		expect(S.fitToScreen({ layout: 'value', value_font: 'x', label: 'a' }, true)).to.deep.equal({ label: 'a' });
	});
});
