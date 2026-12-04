// The state selection dialog of the ioBroker admin (DialogSelectID of @iobroker/gui-components),
// for the studio tab, which is no React app. Built into admin/studio/select-id/ and loaded only
// when the dialog is opened for the first time.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider, StyledEngineProvider } from '@mui/material/styles';
import { AdminConnection, DialogSelectID, I18n, Theme, dictionary } from '@iobroker/gui-components';

let connection = null;
let root = null;
let host = null;

/** One connection to the admin for all dialogs, ready before the first one opens. */
function connect() {
	if (!connection) {
		connection = new Promise((resolve, reject) => {
			const socket = new AdminConnection({
				name: 'awtrix-studio-select-id',
				doNotLoadAllObjects: true,
				onReady: () => resolve(socket),
				onError: (err) => reject(err instanceof Error ? err : new Error(String(err))),
			});
		});
		connection.catch(() => {
			connection = null;
		});
	}
	return connection;
}

/**
 * Open the dialog.
 *
 * @param {object} options what to show
 * @param {string} [options.selected] the id selected now
 * @param {string} [options.themeName] the admin's theme (light, dark, blue, colored…)
 * @param {string} [options.language] ioBroker's language
 * @returns {Promise<string|null>} the id picked, or null when cancelled
 */
export async function openSelectId({ selected = '', themeName = 'light', language = 'en' } = {}) {
	const socket = await connect();
	I18n.setLanguage(/** @type {any} */ (language));
	I18n.extendTranslations(dictionary);
	const theme = Theme(/** @type {any} */ (themeName));
	if (!host) {
		host = document.createElement('div');
		host.id = 'awtrix-studio-select-id';
		document.body.append(host);
		root = createRoot(host);
	}
	return new Promise((resolve) => {
		const done = (id) => {
			root.render(null);
			resolve(id || null);
		};
		root.render(
			<StyledEngineProvider injectFirst>
				<ThemeProvider theme={theme}>
					<DialogSelectID
						key={Date.now()}
						imagePrefix="../.."
						dialogName="awtrix-studio"
						themeName={/** @type {any} */ (themeName)}
						themeType={theme.palette.mode}
						theme={theme}
						socket={socket}
						lang={/** @type {any} */ (language)}
						types="state"
						selected={selected}
						onClose={() => done(null)}
						onOk={(value) => done(Array.isArray(value) ? value[0] : value)}
					/>
				</ThemeProvider>
			</StyledEngineProvider>,
		);
	});
}
