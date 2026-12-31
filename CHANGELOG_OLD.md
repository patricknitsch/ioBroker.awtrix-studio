# Older changes
## 0.0.3 (2026-12-04)

- (patricknitsch) Add NPM Release

## 0.0.2 (2026-12-04)

- (patricknitsch) Initial release: port of Awtrix Studio for Home Assistant to ioBroker, for AWTRIX NG over MQTT (client or own broker), with the studio tab, simple and JavaScript template apps, indicators, notifications, LaMetric icons, app order, export and import
- (patricknitsch) Logins for MQTT and the clocks' web page can come from the ioBroker credentials (System settings → Credentials)
- (patricknitsch) Message `help` for AI agents (MCP server, pi-agent), declared in `common.supportedMessages.help`
- (patricknitsch) Info log when the broker connects, clocks connect, come online or go offline, and for clocks seen on MQTT that are not set up
- (patricknitsch) Guide to the MQTT prefix in the settings, with the list of clocks seen on MQTT
- (patricknitsch) The studio tab follows the admin's theme (light, dark, blue, colored…), also when it is changed
- (patricknitsch) Tests on Node.js 22, 24 and 26
- (patricknitsch) Every state field of the studio tab has a button to pick an existing state: the admin's own selection dialog on laptops and desktops, a full-screen browser made for touch on phones
- (patricknitsch) Apps, indicators and notifications are kept once for all clocks: each runs on every clock or on the clocks chosen, with a switch per clock; items kept per clock are moved once at start
- (patricknitsch) Indicators have a name; two clocks can light different indicators at the same position
- (patricknitsch) Image library: GIFs and JPEGs kept once per instance (button Images in the studio tab), used in templates with `image('name')`, filled from files or the LaMetric gallery; the simulated preview draws inline icons
- (patricknitsch) A notification is rendered 500 ms after its trigger, so that states written in the same update (e.g. hass attributes after the state) are read
- (patricknitsch) Template helper `display()`: the screen of the clock rendering it (`{width, height}`), so one app can suit a 32 x 8 and a 64 x 8 clock; apps are rendered again when a clock reports its size
- (patricknitsch) New logo (from the awtrix-ng adapter)
