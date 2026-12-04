'use strict';

/*
 * The image library: GIFs and JPEGs kept once per instance, by name, for templates to use with
 * `image('name')` (as an icon, also in `icons` of a page). Templates stay small, and an animation
 * drawn once serves every app and clock.
 *
 * The files are in the ioBroker file storage of the instance (`awtrix-studio.0/images/<name>.<ext>`),
 * so they are part of every backup. They are held in memory too: templates run synchronously.
 */

const { GifReader } = require('omggif');

const IMAGE_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
/** Largest image file accepted (bytes). An image in a page must still fit in one MQTT message. */
const MAX_IMAGE = 48 * 1024;
const FOLDER = 'images';
const TYPES = { gif: 'image/gif', jpg: 'image/jpeg' };

class ImageError extends Error {
	/**
	 * @param {string} code error key (shown translated in the tab)
	 * @param {string} message message
	 */
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

/**
 * @typedef {object} ImageInfo
 * @property {string} name name
 * @property {string} type gif or jpg
 * @property {number} size bytes
 * @property {number|null} width width (null when unknown)
 * @property {number|null} height height
 * @property {boolean} animated a GIF of more than one image
 */

/**
 * The type of an image file: gif, jpg or null.
 *
 * @param {Buffer} data file
 * @returns {string|null} type
 */
function imageType(data) {
	if (data.length >= 10 && data.subarray(0, 3).toString('latin1') === 'GIF') {
		return 'gif';
	}
	if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
		return 'jpg';
	}
	return null;
}

/**
 * Width, height and animation of a GIF; nulls for a JPEG.
 *
 * @param {Buffer} data file
 * @param {string} type gif or jpg
 * @returns {{width: number|null, height: number|null, animated: boolean}} info
 */
function describe(data, type) {
	if (type !== 'gif') {
		return { width: null, height: null, animated: false };
	}
	try {
		const reader = new GifReader(new Uint8Array(data));
		return { width: reader.width, height: reader.height, animated: reader.numFrames() > 1 };
	} catch {
		throw new ImageError('invalid_image', 'Not a valid GIF');
	}
}

/**
 * The file in a data URI (`data:image/gif;base64,...`) or in plain Base64.
 *
 * @param {any} value value
 * @returns {Buffer} file
 */
function fromDataUri(value) {
	if (typeof value !== 'string') {
		throw new ImageError('invalid_image', 'No image');
	}
	const match = /^data:image\/(?:gif|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(value.trim());
	const base64 = match ? match[1] : /^[A-Za-z0-9+/=\s]+$/.test(value.trim()) ? value.trim() : null;
	if (base64 === null) {
		throw new ImageError('invalid_image', 'Only GIF and JPEG images can be stored');
	}
	return Buffer.from(base64.replace(/\s/g, ''), 'base64');
}

class ImageStore {
	/**
	 * @param {{adapter: ioBroker.Adapter, log: ioBroker.Logger}} deps adapter and log
	 */
	constructor(deps) {
		this.adapter = deps.adapter;
		this.log = deps.log;
		/** @type {Map<string, {info: ImageInfo, uri: string}>} */
		this.images = new Map();
	}

	/**
	 * Create the file storage of the instance, and read the images into memory.
	 */
	async load() {
		const ns = this.adapter.namespace;
		await this.adapter.setForeignObjectNotExistsAsync(ns, {
			type: 'meta',
			common: { name: { en: 'Awtrix Studio files', de: 'Awtrix-Studio-Dateien' }, type: 'meta.user' },
			native: {},
		});
		let entries = [];
		try {
			entries = await this.adapter.readDirAsync(ns, FOLDER);
		} catch {
			return; // no image yet
		}
		for (const entry of entries) {
			const match = /^([A-Za-z0-9_-]{1,32})\.(gif|jpg)$/.exec(entry.file);
			if (!match || entry.isDir) {
				continue;
			}
			try {
				const read = await this.adapter.readFileAsync(ns, `${FOLDER}/${entry.file}`);
				const data = Buffer.isBuffer(read.file) ? read.file : Buffer.from(String(read.file), 'binary');
				this.keep(match[1], data);
			} catch (err) {
				this.log.warn(
					`Cannot read the image ${entry.file}: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		}
	}

	/**
	 * @param {string} name name
	 * @param {Buffer} data file
	 * @returns {ImageInfo} what was kept
	 */
	keep(name, data) {
		const type = imageType(data);
		if (!type) {
			throw new ImageError('invalid_image', 'Only GIF and JPEG images can be stored');
		}
		const info = { name, type, size: data.length, ...describe(data, type) };
		this.images.set(name, { info, uri: `data:${TYPES[type]};base64,${data.toString('base64')}` });
		return info;
	}

	/**
	 * The image as a data URI, for a template; null when there is none of that name.
	 *
	 * @param {any} name name
	 * @returns {string|null} data URI
	 */
	uri(name) {
		const image = this.images.get(String(name));
		return image ? image.uri : null;
	}

	/**
	 * @returns {ImageInfo[]} the images, by name
	 */
	list() {
		return [...this.images.values()].map(i => i.info).sort((a, b) => a.name.localeCompare(b.name));
	}

	/**
	 * @param {any} name name
	 * @returns {(ImageInfo & {uri: string})|null} the image with its data
	 */
	get(name) {
		const image = this.images.get(String(name));
		return image ? { ...image.info, uri: image.uri } : null;
	}

	/**
	 * Store an image (new or replacing the one of that name).
	 *
	 * @param {any} name name
	 * @param {any} value data URI or Base64
	 * @returns {Promise<ImageInfo>} what was stored
	 */
	async save(name, value) {
		if (typeof name !== 'string' || !IMAGE_NAME_RE.test(name)) {
			throw new ImageError('invalid_image_name', 'Invalid image name');
		}
		const data = fromDataUri(value);
		if (!data.length || data.length > MAX_IMAGE) {
			throw new ImageError('image_too_large', `Image too large (at most ${MAX_IMAGE} bytes)`);
		}
		const type = imageType(data);
		if (!type) {
			throw new ImageError('invalid_image', 'Only GIF and JPEG images can be stored');
		}
		const old = this.images.get(name);
		if (old && old.info.type !== type) {
			await this.adapter
				.delFileAsync(this.adapter.namespace, `${FOLDER}/${name}.${old.info.type}`)
				.catch(() => undefined);
		}
		await this.adapter.writeFileAsync(this.adapter.namespace, `${FOLDER}/${name}.${type}`, data);
		return this.keep(name, data);
	}

	/**
	 * @param {any} name name
	 * @returns {Promise<boolean>} there was one
	 */
	async remove(name) {
		const image = this.images.get(String(name));
		if (!image) {
			return false;
		}
		await this.adapter.delFileAsync(this.adapter.namespace, `${FOLDER}/${image.info.name}.${image.info.type}`);
		this.images.delete(image.info.name);
		return true;
	}
}

module.exports = { ImageStore, ImageError, IMAGE_NAME_RE, MAX_IMAGE, imageType, describe, fromDataUri };
