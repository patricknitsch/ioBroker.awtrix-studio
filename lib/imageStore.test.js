'use strict';

const { expect } = require('chai');
const { GifWriter } = require('omggif');
const { ImageStore, fromDataUri } = require('./imageStore');
const { Template } = require('./templateEngine');
const { StateCache } = require('./stateCache');
const { fakeAdapter, log } = require('../test/helpers');

/**
 * A GIF of 8 x 8 pixels with some frames.
 *
 * @param {number} frames frames
 * @returns {Buffer} file
 */
function gif(frames) {
	const out = Buffer.alloc(4096);
	const writer = new GifWriter(out, 8, 8, { palette: [0x000000, 0xff0000], loop: 0 });
	for (let i = 0; i < frames; i++) {
		writer.addFrame(0, 0, 8, 8, new Array(64).fill(i % 2), { delay: 10 });
	}
	return out.subarray(0, writer.end());
}

const uri = data => `data:image/gif;base64,${data.toString('base64')}`;

describe('imageStore', () => {
	it('stores images in the file storage and keeps them in memory', async () => {
		const adapter = fakeAdapter();
		const store = new ImageStore({ adapter: /** @type {any} */ (adapter), log });
		await store.load();
		expect(store.list()).to.deep.equal([]);

		const info = await store.save('tree', uri(gif(3)));
		expect(info).to.deep.equal({ name: 'tree', type: 'gif', size: info.size, width: 8, height: 8, animated: true });
		expect(adapter.files.has('awtrix-studio.0/images/tree.gif')).to.equal(true);
		expect(store.uri('tree')).to.equal(uri(gif(3)));
		await store.save('dot', gif(1).toString('base64'));
		expect(store.list().map(i => [i.name, i.animated])).to.deep.equal([
			['dot', false],
			['tree', true],
		]);

		// A new instance reads them back.
		const again = new ImageStore({ adapter: /** @type {any} */ (adapter), log });
		await again.load();
		expect(again.uri('tree')).to.equal(store.uri('tree'));

		expect(await store.remove('dot')).to.equal(true);
		expect(await store.remove('dot')).to.equal(false);
		expect(adapter.files.has('awtrix-studio.0/images/dot.gif')).to.equal(false);
	});

	it('refuses bad names, other formats and large files', async () => {
		const store = new ImageStore({ adapter: /** @type {any} */ (fakeAdapter()), log });
		await store.load();
		const codes = async (name, data) => {
			try {
				await store.save(name, data);
				return 'stored';
			} catch (err) {
				return /** @type {any} */ (err).code;
			}
		};
		expect(await codes('a b', uri(gif(1)))).to.equal('invalid_image_name');
		expect(await codes('png', 'data:image/png;base64,iVBORw0KGgo=')).to.equal('invalid_image');
		expect(await codes('text', Buffer.from('hello world').toString('base64'))).to.equal('invalid_image');
		expect(await codes('big', uri(Buffer.concat([gif(1), Buffer.alloc(60000)])))).to.equal('image_too_large');
		expect(() => fromDataUri(42)).to.throw();
	});

	it('gives templates the images with image()', async () => {
		const adapter = fakeAdapter();
		const store = new ImageStore({ adapter: /** @type {any} */ (adapter), log });
		await store.load();
		await store.save('tree', uri(gif(2)));
		const cache = new StateCache(/** @type {any} */ ({}));
		cache.images = name => store.uri(name);
		const result = await new Template("return { icon: image('tree'), missing: image('nope') };", cache).render();
		expect(result.error).to.equal(null);
		expect(result.result).to.deep.equal({ icon: store.uri('tree'), missing: null });
		// Without a library (as in imports), image() is null.
		const bare = await new Template("return image('tree');", new StateCache(/** @type {any} */ ({}))).render();
		expect(bare.result).to.equal(null);
	});
});
