'use strict';

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const { COMMANDS, HELP } = require('./help');

/** @returns {string[]} the commands main.js and the studio API answer */
function handledCommands() {
	const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
	const own = [...main.matchAll(/obj\.command === '([^']+)'/g)].map(m => m[1]);
	const api = fs.readFileSync(path.join(__dirname, 'studioApi.js'), 'utf8');
	const start = api.indexOf('const commands = {');
	const block = api.slice(start, api.indexOf('};', start));
	const studio = [...block.matchAll(/^\t{3}'?([a-z/]+)'?:/gm)].map(m => m[1]);
	return [...new Set([...own, ...studio])];
}

describe('help', () => {
	it('lists exactly the commands the instance answers, each once', () => {
		const listed = COMMANDS.map(c => c.command);
		expect(new Set(listed).size).to.equal(listed.length);
		expect([...listed].sort()).to.deep.equal(handledCommands().sort());
	});

	it('names every command and state an agent needs', () => {
		for (const word of ['notify', 'discover', 'control.switchApp', 'apps.<name>.enabled', 'info.currentApp', 'info.unreachable']) {
			expect(HELP).to.include(word);
		}
	});

	it('is declared in io-package.json', () => {
		const io = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'io-package.json'), 'utf8'));
		expect(io.common.supportedMessages.help).to.equal(true);
		expect(io.common.messagebox).to.equal(true);
	});
});
