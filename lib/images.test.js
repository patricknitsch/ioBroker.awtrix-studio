'use strict';

const { expect } = require('chai');
const { GifWriter } = require('omggif');
const { ImageError, convert, decode, double } = require('./images');

describe('images', () => {
	const buffer = Buffer.alloc(4096);
	const writer = new GifWriter(buffer, 8, 8, { loop: 0 });
	writer.addFrame(0, 0, 8, 8, new Array(64).fill(1), { palette: [0, 0xff0000], delay: 20 });
	writer.addFrame(0, 0, 8, 8, new Array(64).fill(1), { palette: [0, 0x00ff00], delay: 20 });
	const gif = buffer.subarray(0, writer.end());

	it('reads an animated GIF into pixels and a JPEG', () => {
		const icon = convert(gif);
		expect(icon.pixels[0]).to.equal(0xff0000);
		expect(icon.animated).to.equal(true);
		expect(icon.gif).to.be.a('string');
		expect(convert(Buffer.from(icon.jpeg, 'base64')).pixels).to.have.length(64);
	});

	it('draws an icon at double size, animated', () => {
		const doubled = decode(Buffer.from(double(convert(gif), true), 'base64'), { allFrames: true });
		expect(doubled.width).to.equal(16);
		expect(doubled.frames).to.have.length(2);
	});

	it('refuses other files', () => {
		expect(() => convert(Buffer.from('hello'))).to.throw(ImageError);
	});
});
