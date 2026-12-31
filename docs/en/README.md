# Awtrix Studio for ioBroker

Apps, indicators and notifications for clocks running [AWTRIX NG](https://blueforcer.github.io/awtrix-ng/), built in a tab of the admin and kept up to date by the adapter.

## Requirements

- js-controller 8.0.2 or newer, admin 8.4.0 or newer, Node.js 22 or newer
- A clock running **AWTRIX NG** (Ulanzi TC001 or TC002 flashed with NG, or a DIY clock), with MQTT switched on in its web page (**System → MQTT**)
- Either an MQTT broker the clock already uses, or none: the adapter can be the broker

## Setup

### MQTT tab

| Setting | Meaning |
|---|---|
| MQTT mode | **Client of an existing broker** (Mosquitto, the MQTT adapter…) or **Own broker**: the clocks connect to this adapter. |
| Broker address, Port, TLS | Client mode: where the broker is. |
| Listen on, Port | Own broker: where the adapter listens (default 1883). Point the clocks' MQTT settings to the ioBroker host and this port. |
| Login for MQTT | **Typed here** (user name and password below) or **From the ioBroker credentials**: a login kept once under System settings → Credentials (admin 7.9 or newer) and picked here. |
| User name, Password | Client: the login at the broker. Own broker: what the clocks must send (empty: no login). |

`info.connection` is green while the adapter is connected to the broker, or while its own broker runs.

### Clocks tab

One line per clock: a name, its **MQTT prefix** and whether it is active. The login of the clocks' web page (typed, or from the ioBroker credentials) is only needed when the page is protected: it is used to store animated icons on the clock and to set the order of the apps.

#### Finding the MQTT prefix

1. Open the clock's web page in a browser. The clock shows its IP address when it starts; your router lists it too.
2. Go to **System → MQTT** and switch MQTT on. Enter the broker:
   - client mode: the address, port and login of your broker (the same as in the MQTT tab);
   - own broker: the address of the ioBroker host, the port of the MQTT tab and, if set, its user name and password.
3. The field **Prefix** on that page is the MQTT prefix, for example `awtrix_1f1b94` (it may contain `/`). Enter it in the table, exactly as written there.
4. Save on the clock: it restarts and connects.

While the instance runs, the Clocks tab lists every AWTRIX NG clock it sees on MQTT, with its prefix, IP address and firmware, and whether it is set up already. A clock that is not in the table yet is also named once in the log (*Found an AWTRIX NG clock with the MQTT prefix …*).

## The studio tab

Open **Awtrix Studio** in the admin's menu. The top shows the clock's real screen, the app on screen, and buttons for the previous and next app. Below: the apps with a live thumbnail and a switch each, the three indicators, and the notifications.

### Shared by all clocks

Apps, indicators and notifications are kept **once for all clocks**. With more than one clock, every editor has a **Clocks** field: on every clock (the default, also clocks added later) or on the clocks ticked. A change applies to every clock it runs on; each of them still has its own on/off switch. On a clock, **From other clocks** lists the items that do not run there yet, with **Use on this clock**. Deleting an item deletes it on every clock.

Names are shared too: two clocks cannot have different apps of the same name.

When updating from 0.0.x, the items kept per clock are moved once: the same item on two clocks becomes one that runs on both; items of the same name that differ keep apart, the second with the clock's id added to its name (the log says which). The switches keep their ids and values.

### Simple apps

Pick a **state**, a label, an icon and colors; the preview updates while you type.

Every state field (app, line, icon, progress bar, indicator, notification) has a button to **pick an existing state**. On a laptop or desktop it opens the admin's own selection dialog, the one other adapters use. On a phone (tab narrower than 700 px) it opens a full-screen list made for touch: the states as a tree of their ids with their names and current values, and a search by id or name. A tap takes the state.

| Setting | What it does |
|---|---|
| State | The ioBroker state to show: type a part of its id or name, or open the state browser with the button next to the field. |
| Label, label color | Optional text before the value, optionally in its own color. |
| Decimals, unit | Round the value; show the unit of the state (`common.unit`) or a unit of your own. |
| Hide when the value is 0 | Handy for solar production at night. |
| Add a state | Up to five states on one line, each with its color; one without a value leaves the line. |
| Color according to the value | Fixed, steps (two thresholds) or a gradient (presets or your own 2 to 5 points). |
| Icon | Fixed, by state (one icon per value: a weather condition, a window contact…) or by value (steps: battery 0, 20, 50, 80 %…). |
| Progress bar | From the app's state or another one, between two values. |
| Layout (TC002) | Value, title and value, value and bar, two states, value and time: drawn on all 52 × 16 LEDs. |
| Display | Duration, scrolling, text style (rainbow, gradient, blink, fade), background, effects, overlays, lifetime. |

A state without a value (`null`, empty) hides the app.

### Template apps

A template is the **body of a JavaScript function**. It returns one page (an object), several pages (a list; they alternate) or nothing (`null` or `[]`, the app leaves the loop). The keys are those of the [AWTRIX NG pushed app API](https://blueforcer.github.io/awtrix-ng/); a key the clock does not know makes it refuse the app, and the tab shows why.

Helpers available in a template:

| Helper | Returns |
|---|---|
| `val(id)` | the value of a state (`null` if it has none) |
| `num(id)` | the value as a number, or `null` |
| `str(id)` | the value as text (`''` if none) |
| `unit(id)`, `name(id)` | the unit and the name of the state's object |
| `ts(id)`, `lc(id)` | its time stamp and last change |
| `is(id, value)` | true if the state has this value (`true`/`false` also match `on`/`off`) |
| `exists(id)` | true if the state has a value |
| `time(format)`, `now()` | the current time (`'HH:mm'`, `'DD.MM.YYYY'`…), a `Date`; the app is rendered again every minute |
| `fixed(n, d)`, `round(n, d)`, `clamp(n, lo, hi)`, `toNumber(x)`, `isNumber(x)` | numbers |
| `gradient(n, [[value, color], …])`, `hex(color)`, `rgb(color)` | colors |
| `image(name)` | an image of the library as a data URI, for `icon` (also in `icons`); `null` if there is none |
| `display()` | the screen of the clock it renders for, `{width, height}` (32 x 8 until the clock reports it): one app shared by clocks of different widths can draw for each, e.g. `const wide = display().width >= 64` |

The template is rendered again whenever a state it read changes, and published only if the result changed. It runs in its own JavaScript context with a time limit of 250 ms, without access to the adapter or Node.js.

```js
// Two pages that alternate
const t = num('hm-rpc.0.ABC123.1.TEMPERATURE');
if (t === null) return [];
return [
	{ text: fixed(t, 1) + '°C', icon: '2355', textColor: gradient(t, [[0, '#0066FF'], [25, '#FFFFFF'], [35, '#FF0000']]) },
	{ text: time('HH:mm') },
];
```

**Convert to template mode** in a simple app opens the template it generates.

### Image library

**Images** (next to Import and Export) keeps GIFs and JPEGs, animated ones too, once for every clock of the instance: at most 48 KB each, by a name of letters, digits, `-` and `_`. **From LaMetric** takes an icon of the LaMetric gallery with the icon search of the editor (animated ones stay animated); its name defaults to `lametric_<id>`. A template can still use a gallery icon directly with `icon: '2355'`; the library keeps it under a name of yours and without the gallery. A template uses one with `image('name')`:

```js
return [
	{ icon: image('xmas_tree'), text: '20' },
	{ icon: image('sleigh') },
];
```

The template stays short (a template may have at most 20 000 characters), and changing an image changes it in every app that uses it: they are rendered again. The image travels inline in the app's MQTT message, so a page with it must still fit in 8187 bytes. The files are in the ioBroker file storage (`awtrix-studio.0/images/`), part of every backup. AI agents manage them with the messages `images/list`, `images/get`, `images/save` and `images/delete` (see `help`).

### Indicators

Lit in a color while a state has a value (default `true`), or always lit with a color that follows a value. Optional blink or fade.

An indicator has a **name** (by which the clocks share it) and a **position** (1 top right, 2 right, 3 bottom right). Each clock has one indicator per position, so two clocks can light different indicators at the same position. Indicators from 0.0.x are named after their position.

### Notifications

A notification is shown when its state **takes** a value (it was known before and had another value), with one or two lines (text and/or state), an icon, a duration, scroll repeats, a sound, hold and queue options, and a delay before it may show again. It can be taken off when the state leaves the value. Each one is sent with its own name and dismissed by it.

It is rendered half a second after its state takes the value, so that states written in the same update are there too: the hass adapter, for example, writes an entity's `state` before its attributes, which a template may read.

### Usage in the objects tab

From **admin 8.3.28 with js-controller 8** the objects tab shows where a state is used (edit object → tab **Used in**, column _Used in_ in the object tree). The instance reports the states of its apps, indicators and notifications:

| Shown as                                                                   | Where it comes from                                  |
| -------------------------------------------------------------------------- | ---------------------------------------------------- |
| `App: <name> › Value` / `› Icon` / `› Progress` / `› Segment 2: Value`     | states picked in a simple item                       |
| `Notification: <name> › Trigger`                                           | the state that triggers a notification               |
| `App: <name> › Template` (_seen at runtime_)                               | states a template read in its last render on a clock |

All of them are read and trigger a new render. A click on the entry opens the item's object (`awtrix-studio.0.items.<folder>.<name>`). States of templates appear while the item runs on a clock; templates of notifications are only read when they are triggered and are not listed. While the instance is stopped, js-controller reads the list from the stored items (`lib/stateUsagesCollector.js`): then only the states picked in the items appear, not those read by templates.

## The display in the device manager and in visualizations

What a clock shows right now can also be seen outside the studio tab, updated about once a second. The picture always has the proportions of the clock's display (32 × 8, 52 × 16, 64 × 8 …); until the clock reports its size, it is 32 × 8.

- **Device manager**: every clock set up is a card with its name, MQTT prefix, display size, connection and display.
- **Web component "AWTRIX display"** (`awtrix-studio-display`): for interfaces that show ioBroker web components, e.g. vis-2, devices and aura.

| Setting | Meaning |
|---|---|
| Instance | the instance of the adapter (default `awtrix-studio.0`) |
| Clock | the clock shown; empty: the first clock of the instance |

The display fills the width or the height of the widget, whichever is reached first. If the interface can let the widget grow with its content, its height follows the display. A clock that cannot be reached is dimmed, with a note.

The clock is only asked for its picture while someone looks at it; nothing is written to states.

## States

```
awtrix-studio.0
├── info.connection                       connected to MQTT
├── items.apps.<name>, items.indicators.<name>, items.notifications.<name>
│                                         settings of the apps, indicators and notifications (read only)
└── <clock>                               device, one per clock (its MQTT prefix)
    ├── info.online / unreachable / currentApp / ip / firmware
    ├── control.next / previous / republish   buttons
    ├── control.switchApp                 write an app name to show it
    ├── control.notify                    write AWTRIX NG notification JSON (or plain text)
    ├── apps.<name>.enabled               switch of an app
    ├── indicators.<name>.enabled            switch of an indicator
    └── notifications.<name>.enabled / send / dismiss
```

A clock has the switches of the items that run on it only. The settings of each app, indicator and notification are kept in the `native` of its channel object below `items` (with the clocks it runs on): they are part of every ioBroker backup and saving one does not restart the adapter.

From a script:

```js
sendTo('awtrix-studio.0', 'notify', { clock: 'awtrix_1f1b94', text: 'Hello', icon: '2355', durationMs: 5000 });
```

## System health of admin

Admin shows on its page **System health** what is wrong in the installation. Besides its own checks (instance running, `info.connection`, `info.online` of the clocks) it asks the instance (message `getHealth`, `common.supportedMessages.health`):

| Finding                    | Severity | When                                                                             |
| -------------------------- | -------- | -------------------------------------------------------------------------------- |
| MQTT not started           | error    | the MQTT client or the own broker could not be started; the reason is in the log |
| No clock set up            | warning  | no clock is set up in the instance settings                                      |
| Clocks ignored             | warning  | the MQTT prefix of a clock in the settings is invalid or used twice (per prefix) |
| Items with template errors | warning  | an enabled app, indicator or notification cannot be rendered (per item)          |
| Clocks refusing apps       | warning  | a clock refuses an item, e.g. because it is too large (per clock)                |

A finding stays as long as the condition is true; a click on template errors and refusals opens the studio tab. The texts are in English and German.

## Log

At the level info the log tells when the adapter connects to the broker (or its own broker starts), when a clock connects to the own broker or is refused, when a clock comes online or goes offline, its firmware, IP address and screen size, and clocks seen on MQTT that are not set up.

## AI agents (MCP)

The instance answers the message `help` with a description of its messages and states, written for AI agents such as the MCP server of ioBroker (`send_to`) or ioBroker.pi-agent, and declares it in `common.supportedMessages.help`. An agent reads it before its first `sendTo`; it can then show notifications (`notify`), switch apps and move through the loop through the states, but it does not create apps.

```js
sendTo('awtrix-studio.0', 'help', {}, answer => console.log(answer.help));
```

The list `commands` of the answer also contains `getHealth` (see [System health of admin](#system-health-of-admin)) and `getStateUsages`; both only read.

## Icons

`icon` can be a LaMetric gallery number (`2355`, or `lametric:2355`), or the name of an icon file stored on the clock (`/ICONS`). Gallery icons are downloaded once into the instance's data folder (`iobroker-data/awtrix-studio.0/icons.json`) and sent with the app; animated ones are stored on the clock (needs its web page) so that they play.

## Differences from Awtrix Studio for Home Assistant

- AWTRIX NG only.
- ioBroker states instead of entities; no attributes (a state is one value).
- Templates in JavaScript instead of Jinja. Exported template apps of Home Assistant are imported but must be rewritten.
- A state is "unavailable" when it has no value (`null`).
- Indicators and notifications compare values as text; `true`/`false` also match `on`/`off`.

## Troubleshooting

- *No message from this clock yet*: check the MQTT prefix and that MQTT is on in the clock's web page, and that the clock uses the same broker (or the adapter's).
- *Refused by the clock*: the clock refused a key; the tab shows the field.
- *Message too large*: AWTRIX NG drops messages above 8187 bytes (topic included); use fewer pages or a smaller icon.
