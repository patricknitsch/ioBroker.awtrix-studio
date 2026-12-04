'use strict';

/*
 * Turn a rendered template into AWTRIX pages.
 * Ported from Awtrix Studio for Home Assistant (pages.py), https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

/**
 * The template did not return an object or a list of objects.
 */
class InvalidPagesError extends Error {}

/**
 * @param {any} value any value
 * @returns {string} a short type name for messages
 */
function typeName(value) {
	if (value === null) {
		return 'null';
	}
	if (Array.isArray(value)) {
		return 'list';
	}
	return typeof value;
}

/**
 * The non-empty pages described by a template result.
 *
 * - an object is a single page;
 * - a list of objects is several pages;
 * - empty objects, an empty list, an empty string, null or undefined mean "no page";
 * - a string is read as JSON.
 *
 * @param {any} result what the template returned
 * @returns {Record<string, any>[]} the pages
 */
function parsePages(result) {
	if (result === null || result === undefined || result === false) {
		return [];
	}
	if (typeof result === 'string') {
		const text = result.trim();
		if (!text) {
			return [];
		}
		try {
			result = JSON.parse(text);
		} catch (err) {
			throw new InvalidPagesError(`not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	if (Array.isArray(result)) {
		const pages = [];
		result.forEach((item, index) => {
			if (item === null || typeof item !== 'object' || Array.isArray(item)) {
				throw new InvalidPagesError(`page ${index + 1} is a ${typeName(item)}, expected an object`);
			}
			if (Object.keys(item).length) {
				pages.push(item);
			}
		});
		return pages;
	}
	if (typeof result === 'object') {
		return Object.keys(result).length ? [result] : [];
	}
	throw new InvalidPagesError(`got a ${typeName(result)}, expected an object or a list of objects`);
}

/**
 * Serialize a page compactly.
 *
 * @param {Record<string, any>} page the page
 * @returns {string} JSON
 */
function serializePage(page) {
	return JSON.stringify(page);
}

module.exports = { InvalidPagesError, parsePages, serializePage };
