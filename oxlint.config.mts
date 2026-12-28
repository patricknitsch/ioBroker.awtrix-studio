// ioBroker oxlint configuration, see https://github.com/ioBroker/ox-config
import config from '@iobroker/ox-config';

export default {
	...config,
	// files to exclude from linting
	ignorePatterns: [
		...(config.ignorePatterns ?? []),
		'.dev-server/',
		'src-tab/',
		'.vscode/',
		'**/*.test.js',
		'test/',
		'*.config.mts',
		'admin/',
		'**/adapter-config.d.ts',
	],
};
