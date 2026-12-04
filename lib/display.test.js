'use strict';

const { expect } = require('chai');
const { InvalidDisplayError, applyDisplay, normalizeDisplay } = require('./display');

describe('display', () => {
	it('keeps only what differs from the defaults', () => {
		expect(normalizeDisplay({ duration: 8, repeat: -1, center: true, scrollSpeed: 100, unknown: 1 })).to.deep.equal(
			{
				duration: 8,
			},
		);
	});

	it('refuses two text styles', () => {
		expect(() => normalizeDisplay({ rainbow: true, blinkText: 500 })).to.throw(InvalidDisplayError);
	});

	it('writes AWTRIX NG keys, the page winning', () => {
		const [page] = applyDisplay([{ text: 'x', durationMs: 2000 }], { duration: 8, rainbow: true, noScroll: true });
		expect(page).to.deep.equal({
			durationMs: 2000,
			scroll: { mode: 'static' },
			palette: 'Rainbow',
			text: 'x',
			textColor: 'palette',
		});
	});

	it('gives the default icon only to pages without one', () => {
		const pages = applyDisplay([{ text: 'a' }, { text: 'b', icon: '1' }, { layout: {} }], {}, { icon: '9' });
		expect(pages.map(p => p.icon)).to.deep.equal(['9', '1', undefined]);
	});
});
