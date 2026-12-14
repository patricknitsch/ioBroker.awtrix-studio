'use strict';

/*
 * Logins from the central credential storage of ioBroker (admin: System settings → Credentials), or
 * typed into the instance settings. A login picked from the storage is read when the adapter starts,
 * decrypted by adapter-core, and followed: when it changes, the adapter restarts with the new one.
 */

const PREFIX = 'system.credentials.';
/** Prefix of a value js-controller encrypted with the system secret */
const ENCRYPTED_PREFIX = '$/aes-192-cbc:';
/** Settings that hold a credential id: listed in `encryptedNative` */
const CREDENTIAL_KEYS = ['mqttCredential', 'httpCredential'];

/**
 * @typedef {object} Login
 * @property {string} username user name ('' for none)
 * @property {string} password password
 * @property {string|null} credentialId the credential it came from, if any
 */

/**
 * @typedef {object} CredentialsApi
 * @property {(adapter: any, id: string) => Promise<{values: Record<string, any>}>} getCredentials read and decrypt
 * @property {(adapter: any, id: string, handler: (id: string, value: any) => void) => Promise<() => Promise<void>>} subscribeCredentials follow
 */

/**
 * The full object id of a credential, as admin may store it with or without the prefix.
 *
 * @param {any} id id from the settings
 * @returns {string|null} id
 */
function credentialObjectId(id) {
	if (typeof id !== 'string' || !id.trim()) {
		return null;
	}
	const clean = id.trim();
	return clean.startsWith(PREFIX) ? clean : `${PREFIX}${clean}`;
}

/**
 * The login to use: from the credential storage, or as typed.
 *
 * @param {object} options options
 * @param {any} options.adapter the adapter
 * @param {CredentialsApi|undefined} options.api `Credentials` of adapter-core
 * @param {string} options.source 'credential' or 'manual'
 * @param {string} options.credential credential id
 * @param {string} options.username typed user name
 * @param {string} options.password typed password (already decrypted by js-controller)
 * @param {string} options.what what the login is for, for the log
 * @returns {Promise<Login>} the login (empty when the credential cannot be read)
 */
async function resolveLogin({ adapter, api, source, credential, username, password, what }) {
	if (source !== 'credential') {
		return { username: String(username || ''), password: String(password || ''), credentialId: null };
	}
	const id = credentialObjectId(credential);
	if (!id) {
		adapter.log.warn(`No credential is selected for the ${what}: going on without a login.`);
		return { username: '', password: '', credentialId: null };
	}
	if (!api || typeof api.getCredentials !== 'function') {
		adapter.log.warn(
			`The credential storage is not available here (update the adapter core): no login for the ${what}.`,
		);
		return { username: '', password: '', credentialId: null };
	}
	try {
		const info = await api.getCredentials(adapter, id);
		const values = info && info.values ? info.values : {};
		return {
			username: String(values.login ?? values.username ?? ''),
			password: String(values.password ?? values.key ?? ''),
			credentialId: id,
		};
	} catch (err) {
		adapter.log.warn(
			`Cannot read the credential ${id} for the ${what}: ${err instanceof Error ? err.message : String(err)}`,
		);
		return { username: '', password: '', credentialId: id };
	}
}

/**
 * Up to 0.1.0 the credential ids were stored as plain text. Now they are listed in `encryptedNative`,
 * and js-controller does not encrypt existing values on an update: a plain id would be "decrypted"
 * into garbage. Takes the plain id for this start and stores it encrypted (the instance restarts).
 *
 * @param {any} adapter the adapter (after ready: `encrypt` needs the system secret)
 * @returns {Promise<string[]>} the settings that were stored encrypted
 */
async function encryptPlainCredentialIds(adapter) {
	const obj = await adapter.getForeignObjectAsync(`system.adapter.${adapter.namespace}`);
	const native = obj && obj.native ? obj.native : {};
	/** @type {Record<string, string>} */
	const update = {};
	for (const key of CREDENTIAL_KEYS) {
		const raw = native[key];
		if (typeof raw !== 'string' || !raw || raw.startsWith(ENCRYPTED_PREFIX)) {
			continue;
		}
		const encrypted = adapter.encrypt(raw);
		// A legacy system secret encrypts without the prefix: plain and encrypted look alike, so leave it.
		if (typeof encrypted !== 'string' || !encrypted.startsWith(ENCRYPTED_PREFIX)) {
			continue;
		}
		adapter.config[key] = raw;
		update[key] = encrypted;
	}
	const keys = Object.keys(update);
	if (keys.length) {
		await adapter.extendForeignObjectAsync(obj._id, { native: update });
		adapter.log.info(`Stored the selected credential (${keys.join(', ')}) encrypted`);
	}
	return keys;
}

module.exports = { resolveLogin, credentialObjectId, encryptPlainCredentialIds, PREFIX };
