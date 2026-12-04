// ioBroker eslint template configuration file for js and ts files
// Please note that esm or react based modules need additional modules loaded.
import config from '@iobroker/eslint-config';

export default [
	...config,
	{
		// specify files to exclude from linting here
		ignores: [
			'.dev-server/',
			'src-tab/',
			'.vscode/',
			'**/*.test.js',
			'test/**/*.js',
			'*.config.mjs',
			'build',
			'dist',
			// The studio tab: the panel of Awtrix Studio for Home Assistant (MIT), ported with its own style.
			'admin/studio/**',
			'**/adapter-config.d.ts',
			'widgets/**/*.js'
		],
	},
	{
		// you may disable some 'jsdoc' warnings - but using jsdoc is highly recommended
		// as this improves maintainability. jsdoc warnings will not block build process.
		rules: {
			// Plain JavaScript checked by TypeScript: @type and @typedef carry the types.
			'jsdoc/check-tag-names': ['warn', { typed: false }],
			// 'jsdoc/require-jsdoc': 'off',
			// 'jsdoc/require-param': 'off',
			// 'jsdoc/require-param-description': 'off',
			// 'jsdoc/require-returns-description': 'off',
			// 'jsdoc/require-returns-check': 'off',
		},
	},
];