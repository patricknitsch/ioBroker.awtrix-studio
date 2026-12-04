'use strict';

/*
 * MQTT, either as a client of an existing broker (Mosquitto, the ioBroker MQTT adapter…) or as a
 * small broker of its own that the clocks connect to. Both offer the same calls: publish, subscribe
 * with wildcards, and connect/disconnect events.
 */

const { EventEmitter } = require('node:events');
const net = require('node:net');

/**
 * True if a topic matches an MQTT filter with `+` and `#`.
 *
 * @param {string} filter filter
 * @param {string} topic topic
 * @returns {boolean} matches
 */
function topicMatches(filter, topic) {
	const f = filter.split('/');
	const t = topic.split('/');
	for (let i = 0; i < f.length; i++) {
		if (f[i] === '#') {
			return true;
		}
		if (i >= t.length) {
			return false;
		}
		if (f[i] !== '+' && f[i] !== t[i]) {
			return false;
		}
	}
	return f.length === t.length;
}

/**
 * @typedef {object} TransportConfig
 * @property {'client'|'server'} mode client of a broker, or a broker of its own
 * @property {string} host broker host (client)
 * @property {number} port broker port (client) or port to listen on (server)
 * @property {string} ip address to listen on (server)
 * @property {boolean} ssl TLS to the broker (client)
 * @property {string} username user (client: to the broker; server: what clocks must send)
 * @property {string} password password
 * @property {string} [clientId] client id (client)
 */

/**
 * Where a client of the own broker connects from, for the log.
 *
 * @param {any} client aedes client
 * @returns {string} " from <address>" or ""
 */
function remoteAddress(client) {
	const address = client && client.conn && client.conn.remoteAddress;
	return typeof address === 'string' ? ` from ${address.replace(/^::ffff:/, '')}` : '';
}

class MqttTransport extends EventEmitter {
	/**
	 * @param {TransportConfig} config config
	 * @param {ioBroker.Logger} log logger
	 */
	constructor(config, log) {
		super();
		this.config = config;
		this.log = log;
		this.connected = false;
		this.handlers = new Map();
		this.client = null;
		this.broker = null;
		this.server = null;
		this.stopped = false;
	}

	/** Connect to the broker, or start the broker. */
	async start() {
		if (this.config.mode === 'server') {
			await this.startServer();
		} else {
			this.startClient();
		}
	}

	startClient() {
		const mqtt = require('mqtt');
		const url = `${this.config.ssl ? 'mqtts' : 'mqtt'}://${this.config.host}:${this.config.port}`;
		this.client = mqtt.connect(url, {
			clientId: this.config.clientId,
			username: this.config.username || undefined,
			password: this.config.password || undefined,
			reconnectPeriod: 5000,
			connectTimeout: 10000,
			clean: true,
			resubscribe: true,
		});
		this.client.on('connect', () => {
			this.log.info(`Connected to the MQTT broker at ${this.config.host}:${this.config.port}`);
			const filters = [...this.handlers.keys()];
			if (filters.length && this.client) {
				this.client.subscribe(filters, { qos: 0 });
			}
			this.setConnected(true);
		});
		this.client.on('close', () => {
			if (this.connected && !this.stopped) {
				this.log.info(
					`Connection to the MQTT broker at ${this.config.host}:${this.config.port} lost, reconnecting`,
				);
			}
			this.setConnected(false);
		});
		this.client.on('offline', () => this.setConnected(false));
		this.client.on('error', err => {
			this.log.warn(`MQTT broker ${this.config.host}:${this.config.port}: ${err.message}`);
		});
		this.client.on('message', (topic, payload) => this.dispatch(topic, payload));
	}

	async startServer() {
		const { Aedes } = require('aedes');
		const options = {};
		const { username, password } = this.config;
		if (username) {
			options.authenticate = (client, user, pass, callback) => {
				const ok = user === username && (pass ? pass.toString() : '') === password;
				if (!ok) {
					this.log.warn(
						`MQTT client ${client.id}${remoteAddress(client)} was refused: wrong user name or password`,
					);
				}
				callback(null, ok);
			};
		}
		this.broker = await Aedes.createBroker(options);
		this.broker.on('publish', (packet, client) => {
			// Our own messages and the broker's $SYS ones are not the clocks'.
			if (!client || String(packet.topic).startsWith('$SYS')) {
				return;
			}
			this.dispatch(packet.topic, packet.payload);
		});
		this.broker.on('client', (/** @type {any} */ client) =>
			this.log.info(`MQTT client ${client.id} connected${remoteAddress(client)}`),
		);
		this.broker.on('clientDisconnect', (/** @type {any} */ client) =>
			this.log.info(`MQTT client ${client.id} disconnected${remoteAddress(client)}`),
		);
		this.broker.on('clientError', (/** @type {any} */ client, /** @type {Error} */ err) =>
			this.log.debug(`MQTT client ${client.id}: ${err.message}`),
		);
		this.server = net.createServer(this.broker.handle);
		await new Promise((resolve, reject) => {
			const server = /** @type {net.Server} */ (this.server);
			server.once('error', reject);
			server.listen(this.config.port, this.config.ip || undefined, () => {
				server.off('error', reject);
				resolve(undefined);
			});
		});
		this.server.on('error', err => this.log.warn(`MQTT server: ${err.message}`));
		this.log.info(`MQTT server listening on ${this.config.ip || '0.0.0.0'}:${this.config.port}`);
		this.setConnected(true);
	}

	/**
	 * @param {boolean} connected connected
	 */
	setConnected(connected) {
		if (connected === this.connected) {
			return;
		}
		this.connected = connected;
		this.emit(connected ? 'connect' : 'disconnect');
	}

	/**
	 * @param {string} topic topic
	 * @param {Buffer|string} payload payload
	 */
	dispatch(topic, payload) {
		const text = Buffer.isBuffer(payload) ? payload.toString('utf8') : String(payload ?? '');
		for (const [filter, set] of this.handlers) {
			if (topicMatches(filter, topic)) {
				for (const handler of [...set]) {
					try {
						handler(topic, text);
					} catch (err) {
						this.log.warn(`MQTT message on ${topic}: ${err instanceof Error ? err.message : String(err)}`);
					}
				}
			}
		}
	}

	/**
	 * Call `handler` for every message on a topic filter. Returns the function that stops it.
	 *
	 * @param {string} filter filter
	 * @param {(topic: string, payload: string) => void} handler handler
	 * @returns {() => void} unsubscribe
	 */
	subscribe(filter, handler) {
		let set = this.handlers.get(filter);
		if (!set) {
			set = new Set();
			this.handlers.set(filter, set);
			if (this.client && this.connected) {
				this.client.subscribe(filter, { qos: 0 });
			}
		}
		set.add(handler);
		return () => {
			const current = this.handlers.get(filter);
			if (!current) {
				return;
			}
			current.delete(handler);
			if (!current.size) {
				this.handlers.delete(filter);
				if (this.client && this.connected) {
					this.client.unsubscribe(filter);
				}
			}
		};
	}

	/**
	 * Publish a message (QoS 0, not retained).
	 *
	 * @param {string} topic topic
	 * @param {string} payload payload
	 * @returns {Promise<void>}
	 */
	publish(topic, payload) {
		return new Promise((resolve, reject) => {
			if (this.broker) {
				this.broker.publish(
					{ cmd: 'publish', topic, payload: Buffer.from(payload, 'utf8'), qos: 0, retain: false, dup: false },
					err => (err ? reject(err) : resolve()),
				);
				return;
			}
			if (!this.client || !this.connected) {
				reject(new Error('not connected to the MQTT broker'));
				return;
			}
			this.client.publish(topic, payload, { qos: 0, retain: false }, err => (err ? reject(err) : resolve()));
		});
	}

	/** Disconnect, or stop the broker. */
	async stop() {
		this.stopped = true;
		this.handlers.clear();
		if (this.client) {
			const client = this.client;
			this.client = null;
			await new Promise(resolve => client.end(true, {}, () => resolve(undefined)));
		}
		// The broker first: it closes the clocks' connections, which the server would wait for.
		if (this.broker) {
			const broker = this.broker;
			this.broker = null;
			await new Promise(resolve => broker.close(() => resolve(undefined)));
		}
		if (this.server) {
			const server = this.server;
			this.server = null;
			await new Promise(resolve => server.close(() => resolve(undefined)));
		}
		this.connected = false;
	}
}

module.exports = { MqttTransport, topicMatches };
