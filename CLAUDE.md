# CLAUDE.md

Guide for Claude Code in this repository: ioBroker adapter `awtrix-studio`. It designs and runs apps, indicators and notifications on clocks with AWTRIX NG (Ulanzi TC001, TC002, 64x8 builds) over MQTT, with a studio tab (editor, live preview, JavaScript templates). It is a port of [Awtrix Studio for Home Assistant](https://github.com/3615nulsi/ha-awtrix-studio) (MIT). When porting a change from it, name the HA version and file in comments and the PR.

The maintainer writes in German. Answer in German.

## General instructions

- Minimize all code changes. Do not beautify code and do not perform optimizations unless technically required or explicitly requested.
- Do not use any commit remark (like `closes`, `fixes`, `resolves`, …) that causes issues to be closed automatically. Simply use `refers to #<issue>`. This applies to commit messages and PR descriptions.
- Always add a changelog entry to `README.md` below the header `### **WORK IN PROGRESS**` (see [Changelog](#changelog-work-in-progress)). Add the header if it does not exist yet. The entry describes the change in a short, user-oriented form, without technical details.
- Always check whether a PR is already merged before adding changes to an existing PR. If it is merged, create a new PR (new branch from the current `main`).
- Code, comments, logs and commits in English.

## Changelog (Work in Progress)

In `README.md`, section `## Changelog`, the newest block is:

```markdown
### **WORK IN PROGRESS**

- (patricknitsch) Short user-oriented description (refers to #123)
```

- Format: `- (patricknitsch) <text>`. Add new lines at the end of the block.
- Keep the commented placeholder `<!-- ... ### **WORK IN PROGRESS** -->` above it; the release script needs it.
- Do not touch `io-package.json` → `common.news`; `npm run release` creates it from the changelog.
- Older entries move to `CHANGELOG_OLD.md`; the README links it at the end of the changelog.

## Checks before every push

Run from the repository root:

| Command                    | What it checks                                                                                                                                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run test:js`          | unit tests (`lib/*.test.js`, mocha + chai, no network; fakes in `test/helpers.js`)                                                                  |
| `npm run test:package`     | `package.json` / `io-package.json` and the i18n files are valid                                                                                     |
| `npm test`                 | both of the above                                                                                                                                   |
| `npm run lint`             | Oxlint + Oxfmt (tabs, see `oxfmt.config.mts`); must have 0 errors. `npm run format` formats the code                                                |
| `npm run check`            | TypeScript check of the JS code (`checkJs`, `tsconfig.check.json`); must be clean                                                                   |
| `npm run test:integration` | starts the adapter in a test js-controller (slow, CI runs it)                                                                                       |

CI (`.github/workflows/test-and-release.yml`) runs check-and-lint and the adapter tests on Node 22/24/26 under Linux, macOS and Windows; `deploy` publishes to npm on version tags.

CI runs the unit tests through the script `test:unit` (the name the ioBroker test action looks for; it calls `test:js`). Don't remove it: the action skips missing scripts silently.

- Oxlint, Oxfmt and TypeScript 7 come with `@iobroker/ox-config` (configs: `oxlint.config.mts`, `oxfmt.config.mts`). Don't add `typescript`, ESLint or Prettier as own dependencies.
- TypeScript 7 reads JSDoc strictly: `{object}` has no properties (use the real type, e.g. `ioBroker.Adapter`), a constant needs `typeof` (`keyof typeof COLORS`), a class from `require` needs `InstanceType<typeof StateCache>`.

New behaviour or a fix needs a unit test next to the module (`lib/<module>.test.js`).

### Definition of done

- Run the checks above yourself. Do not report success without running them, and report failures honestly.
- For bigger changes, also run the ioBroker repository checker in the project folder (needs network access):

```bash
npx @iobroker/repochecker https://github.com/patricknitsch/ioBroker.awtrix-studio --local
```

## Rules

- Timers: only `adapter.setTimeout`/`setInterval` (passed in as `timers`); clear everything in `onUnload`.
- No state writes while rendering or publishing apps: nothing an app does may end up in the history.
- Everything from the tab or an import goes through `lib/validation.js`; user text reaches generated templates only as JSON literals.
- Templates never get objects of the adapter's realm (see the prelude in `lib/templateEngine.js`). Helper names (`val`, `num`, `str`, `unit`, `name`, `ts`, `lc`, `is`, `exists`, `now`, `time`, `round`, `fixed`, `clamp`, `toNumber`, `isNumber`, `gradient`, `hex`, `rgb`, `image`, `display`) are parameters of the template function: a new helper must not clash with names templates commonly declare.
- A new template helper goes into `HELPERS` in `lib/templateEngine.js`, the helper table of both docs, `lib/help.js` and the `template_help` text in `admin/studio/i18n-iobroker.js`.
- A new sendTo command or state goes into `lib/help.js` too (`lib/help.test.js` checks it lists every command).
- Items (apps, indicators, notifications) are global: `items.<folder>.<name>` with `native.awtrixStudio = {kind, data, clocks}`, per-clock switch `<clock>.<folder>.<name>.enabled`. Names are unique per kind across all clocks.

## Studio tab build

The tab (`admin/tab.html`, `admin/studio/`) is plain JavaScript, no build. Only the state picker `admin/studio/select-id/select-id.js` is built from `src-tab/` (React, `@iobroker/gui-components`). After a change in `src-tab/src/**`:

```bash
npm run build:tab
```

- It uses `npm ci`, not `npm install`: `npm install` rewrites `src-tab/package-lock.json` and changes the build.
- Commit the result in `admin/studio/select-id/`.

## Translations

- Instance settings: `admin/i18n/<lang>.json` for all 11 languages: `en de ru pt nl fr it es pl uk zh-cn`. Add every new key to all 11 files. Append new keys at the end of the file, tab indent.
- Studio tab: `admin/studio/i18n.js` (English, from HA) and `admin/studio/i18n-iobroker.js` (ioBroker wording, English and German). Add new keys to both languages.
- Check that a key does not already exist before adding it; never change the text of an existing key in passing.
- `npm run translate` (translate-adapter) can fill missing languages of `admin/i18n`.

## Documentation

- User documentation: `docs/de/README.md` and `docs/en/README.md`. Always change both.
- `README.md` holds the overview and the changelog.

## Code map

| Path                                                                                                        | Purpose                                                                                                                |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `main.js`                                                                                                   | Adapter lifecycle (`onReady`, `onUnload`, `onStateChange`, `onMessage`), clock objects and states, wiring              |
| `lib/mqttTransport.js`                                                                                      | MQTT as a client (`mqtt`) or as an own broker (`aedes`), same API for both                                             |
| `lib/driver.js`                                                                                             | AWTRIX NG topics and parsers (HA: `drivers.py`)                                                                        |
| `lib/clockManager.js`                                                                                       | One clock: its items, screen mirror, display size, loop order, clock messages (HA: `manager.py`)                       |
| `lib/liveApp.js`                                                                                            | Renders, cycles and publishes one app or indicator (HA: `live_app.py`)                                                 |
| `lib/notifications.js`                                                                                      | Notification rules, rendered `SETTLE_MS` after the trigger (HA: `notifications.py`)                                    |
| `lib/templateEngine.js`                                                                                     | JavaScript templates in a `node:vm` context, helpers, dependency tracking                                              |
| `lib/stateCache.js`                                                                                         | The states templates read, subscribed while watched                                                                    |
| `lib/simpleTemplates.js`                                                                                    | Simple mode → template source (HA: `templates.py`)                                                                     |
| `lib/validation.js`, `lib/display.js`, `lib/gradients.js`, `lib/pages.js`, `lib/loop.js`, `lib/transfer.js` | Ports of the HA modules of the same name                                                                               |
| `lib/icons.js`, `lib/images.js`, `lib/clockFiles.js`                                                        | LaMetric icons, image conversion (pure JS), the clock's web server                                                     |
| `lib/itemStore.js`                                                                                          | Items shared by the clocks, per-clock switches, the one-time move from per-clock items                                 |
| `lib/imageStore.js`                                                                                         | Image library: GIFs/JPEGs in the instance's file storage (`images/<name>.gif`), template helper `image(name)`          |
| `lib/studioApi.js`                                                                                          | sendTo commands of the studio tab (HA: `websocket.py`)                                                                 |
| `lib/help.js`                                                                                               | Answer to the message `help` for AI agents (MCP, pi-agent)                                                             |
| `lib/stateUsages.js`                                                                                        | Answer to `getStateUsages` (admin >= 8.3.28 column "Used in"): picked states and states templates read                 |
| `lib/stateUsagesCollector.js`                                                                               | `getStateUsages` while the instance is stopped (`common.stateUsagesCollector`): picked states of the stored items      |
| `lib/health.js`                                                                                             | Answer to `getHealth` (admin system health): conditions only the instance knows, from `healthStatus()` in `main.js`    |
| `lib/deviceManagement.js`                                                                                   | Cards of the device manager (`@iobroker/dm-utils`, messages `dm:*`), one per clock with the web component              |
| `lib/credentials.js`                                                                                        | Logins typed in the settings or picked from the ioBroker credential storage                                            |
| `admin/tab.html`, `admin/studio/`                                                                           | Studio tab: the HA panel (plain web component) and `bridge.js`, which offers the `hass` API on top of the admin socket |
| `admin/webcomponents/`                                                                                      | Web component `awtrix-studio-display` (vis-2, devices, device manager), plain JavaScript, draws with `admin/studio/matrix.js`. Listed in `common.webComponents` as a plain path: the io-package schema does not know `autoHeight` in the short form yet |
| `src-tab/`                                                                                                  | Source of the state picker of the tab (see [Studio tab build](#studio-tab-build))                                      |
| `admin/jsonConfig.json`                                                                                     | Instance settings                                                                                                      |
| `io-package.json`                                                                                           | Adapter metadata, default config                                                                                       |

## ioBroker rules

ioBroker changes faster than your training data: where this file contradicts what you remember, this file wins. When you are not sure, read the linked documentation (see [References](#references)) instead of guessing. Keep this file up to date when the project structure changes.

### Never without an explicit request of the user

- Create a release, change the version, edit `common.news`, create git tags or publish to npm. npm versions cannot be reused.
- Rename the adapter or change `common.name`. The name cannot be changed after the first release.
- Add the adapter to the ioBroker repositories (latest/stable), post in the forum, or open or comment on issues. Pull requests follow [Git and PRs](#git-and-prs).
- Weaken checks to make them pass: no new `eslint-disable`, `@ts-ignore` or `any` casts, no skipped tests, no changes of the CI workflow as a workaround. Fix the cause. Existing ones stay unless the task is about them.
- Commit secrets: no API keys, passwords, tokens or personal data in code, tests, fixtures, logs or commits.

### Names and language

- The README is in English too. Other languages only come from the translation files.
- Minimum Node.js version is 22 (`engines` in `package.json`). Do not use APIs that are newer.
- Object IDs: use stable IDs (serial numbers, device IDs), not display names that the user can change. A dot separates hierarchy levels and must not appear inside a part. Clean IDs built from external data with `name.replace(this.FORBIDDEN_CHARS, '_')` and prefer `A-Za-z0-9-_`.

### io-package.json and package.json

- Keep `common.dependencies` (`js-controller`) and `common.globalDependencies` (`admin`) as `>=` versions. Never add `iobroker.js-controller` or `@iobroker/plugin-sentry` as npm dependencies.
- Every config option needs a default value in `native`. Passwords, tokens and API keys go into **both** `encryptedNative` and `protectedNative`; js-controller decrypts them into `this.config` automatically.
- Keep `common.connectionType`, `common.dataSource` and `common.tier` correct when the adapter changes.
- Validate against the [io-package.json schema](https://raw.githubusercontent.com/ioBroker/ioBroker.js-controller/master/schemas/io-package.json).

### Objects and states

- Structure: `device` > `channel` > `state`, `folder` for other grouping. Create the parent objects before their children. A state is always a leaf, never a parent.
- In new code, create objects with `setObjectNotExistsAsync()` and change parts of them with `extendObjectAsync()`. Do not use `setObject()` on existing objects: it overwrites what the user configured (custom settings, history, names). `createState()`, `createChannel()` and `createDevice()` are deprecated.
- Every state needs `common.name`, `common.type`, `common.role`, `common.read` and `common.write`, plus `unit`, `min`, `max` and `states` where they apply.
- Use the most specific [state role](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/stateroles.md), never the generic `state` when a specific role exists. `value.*`, `indicator.*` and `sensor.*` are read-only (`write: false`); `level.*` and `switch.*` are writable; `button` is write-only (`read: false`).
- `ack`: values from the device or service are written with `ack: true`. A change with `ack: false` is a command from the user or a script: react only to it, send the command, then write the confirmed value with `ack: true`. Never write commands with `ack: true`.
- Write a state only when its value changed, e.g. with `setStateChangedAsync()`.
- Keep `info.connection` (role `indicator.connected`, in `instanceObjects`) up to date.
- Delete the adapter's own objects that no longer exist on the device or service (`delObjectAsync(id, { recursive: true })`).
- See the [object schema](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/objectsschema.md) for all object types and their properties.

### Adapter code

- Talk to ioBroker only through the adapter object of `@iobroker/adapter-core`: no direct access to the databases or to the files of the ioBroker installation.
- `onUnload(callback)` must stop all timers, close all connections, sockets and servers, and call `callback()` in every case (`try`/`finally`). It must finish quickly.
- Never call `process.exit()`, use `this.terminate()`.
- Use `async`/`await`. No synchronous file or network I/O while the adapter runs. Handle every rejected promise: unhandled rejections crash the adapter.
- Logging: `info` only for important events (start, connected, disconnected), details with `debug`. An error message says what failed and what the user can do. Never log passwords or tokens, not even with `debug`. Do not repeat the same error in every polling cycle.
- Polling: never more often than the data changes, the interval comes from the config with a sensible minimum. Schedule the next poll with `this.setTimeout()` after the current one has finished, so requests cannot pile up. Back off on errors and respect the rate limits of the API.
- HTTP requests: new code uses the built-in `fetch()`. Never use the deprecated `request` package.
- Files: store data in `utils.getAbsoluteInstanceDataDir(this)` or in the ioBroker file storage (`this.writeFileAsync()`). Never write into the adapter's own directory, it is replaced on every update.
- Messages (`common.messagebox`): answer with `this.sendTo(obj.from, obj.command, result, obj.callback)` and keep the [`help` message for AI agents](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterhelp.md) (`lib/help.js`) up to date.

### Dependencies

- Keep dependencies few and maintained, prefer Node.js built-ins. Runtime packages go into `dependencies`, everything else into `devDependencies`.
- Add packages with `npm install <package>` so `package-lock.json` stays in sync, and commit both files.
- Do not upgrade major versions of `@iobroker/*` packages, TypeScript or Oxlint / Oxfmt as a side effect of another task.

### README

- `README.md` is in English: what the adapter does, which devices or services it supports, the configuration and the most important states. Do not explain how to install from npm or GitHub; users install adapters through admin.
- Keep `## Changelog` and `## License` as the last sections.

### Typical mistakes of AI agents in ioBroker adapters

- Writing `io-package.json`, the CI workflow or the Oxlint configuration from memory instead of keeping the existing files.
- `role: 'state'` everywhere, states without `type`, `read` or `write`, states created below other states, missing parent objects.
- Ignoring `ack`, or writing commands with `ack: true`.
- `setObject()` on every start, which deletes the user's settings of the object.
- Global `setTimeout()`/`setInterval()` that keep running after the adapter stopped, `process.exit()`.
- Passwords in plain text in `native` or in the log.
- A settings page in HTML when jsonConfig is used, languages hard-coded in the UI.
- Logging every polling cycle with `info`.
- A missing or outdated `info.connection`.
- Unsanitized object IDs from external data.
- Inventing APIs of js-controller, admin or `@iobroker/*` packages instead of looking them up.

### References

- Adapter development: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterdev.md
- Best practices: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/bestpractices.md
- State roles: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/stateroles.md
- Object schema: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/objectsschema.md
- jsonConfig: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterjsonconfig.md
- `help` message for AI agents: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterhelp.md
- Review checklist for new adapters: https://github.com/ioBroker/ioBroker.repositories/blob/master/REVIEW_CHECKLIST.md
- Repository checker: https://github.com/ioBroker/ioBroker.repochecker
- Testing: https://github.com/ioBroker/testing
- Dev server: https://github.com/ioBroker/dev-server
- Release script: https://github.com/AlCalzone/release-script

## Git and PRs

- Branch from the current `main`. Never commit to `main` directly. Work on a feature branch (`feat/…`, `fix/…`, `chore/…`, `docs/…`).
- When the work is done and all checks pass, push the branch and **open the PR automatically**, without asking first.
- PR title: short and fitting, **at most two words**, e.g. `Display Helper`, `Image Library`, `Settle Fix`.
- PR description: summary and test plan; use `Refers to #<issue>`, never a closing keyword.
- One topic per PR. Describe in the PR what changed, why, and how it was tested, including whether it was tested on a real clock.
- Keep commit messages descriptive, in English, imperative mood.
- Push only after the checks above are green.
