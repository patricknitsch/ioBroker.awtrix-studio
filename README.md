![Logo](admin/awtrix-studio.png)

# ioBroker.awtrix-studio

[![NPM version](https://img.shields.io/npm/v/iobroker.awtrix-studio.svg)](https://www.npmjs.com/package/iobroker.awtrix-studio)
[![Downloads](https://img.shields.io/npm/dm/iobroker.awtrix-studio.svg)](https://www.npmjs.com/package/iobroker.awtrix-studio)
![Number of Installations](https://iobroker.live/badges/awtrix-studio-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/awtrix-studio-stable.svg)

**Tests:** ![Test and Release](https://github.com/patricknitsch/ioBroker.awtrix-studio/workflows/Test%20and%20Release/badge.svg)

## Awtrix Studio adapter for ioBroker

Put any ioBroker state on your [AWTRIX NG](https://blueforcer.github.io/awtrix-ng/) clock (Ulanzi TC001, Ulanzi TC002, DIY) and let it update itself. Apps, indicators and notifications are made in the **Awtrix Studio** tab of the admin, with a live preview, a mirror of the clock's real screen and a button to try an app on the clock before saving it. No scripts needed.

The clocks are reached over **MQTT**: either through the broker they already use (Mosquitto, the MQTT adapter…) or through a small broker built into this adapter.

This adapter is a port of [Awtrix Studio for Home Assistant](https://github.com/3615nulsi/ha-awtrix-studio) by 3615nulsi (MIT): the studio, the simple mode, the layouts, the display options, the icons and the notifications follow it closely. Templates are written in JavaScript instead of Jinja.

> Not affiliated with Ulanzi, Blueforcer (AWTRIX) or LaMetric. Names are used only to describe compatibility.

### What it does

- **Simple apps**: pick a state, a label, an icon and colors. The color can be fixed, change by steps or follow a gradient. Up to five states on one line, a progress bar, an icon that follows a state or a value.
- **Layouts for the TC002** (52 × 16): value, title and value, value and bar, two lines, value and time.
- **Template apps**: the body of a JavaScript function that returns the clock's JSON; several pages alternate on their own.
- **Indicators**: the three colored lights, lit in a state or colored along a gradient.
- **Notifications**: a message when a state takes a value, taken off again when it leaves it.
- **LaMetric icons** without uploading anything to the clock; animated icons are stored on the clock automatically.
- **The clock's display elsewhere**: on the cards of the device manager, and as a web component for vis-2 and other visualizations, in the proportions of the clock's display.
- **Order of the apps**, **export and import** (also of files from Awtrix Studio for Home Assistant: their simple apps work after picking ioBroker states).
- Apps are published only when what they show changes, and nothing is written to the history.

Only **AWTRIX NG** is supported (not AWTRIX 3). The [awtrix-light](https://github.com/klein0r/ioBroker.awtrix-light) and [awtrix-ng](https://github.com/klein0r/ioBroker.awtrix-ng) adapters drive the clocks over HTTP with states per setting; this adapter is about building apps visually over MQTT. Both can be used side by side as long as they do not push apps with the same names.

## Documentation

- [English](docs/en/README.md)
- [Deutsch](docs/de/README.md)

## Changelog

<!--
	Placeholder for the next version (at the beginning of the line):
	### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**

- (patricknitsch) The current display of a clock can be shown in the device manager and, as the web component "AWTRIX display", in visualizations such as vis-2; its size follows the display of the clock

### 0.4.0 (2026-12-28)

- (patricknitsch) js-controller 8.0.2 and admin 8.4.0 or newer are required, so that all functions work (system health, "Used in", help for AI agents)
- (patricknitsch) The automatic tests before every release now include the unit tests on Linux, Windows and macOS
- (patricknitsch) The development tools were updated (TypeScript 7), no change for users
- (patricknitsch) Update Dependencies

### 0.3.0 (2026-12-17)

- (patricknitsch) Admin "System health" shows what is wrong in the instance: MQTT not started, no or ignored clocks, template errors and apps a clock refuses
- (patricknitsch) Admin "Used in" also works while the instance is stopped (the states picked in the items)

### 0.2.0 (2026-12-14)

- (patricknitsch) Admin 8.3.28 / js-controller 8: the objects tab shows where apps, indicators and notifications use a state ("Used in"), including the states a template reads
- (patricknitsch) Settings of the selected ioBroker credential renamed; a selection already made is taken over (refers to #20)
- (patricknitsch) Updated the development guidelines for AI agents and removed the outdated Copilot instructions

### 0.1.0 (2026-12-10)

- (patricknitsch) New state `info.unreachable` for vis and iot, the inverse of `info.online`

### 0.0.3 (2026-12-04)

- (patricknitsch) Add NPM Release

Older changes: [CHANGELOG_OLD.md](CHANGELOG_OLD.md)

## License

MIT License

Copyright (c) 2026 patricknitsch <patricknitsch@web.de>

Based on [Awtrix Studio for Home Assistant](https://github.com/3615nulsi/ha-awtrix-studio) by 3615nulsi; the logo is taken from [ioBroker.awtrix-ng](https://github.com/klein0r/ioBroker.awtrix-ng) by klein0r. Both under the MIT License, see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
