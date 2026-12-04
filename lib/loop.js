'use strict';

/*
 * The order of the clock's app loop, kept as a list of app names.
 * Ported from Awtrix Studio for Home Assistant (loop.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const MAX_LOOP = 64;
const MAX_APP_NAME = 64;

/**
 * True for a name that can be sent back to the clock.
 *
 * @param {any} value the name
 * @returns {boolean} valid
 */
function validName(value) {
	return (
		typeof value === 'string' &&
		value.length > 0 &&
		value.length <= MAX_APP_NAME &&
		[...value].every(ch => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
	);
}

/**
 * A stored or submitted order without duplicates or bad names.
 *
 * @param {any} order the order
 * @returns {string[]} the clean order
 */
function cleanOrder(order) {
	if (!Array.isArray(order)) {
		return [];
	}
	const seen = new Set();
	const clean = [];
	for (const name of order.slice(0, MAX_LOOP)) {
		if (validName(name) && !seen.has(name)) {
			seen.add(name);
			clean.push(name);
		}
	}
	return clean;
}

/**
 * The loop rearranged to follow `order`.
 *
 * Apps of the order that are not in the loop are skipped, or kept in their place with `keepAbsent`
 * (for a clock that reserves a place for apps that come later). Apps in the loop that the order does
 * not know keep their place after the app they currently follow.
 *
 * @param {string[]} current the loop as read from the clock
 * @param {string[]} order the wanted order
 * @param {{keepAbsent?: boolean}} [options] options
 * @returns {string[]} the loop
 */
function desiredLoop(current, order, options = {}) {
	const present = new Set(options.keepAbsent ? [...current, ...order] : current);
	const result = order.filter(name => present.has(name));
	const placed = new Set(result);
	current.forEach((name, index) => {
		if (placed.has(name)) {
			return;
		}
		let position = 0;
		for (let i = index - 1; i >= 0; i--) {
			if (placed.has(current[i])) {
				position = result.indexOf(current[i]) + 1;
				break;
			}
		}
		result.splice(position, 0, name);
		placed.add(name);
	});
	return result;
}

module.exports = { MAX_LOOP, MAX_APP_NAME, validName, cleanOrder, desiredLoop };
