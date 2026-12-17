'use strict';

/*
 * Answer to the message `getHealth` of admin (page "System health", common.supportedMessages.health): what only
 * this adapter knows is wrong, as a list of findings.
 *
 * A finding is a condition, not an event: it is in the answer as long as it is true. The answer is built from
 * what the instance already knows; it sends nothing to the clocks. A clock that is offline is not reported here:
 * admin sees `info.connection` itself.
 *
 * See https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterhealth.md
 */

const COMMAND = 'getHealth';

/** Link that opens the studio tab. */
const TAB = '#tab-awtrix-studio';

/**
 * @param {unknown} text a name or an error
 * @param {number} max at most this many characters
 * @returns {string} the text, short enough for a message of at most 500 characters
 */
function short(text, max) {
	const s = String(text);
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * @typedef {object} HealthStatus
 * @property {boolean} [mqttStartFailed] the MQTT client or broker could not be started
 * @property {boolean} [noClock] no clock is set up
 * @property {string[]} [ignoredPrefixes] MQTT prefixes of the settings that were ignored
 * @property {{name: string, clocks: string[], error: string}[]} [templateErrors] enabled items whose template fails
 * @property {{clock: string, items: {name: string, error: string}[]}[]} [refusals] what a clock refused, per clock
 */

/**
 * @typedef {object} HealthFinding
 * @property {string} check kind, never changed between versions
 * @property {string} severity error, warning or info
 * @property {string} lens area of the score
 * @property {string} [subject] what it is about; without: the instance
 * @property {Record<string, string>} title heading of all findings of a kind
 * @property {Record<string, string>} message the finding
 * @property {string} [link] opens the place to fix it
 */

/**
 * The findings, in the shape of `ioBroker.HealthFinding`. Findings about the whole instance come first: admin
 * takes at most 20 findings of an instance.
 *
 * @param {HealthStatus|undefined} status what the instance knows
 * @returns {HealthFinding[]} the findings; empty when all is well
 */
function collectHealth(status) {
	/** @type {HealthFinding[]} */
	const findings = [];
	if (!status) {
		return findings;
	}
	if (status.mqttStartFailed) {
		findings.push({
			check: 'mqttStartFailed',
			severity: 'error',
			lens: 'running',
			title: { en: 'MQTT not started', de: 'MQTT nicht gestartet' },
			message: {
				en: 'The MQTT client or broker could not be started, so no clock is reached. The reason is in the log; check the MQTT settings of the instance.',
				de: 'Der MQTT-Client oder -Broker ließ sich nicht starten, deshalb wird keine Uhr erreicht. Der Grund steht im Log; bitte die MQTT-Einstellungen der Instanz prüfen.',
			},
		});
	}
	if (status.noClock) {
		findings.push({
			check: 'noClock',
			severity: 'warning',
			lens: 'config',
			title: { en: 'No clock set up', de: 'Keine Uhr eingerichtet' },
			message: {
				en: 'No clock is set up, so nothing is shown. Add the clock with its MQTT prefix in the instance settings.',
				de: 'Es ist keine Uhr eingerichtet, deshalb wird nichts angezeigt. Bitte die Uhr mit ihrem MQTT-Präfix in den Einstellungen der Instanz hinzufügen.',
			},
		});
	}
	for (const prefix of status.ignoredPrefixes || []) {
		findings.push({
			check: 'clockIgnored',
			severity: 'warning',
			lens: 'config',
			subject: short(prefix, 200),
			title: { en: 'Clocks ignored', de: 'Ignorierte Uhren' },
			message: {
				en: `The clock with the MQTT prefix "${short(prefix, 80)}" is ignored: the prefix is invalid or used twice. The reason is in the log; correct it in the instance settings.`,
				de: `Die Uhr mit dem MQTT-Präfix „${short(prefix, 80)}“ wird ignoriert: Das Präfix ist ungültig oder doppelt. Der Grund steht im Log; bitte in den Einstellungen der Instanz korrigieren.`,
			},
		});
	}
	for (const { name, clocks, error } of status.templateErrors || []) {
		const on = short(clocks.join(', '), 100);
		findings.push({
			check: 'templateError',
			severity: 'warning',
			lens: 'running',
			subject: short(name, 200),
			title: { en: 'Items with template errors', de: 'Elemente mit Fehlern in der Vorlage' },
			message: {
				en: `"${short(name, 60)}" cannot be rendered on ${on}: ${short(error, 200)}. Correct its template in the studio tab.`,
				de: `„${short(name, 60)}“ lässt sich auf ${on} nicht darstellen: ${short(error, 200)}. Bitte die Vorlage im Studio-Tab korrigieren.`,
			},
			link: TAB,
		});
	}
	for (const { clock, items } of status.refusals || []) {
		const list = short(items.map(i => `"${short(i.name, 40)}" (${short(i.error, 80)})`).join(', '), 300);
		findings.push({
			check: 'clockRefused',
			severity: 'warning',
			lens: 'devices',
			subject: short(clock, 200),
			title: { en: 'Clocks refusing apps', de: 'Uhren, die Apps ablehnen' },
			message: {
				en: `The clock refuses ${list}. Make the item smaller or check the clock's firmware.`,
				de: `Die Uhr lehnt ab: ${list}. Bitte das Element verkleinern oder die Firmware der Uhr prüfen.`,
			},
			link: TAB,
		});
	}
	return findings;
}

module.exports = { COMMAND, collectHealth };
