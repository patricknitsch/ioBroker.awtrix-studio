'use strict';

/*
 * The answer of the message "help": what the instance answers, written for AI agents (ioBroker.mcp with
 * send_to, ioBroker.pi-agent) and for script authors, so that they read it instead of guessing the format.
 * Keep it in sync with onMessage in main.ts and lib/studioApi.js: lib/help.test.js checks the commands.
 */

/** Every command the instance answers; write = the command changes something. */
const COMMANDS = [
	{ command: 'help', write: false },
	{ command: 'notify', write: true },
	{ command: 'discover', write: false },
	{ command: 'getHealth', write: false },
	{ command: 'getStateUsages', write: false },
	{ command: 'getDisplays', write: false },
	// The studio tab's own commands.
	{ command: 'clocks', write: false },
	{ command: 'snapshot', write: false },
	{ command: 'screen', write: false },
	{ command: 'display', write: false },
	{ command: 'preview', write: false },
	{ command: 'save', write: true },
	{ command: 'notification/save', write: true },
	{ command: 'notification/test', write: true },
	{ command: 'delete', write: true },
	{ command: 'assign', write: true },
	{ command: 'enable', write: true },
	{ command: 'test', write: true },
	{ command: 'show', write: true },
	{ command: 'navigate', write: true },
	{ command: 'republish', write: true },
	{ command: 'loop', write: false },
	{ command: 'order', write: true },
	{ command: 'export', write: false },
	{ command: 'import', write: true },
	{ command: 'icons/search', write: false },
	{ command: 'icons/get', write: false },
	{ command: 'icons/clock', write: false },
	{ command: 'images/list', write: false },
	{ command: 'images/get', write: false },
	{ command: 'images/save', write: true },
	{ command: 'images/delete', write: true },
	{ command: 'states/index', write: false },
	{ command: 'states/get', write: false },
	{ command: 'helpers', write: false },
];

const HELP = `ioBroker.awtrix-studio: shows apps, indicators and notifications on pixel clocks running AWTRIX NG
(Ulanzi TC001 with 32 x 8 LEDs, TC002 with 52 x 16) over MQTT. Each clock is the device
awtrix-studio.0.<clock>, where <clock> is the clock's MQTT prefix with every character other than letters,
digits, - and _ replaced by _. Apps, indicators and notifications are made by the user in the "Awtrix Studio"
tab of the admin; an agent shows things with the messages and states below, it does not create apps.
Apps, indicators and notifications are shared by the clocks: each is kept once (awtrix-studio.0.items.*)
with the list of clocks it runs on, and every clock it runs on has its own switch for it.

Commands (sendTo awtrix-studio.0):
- help {}: this text: {help, commands}.
- notify {clock?, text, icon?, textColor?, durationMs?, hold?, repeat?, sound?, name?, ...}: shows a
  notification now, written in AWTRIX NG's JSON (https://blueforcer.github.io/awtrix-ng/). clock is the MQTT
  prefix or the name of the clock (it may be left out when there is only one clock). text is a string, or a
  list of {text, color} fragments. icon is a LaMetric icon number as a string (e.g. "2355"). textColor is
  "#RRGGBB". durationMs defaults to the clock's setting. hold true keeps it until it is dismissed: give it a
  name then, and dismiss it by writing true to awtrix-studio.0.<clock>.notifications.<name>.dismiss only if
  that notification exists there; otherwise do not use hold. Answer: {result: true} or {error: "unknown
  clock"} / {error: "<why the clock or the size limit refused it>"}. A notification larger than 8187 bytes
  is refused.
- discover {}: the clocks seen on MQTT, for the settings: {result: [{prefix, ip, version, configured}], text}.
- getHealth {}: what is wrong in the instance, for admin's page "System health": a list of findings
  [{check, severity, lens, subject?, title, message, link?}] (MQTT not started, no clock, ignored clocks, template
  errors, apps a clock refuses); [] when all is well. It changes nothing.
- getStateUsages {ids?, lang?}: the states the apps, indicators and notifications use, for the column "Used in"
  of the objects tab (admin >= 8.3.28): {version: 1, usages: [{id, where, access, objectId, runtime?}]}; runtime
  marks states a template read on a clock.
  configured false: the clock is not in the instance settings yet; its prefix is what the user enters there.
- getDisplays {}: the clocks as options of the web component "AWTRIX display": [{value: <clock>, label: name}].
- display {clock?}: what the display of a clock shows now: {result: {name, online, width, height, pixels}}. clock is
  <clock> (left out: the first clock). pixels are the colors (0xRRGGBB) row by row, null until the clock sent its
  screen: ask again after a second.
- clocks, snapshot, screen, preview, save, notification/save, notification/test, delete, assign, enable, test,
  show, navigate, republish, loop, order, export, import, icons/search, icons/get, icons/clock, states/index,
  states/get, helpers: the studio tab, not for agents. Their answer is {result} or {error: {code, message}}.
- images/list: the image library, [{name, type (gif|jpg), size, width, height, animated}]. images/get {name}:
  one image with its data URI (uri). images/save {name, data} stores a GIF or JPEG (data URI or Base64, at most
  48 KB; name: letters, digits, - and _, up to 32), images/save {lametric: <icon id>, name?} takes an icon
  of the LaMetric gallery (name defaults to lametric_<id>); both render the apps again; images/delete {name}. Templates
  use an image with image('name') (a data URI, null if there is none), e.g. {icon: image('xmas_tree')}. The
  files are in the ioBroker file storage: awtrix-studio.0/images/<name>.gif.
  display() returns {width, height} of the clock the template renders for (32 x 8 until the clock reports it), so one
  shared app can draw for 32 x 8 and 64 x 8 clocks: const wide = display().width >= 64.

States (awtrix-studio.0.<clock>.*):
- info.online (the clock is connected), info.unreachable (its inverse), info.currentApp (the app on screen),
  info.ip, info.firmware.
- control.next, control.previous: write true to go to the next or previous app; control.republish: send
  every app again; control.switchApp: write an app name to show it now (see info.currentApp and
  apps.<name>); control.notify: write AWTRIX NG notification JSON or a plain text, like the message notify.
- apps.<name>.enabled, indicators.<name>.enabled: switch an app or a colored indicator on or off on this clock
  (off takes it off the clock). notifications.<name>.enabled switches a notification rule; .send shows it now;
  .dismiss takes it off. Only the items that run on the clock are there.
- awtrix-studio.0.items.apps.<name>, items.indicators.<name>, items.notifications.<name> (channels): the
  settings in native.awtrixStudio = {kind, data, clocks}; clocks is "*" (every clock) or a list of <clock>.
  Read only: they are changed in the tab.
- info.connection of the instance: MQTT is connected (or the adapter's own broker runs).
Write the states with ack false; the adapter confirms with ack true.

How to talk to the user:
- Name a clock by its name (the common.name of awtrix-studio.0.<clock>), not by its prefix; if there are
  several, ask which.
- Keep notifications short: a 32 x 8 clock shows about 6 characters at a time and scrolls the rest.
- Switching an app off, and notifications with hold or sound, only on the user's request.`;

module.exports = { COMMANDS, HELP };
