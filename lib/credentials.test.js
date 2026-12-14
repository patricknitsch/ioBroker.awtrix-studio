'use strict';

const { expect } = require('chai');
const { credentialObjectId, encryptPlainCredentialIds, resolveLogin } = require('./credentials');

const warnings = [];
const adapter = { log: { warn: (/** @type {string} */ m) => warnings.push(m) } };
const api = {
	getCredentials: async (/** @type {any} */ _a, /** @type {string} */ id) => {
		if (id === 'system.credentials.mosquitto') {
			return { values: { login: 'iob', password: 'secret' } };
		}
		throw new Error('not found');
	},
	subscribeCredentials: async () => async () => undefined,
};

describe('credentials', () => {
	it('keeps a typed login', async () => {
		const login = await resolveLogin({
			adapter,
			api,
			source: 'manual',
			credential: '',
			username: 'u',
			password: 'p',
			what: 'x',
		});
		expect(login).to.deep.equal({ username: 'u', password: 'p', credentialId: null });
	});

	it('reads a credential, with or without its prefix', async () => {
		for (const credential of ['mosquitto', 'system.credentials.mosquitto']) {
			const login = await resolveLogin({
				adapter,
				api,
				source: 'credential',
				credential,
				username: 'u',
				password: 'p',
				what: 'x',
			});
			expect(login).to.deep.equal({
				username: 'iob',
				password: 'secret',
				credentialId: 'system.credentials.mosquitto',
			});
		}
	});

	it('goes on without a login when the credential is missing', async () => {
		const login = await resolveLogin({
			adapter,
			api,
			source: 'credential',
			credential: 'gone',
			username: 'u',
			password: 'p',
			what: 'x',
		});
		expect(login.username).to.equal('');
		expect(warnings.join()).to.match(/Cannot read the credential system\.credentials\.gone/);
		expect(credentialObjectId('')).to.equal(null);
	});

	describe('encryptPlainCredentialIds', () => {
		/**
		 * @param {Record<string, any>} native stored settings
		 * @param {(v: string) => string} encrypt encryption of the system secret
		 */
		function fakeAdapter(native, encrypt = v => `$/aes-192-cbc:00:${v}`) {
			/** @type {any[]} */
			const writes = [];
			const fake = {
				namespace: 'awtrix-studio.0',
				config: { mqttCredential: 'garbage', httpCredential: 'garbage' },
				log: { info: () => undefined },
				encrypt,
				getForeignObjectAsync: async (/** @type {string} */ id) => ({ _id: id, native }),
				extendForeignObjectAsync: async (/** @type {string} */ id, /** @type {any} */ obj) => {
					writes.push({ id, obj });
				},
			};
			return { fake, writes };
		}

		it('stores a plain id encrypted and uses it for this start', async () => {
			const { fake, writes } = fakeAdapter({ mqttCredential: 'mosquitto', httpCredential: '' });
			const keys = await encryptPlainCredentialIds(fake);
			expect(keys).to.deep.equal(['mqttCredential']);
			expect(fake.config.mqttCredential).to.equal('mosquitto');
			expect(fake.config.httpCredential).to.equal('garbage');
			expect(writes).to.deep.equal([
				{
					id: 'system.adapter.awtrix-studio.0',
					obj: { native: { mqttCredential: '$/aes-192-cbc:00:mosquitto' } },
				},
			]);
		});

		it('leaves encrypted ids alone', async () => {
			const { fake, writes } = fakeAdapter({
				mqttCredential: '$/aes-192-cbc:00:a',
				httpCredential: '$/aes-192-cbc:00:b',
			});
			expect(await encryptPlainCredentialIds(fake)).to.deep.equal([]);
			expect(writes).to.deep.equal([]);
		});

		it('writes nothing with a legacy system secret', async () => {
			const { fake, writes } = fakeAdapter({ mqttCredential: 'mosquitto' }, v => `xor${v}`);
			expect(await encryptPlainCredentialIds(fake)).to.deep.equal([]);
			expect(writes).to.deep.equal([]);
		});
	});
});
