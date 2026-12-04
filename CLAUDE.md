# CLAUDE.md

Guidelines for working on **ioBroker.awtrix-studio**, an ioBroker adapter for clocks running AWTRIX NG (Ulanzi TC001, TC002), over MQTT. It is a port of [Awtrix Studio for Home Assistant](https://github.com/3615nulsi/ha-awtrix-studio) (MIT). When porting a change from it, name the HA version and file in comments and the PR.

## Project layout

| Path | Purpose |
|---|---|
| `main.js` | Adapter lifecycle (`onReady`, `onUnload`, `onStateChange`, `onMessage`), clock objects and states, wiring |
| `lib/mqttTransport.js` | MQTT as a client (`mqtt`) or as an own broker (`aedes`), same API for both |
| `lib/driver.js` | AWTRIX NG topics and parsers (HA: `drivers.py`) |
| `lib/clockManager.js` | One clock: its items, screen mirror, loop order, clock messages (HA: `manager.py`) |
| `lib/liveApp.js` | Renders, cycles and publishes one app or indicator (HA: `live_app.py`) |
| `lib/notifications.js` | Notification rules (HA: `notifications.py`) |
| `lib/templateEngine.js` | JavaScript templates in a `node:vm` context, helpers, dependency tracking |
| `lib/stateCache.js` | The states templates read, subscribed while watched |
| `lib/simpleTemplates.js` | Simple mode → template source (HA: `templates.py`) |
| `lib/validation.js`, `lib/display.js`, `lib/gradients.js`, `lib/pages.js`, `lib/loop.js`, `lib/transfer.js` | Ports of the HA modules of the same name |
| `lib/icons.js`, `lib/images.js`, `lib/clockFiles.js` | LaMetric icons, image conversion (pure JS), the clock's web server |
| `lib/itemStore.js` | Items shared by the clocks: channel objects `items.<folder>.<name>` (`native.awtrixStudio`: kind, data, clocks), per-clock `enabled` switches, the one-time move from per-clock items |
| `lib/imageStore.js` | Image library: GIFs/JPEGs in the instance's file storage (`images/<name>.gif`), in memory for the template helper `image(name)` |
| `lib/studioApi.js` | sendTo commands of the studio tab (HA: `websocket.py`) |
| `lib/help.js` | Answer of the message `help` for AI agents (MCP, pi-agent); `lib/help.test.js` checks it lists every command |
| `lib/credentials.js` | Logins typed in the settings or picked from the ioBroker credential storage |
| `admin/tab.html`, `admin/studio/` | Studio tab: the HA panel (plain web component) and `bridge.js`, which offers the `hass` API on top of the admin socket |
| `src-tab/` | Source of `admin/studio/select-id/select-id.js`: the admin's `DialogSelectID` (React, `@iobroker/gui-components`) for the tab, loaded on demand. Rebuild with `npm run build:tab` and commit the result |
| `admin/jsonConfig.json`, `admin/i18n/*.json` | Instance settings and translations |
| `docs/en/README.md`, `docs/de/README.md` | User documentation |

## Rules

- Timers: only `adapter.setTimeout`/`setInterval` (passed in as `timers`); clear everything in `onUnload`.
- No state writes while rendering or publishing apps: nothing an app does may end up in the history.
- Everything from the tab or an import goes through `lib/validation.js`; user text reaches generated templates only as JSON literals.
- Templates never get objects of the adapter's realm (see the prelude in `lib/templateEngine.js`).
- Code, comments, logs and commits in English; tab strings in `admin/studio/i18n.js` (English) and `admin/studio/i18n-iobroker.js` (ioBroker wording, German).
- A new sendTo command or state goes into `lib/help.js` too.
- Every new module or fix gets a `lib/<module>.test.js` (mocha + chai, no network; fakes in `test/helpers.js`).

## Checks

```bash
npm run lint    # must have 0 errors (never run --fix with jsdoc/check-tag-names typed: it strips @typedef)
npm run check   # tsc, must be clean
npm test        # unit + package tests
```

## Documentation

Every user-visible change: an entry under `### **WORK IN PROGRESS**` in README.md (`- (patricknitsch) …`), and docs in both languages.
