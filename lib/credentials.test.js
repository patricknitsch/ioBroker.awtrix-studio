'use strict';

const { expect } = require('chai');
const { credentialObjectId, renameCredentialSettings, resolveLogin } = require('./credentials');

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

	describe('renameCredentialSettings', () => {
		/** @param {Record<string, any>} native stored settings */
		function fakeAdapter(native) {
			/** @type {any[]} */
			const writes = [];
			const fake = {
				namespace: 'awtrix-studio.0',
				config: /** @type {Record<string, any>} */ ({ mqttCredentialId: '', httpCredentialId: '' }),
				log: { info: () => undefined },
				getForeignObjectAsync: async (/** @type {string} */ id) => ({ _id: id, native }),
				extendForeignObjectAsync: async (/** @type {string} */ id, /** @type {any} */ obj) => {
					writes.push({ id, obj });
				},
			};
			return { fake, writes };
		}

		it('takes a selection of the old setting over', async () => {
			const { fake, writes } = fakeAdapter({ mqttCredential: 'mosquitto', httpCredential: '' });
			expect(await renameCredentialSettings(fake)).to.deep.equal(['mqttCredentialId']);
			expect(fake.config.mqttCredentialId).to.equal('mosquitto');
			expect(fake.config.httpCredentialId).to.equal('');
			expect(writes).to.deep.equal([
				{
					id: 'system.adapter.awtrix-studio.0',
					obj: { native: { mqttCredentialId: 'mosquitto', mqttCredential: '' } },
				},
			]);
		});

		it('keeps a selection of the new setting', async () => {
			const { fake, writes } = fakeAdapter({ mqttCredential: 'old', mqttCredentialId: 'new' });
			expect(await renameCredentialSettings(fake)).to.deep.equal([]);
			expect(writes).to.deep.equal([]);
		});

		it('writes nothing without an old selection', async () => {
			const { fake, writes } = fakeAdapter({ mqttCredentialId: '', httpCredentialId: '' });
			expect(await renameCredentialSettings(fake)).to.deep.equal([]);
			expect(writes).to.deep.equal([]);
		});
	});
});
