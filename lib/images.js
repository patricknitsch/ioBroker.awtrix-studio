'use strict';

/*
 * Small image work for icons: read a GIF, PNG or JPEG of at most 64 x 64 pixels, take its first image
 * as 8 x 8 pixels and a JPEG, and draw an icon at double size as a GIF. Pure JavaScript (no native
 * modules), since icons are tiny.
 *
 * Ported from Awtrix Studio for Home Assistant (icons.py, the Pillow part), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const { GifReader, GifWriter } = require('omggif');

const SIZE = 8;
const LARGE = 16;
const MAX_SIDE = 64;

class ImageError extends Error {}

/**
 * @typedef {object} Frame
 * @property {Uint8Array} rgba pixels, 4 bytes each
 * @property {number} delay milliseconds before the next frame
 */

/**
 * @typedef {object} Decoded
 * @property {number} width width
 * @property {number} height height
 * @property {Frame[]} frames frames (one for a still image)
 * @property {string} format gif, png or jpeg
 */

/**
 * @param {Buffer} data file
 * @returns {string|null} gif, png, jpeg or null
 */
function sniff(data) {
	if (data.length >= 6 && data.subarray(0, 3).toString('latin1') === 'GIF') {
		return 'gif';
	}
	if (data.length >= 8 && data.readUInt32BE(0) === 0x89504e47) {
		return 'png';
	}
	if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
		return 'jpeg';
	}
	return null;
}

/**
 * @param {number} width width
 * @param {number} height height
 */
function checkSize(width, height) {
	if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) {
		throw new ImageError(`image too large: ${width}x${height}`);
	}
}

/**
 * Decode an icon file. Other formats and larger images are refused before their pixels are read.
 *
 * @param {Buffer} data file
 * @param {{allFrames?: boolean}} [options] decode every frame of a GIF
 * @returns {Decoded} the image
 */
function decode(data, options = {}) {
	const format = sniff(data);
	try {
		if (format === 'gif') {
			const reader = new GifReader(new Uint8Array(data));
			checkSize(reader.width, reader.height);
			const count = options.allFrames ? reader.numFrames() : 1;
			const frames = [];
			const canvas = new Uint8Array(reader.width * reader.height * 4);
			for (let i = 0; i < count; i++) {
				reader.decodeAndBlitFrameRGBA(i, canvas);
				frames.push({ rgba: canvas.slice(), delay: (reader.frameInfo(i).delay || 10) * 10 });
			}
			const decoded = { width: reader.width, height: reader.height, frames, format };
			decoded.animated = reader.numFrames() > 1;
			return decoded;
		}
		if (format === 'png') {
			const width = data.readUInt32BE(16);
			const height = data.readUInt32BE(20);
			checkSize(width, height);
			const png = PNG.sync.read(data);
			return { width, height, frames: [{ rgba: new Uint8Array(png.data), delay: 0 }], format };
		}
		if (format === 'jpeg') {
			const image = jpeg.decode(data, {
				useTArray: true,
				formatAsRGBA: true,
				maxResolutionInMP: 1,
				maxMemoryUsageInMB: 16,
			});
			checkSize(image.width, image.height);
			return { width: image.width, height: image.height, frames: [{ rgba: image.data, delay: 0 }], format };
		}
	} catch (err) {
		if (err instanceof ImageError) {
			throw err;
		}
		throw new ImageError(`unreadable icon: ${err instanceof Error ? err.message : String(err)}`);
	}
	throw new ImageError('unreadable icon: not a GIF, PNG or JPEG');
}

/**
 * Nearest-neighbour resize of RGBA pixels.
 *
 * @param {Uint8Array} rgba pixels
 * @param {number} width source width
 * @param {number} height source height
 * @param {number} toWidth target width
 * @param {number} toHeight target height
 * @returns {Uint8Array} pixels
 */
function resize(rgba, width, height, toWidth, toHeight) {
	if (width === toWidth && height === toHeight) {
		return rgba;
	}
	const out = new Uint8Array(toWidth * toHeight * 4);
	for (let y = 0; y < toHeight; y++) {
		const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / toHeight));
		for (let x = 0; x < toWidth; x++) {
			const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / toWidth));
			const s = (sy * width + sx) * 4;
			const d = (y * toWidth + x) * 4;
			out[d] = rgba[s];
			out[d + 1] = rgba[s + 1];
			out[d + 2] = rgba[s + 2];
			out[d + 3] = rgba[s + 3];
		}
	}
	return out;
}

/**
 * Transparent pixels become black, the clock's "off".
 *
 * @param {Uint8Array} rgba pixels
 * @returns {number[]} colors (0xRRGGBB)
 */
function toColors(rgba) {
	const colors = [];
	for (let i = 0; i < rgba.length; i += 4) {
		const alpha = rgba[i + 3] / 255;
		const r = Math.round(rgba[i] * alpha);
		const g = Math.round(rgba[i + 1] * alpha);
		const b = Math.round(rgba[i + 2] * alpha);
		colors.push((r << 16) | (g << 8) | b);
	}
	return colors;
}

/**
 * @param {number[]} colors colors
 * @param {number} width width
 * @param {number} height height
 * @returns {Buffer} a JPEG at full quality
 */
function encodeJpeg(colors, width, height) {
	const data = Buffer.alloc(width * height * 4);
	colors.forEach((c, i) => {
		data[i * 4] = (c >> 16) & 255;
		data[i * 4 + 1] = (c >> 8) & 255;
		data[i * 4 + 2] = c & 255;
		data[i * 4 + 3] = 255;
	});
	return jpeg.encode({ data, width, height }, 100).data;
}

/**
 * @param {{colors: number[], delay: number}[]} frames frames
 * @param {number} width width
 * @param {number} height height
 * @returns {Buffer} a GIF (looping when animated)
 */
function encodeGif(frames, width, height) {
	const buffer = Buffer.alloc(1024 + frames.length * (width * height * 2 + 3 * 256 + 64));
	const writer = new GifWriter(buffer, width, height, frames.length > 1 ? { loop: 0 } : {});
	for (const frame of frames) {
		const palette = [...new Set(frame.colors)];
		let size = 2;
		while (size < palette.length) {
			size *= 2;
		}
		while (palette.length < size) {
			palette.push(0);
		}
		const index = new Map(palette.map((c, i) => [c, i]));
		const pixels = frame.colors.map(c => index.get(c));
		writer.addFrame(0, 0, width, height, pixels, {
			palette,
			delay: Math.max(0, Math.round(frame.delay / 10)),
		});
	}
	return buffer.subarray(0, writer.end());
}

/**
 * @typedef {object} Icon
 * @property {number[]} pixels 8 x 8 colors of the first image
 * @property {string} jpeg 8 x 8 JPEG, Base64
 * @property {boolean} animated the file has more than one image
 * @property {string} [gif] the original GIF, Base64, when animated
 */

/**
 * Turn an icon file into pixels and an 8 x 8 Base64 JPEG.
 *
 * @param {Buffer} data file
 * @returns {Icon} the icon
 */
function convert(data) {
	const image = decode(data);
	const rgba = resize(image.frames[0].rgba, image.width, image.height, SIZE, SIZE);
	const pixels = toColors(rgba);
	/** @type {Icon} */
	const icon = {
		pixels,
		jpeg: encodeJpeg(pixels, SIZE, SIZE).toString('base64'),
		animated: Boolean(/** @type {any} */ (image).animated),
	};
	if (icon.animated && image.format === 'gif') {
		icon.gif = data.toString('base64');
	}
	return icon;
}

/**
 * The 16 x 16 pixels of an icon of that size, else null (first image only).
 *
 * @param {Buffer} data file
 * @returns {number[]|null} colors
 */
function largePixels(data) {
	const image = decode(data);
	if (image.width !== LARGE || image.height !== LARGE) {
		return null;
	}
	return toColors(image.frames[0].rgba);
}

/**
 * An icon at double size, as a Base64 GIF (lossless). Animated when asked and the icon has a GIF.
 *
 * @param {Icon} icon icon
 * @param {boolean} animated keep the animation
 * @returns {string} Base64 GIF
 */
function double(icon, animated) {
	let frames;
	if (animated && icon.gif) {
		const image = decode(Buffer.from(icon.gif, 'base64'), { allFrames: true });
		frames = image.frames.map(frame => ({
			colors: toColors(
				resize(resize(frame.rgba, image.width, image.height, SIZE, SIZE), SIZE, SIZE, 2 * SIZE, 2 * SIZE),
			),
			delay: frame.delay,
		}));
	} else {
		const rgba = new Uint8Array(SIZE * SIZE * 4);
		icon.pixels.forEach((c, i) => {
			rgba[i * 4] = (c >> 16) & 255;
			rgba[i * 4 + 1] = (c >> 8) & 255;
			rgba[i * 4 + 2] = c & 255;
			rgba[i * 4 + 3] = 255;
		});
		frames = [{ colors: toColors(resize(rgba, SIZE, SIZE, 2 * SIZE, 2 * SIZE)), delay: 0 }];
	}
	return encodeGif(frames, 2 * SIZE, 2 * SIZE).toString('base64');
}

module.exports = { ImageError, convert, largePixels, double, decode, SIZE, LARGE };
