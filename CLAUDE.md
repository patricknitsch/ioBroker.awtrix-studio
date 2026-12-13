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
| `npm run lint`             | ESLint + Prettier (tabs, see `prettier.config.mjs`); must have 0 errors. Never run `--fix` with `jsdoc/check-tag-names` typed: it strips `@typedef` |
| `npm run check`            | TypeScript check of the JS code (`checkJs`, `tsconfig.check.json`); must be clean                                                                   |
| `npm run test:integration` | starts the adapter in a test js-controller (slow, CI runs it)                                                                                       |

CI (`.github/workflows/test-and-release.yml`) runs check-and-lint and the adapter tests on Node 22/24/26 under Linux, macOS and Windows; `deploy` publishes to npm on version tags.

New behaviour or a fix needs a unit test next to the module (`lib/<module>.test.js`).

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
| `lib/credentials.js`                                                                                        | Logins typed in the settings or picked from the ioBroker credential storage                                            |
| `admin/tab.html`, `admin/studio/`                                                                           | Studio tab: the HA panel (plain web component) and `bridge.js`, which offers the `hass` API on top of the admin socket |
| `src-tab/`                                                                                                  | Source of the state picker of the tab (see [Studio tab build](#studio-tab-build))                                      |
| `admin/jsonConfig.json`                                                                                     | Instance settings                                                                                                      |
| `io-package.json`                                                                                           | Adapter metadata, default config                                                                                       |
| `.iobroker-bot.json`                                                                                        | Repository checker findings that are ignored on purpose (W1074: the credential fields hold ids, not secrets)           |

## Git and PRs

- Branch from the current `main`. Never commit to `main` directly. Work on a feature branch (`feat/…`, `fix/…`, `chore/…`, `docs/…`).
- When the work is done and all checks pass, push the branch and **open the PR automatically**, without asking first.
- PR title: short and fitting, **at most two words**, e.g. `Display Helper`, `Image Library`, `Settle Fix`.
- PR description: summary and test plan; use `Refers to #<issue>`, never a closing keyword.
- One topic per PR. Describe in the PR what changed, why, and how it was tested, including whether it was tested on a real clock.
- Keep commit messages descriptive, in English, imperative mood.
- Push only after the checks above are green.
