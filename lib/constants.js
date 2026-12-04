'use strict';

/*
 * Constants shared by the adapter and its modules.
 * Ported from Awtrix Studio for Home Assistant (custom_components/awtrix_studio/const.py),
 * https://github.com/3615nulsi/ha-awtrix-studio (MIT).
 */

const KIND_APP = 'app';
const KIND_INDICATOR = 'indicator';
const KIND_NOTIFICATION = 'notification';
const KINDS = [KIND_APP, KIND_INDICATOR, KIND_NOTIFICATION];
const MANAGED_KINDS = [KIND_APP, KIND_INDICATOR];

const MODE_SIMPLE = 'simple';
const MODE_TEMPLATE = 'template';

/** Keys of the stored item data (kept from the original so that exports stay compatible). */
const CONF = {
	APP_NAME: 'app_name',
	TEMPLATE: 'template',
	PAGE_INTERVAL: 'page_interval',
	CYCLE_ONLY_ON_SCREEN: 'cycle_only_on_screen',
	HIDE_WHEN_EMPTY: 'hide_when_empty',
	LIFETIME: 'lifetime',
	MODE: 'mode',
	ENTITY_ID: 'entity_id',
	LABEL: 'label',
	LABEL_COLOR: 'label_color',
	ICON: 'icon',
	ICON_MODE: 'icon_mode',
	ICON_ENTITY: 'icon_entity_id',
	ICON_STATES: 'icon_states',
	ICON_STEPS: 'icon_steps',
	ICON_MIN: 'min',
	COLOR: 'color',
	DECIMALS: 'decimals',
	SHOW_UNIT: 'show_unit',
	UNIT: 'unit',
	HIDE_WHEN_ZERO: 'hide_when_zero',
	THRESHOLD_1: 'threshold_1',
	COLOR_1: 'color_1',
	THRESHOLD_2: 'threshold_2',
	COLOR_2: 'color_2',
	SEGMENTS: 'segments',
	SEPARATOR: 'separator',
	COLOR_MODE: 'color_mode',
	GRADIENT: 'gradient',
	GRADIENT_MIN: 'gradient_min',
	GRADIENT_MAX: 'gradient_max',
	GRADIENT_STOPS: 'gradient_stops',
	INDICATOR: 'indicator',
	INDICATOR_NAME: 'indicator_name',
	ACTIVE_STATE: 'active_state',
	EFFECT: 'effect',
	EFFECT_INTERVAL: 'effect_interval',
	PROGRESS: 'progress',
	PROGRESS_ENTITY: 'progress_entity',
	PROGRESS_MIN: 'progress_min',
	PROGRESS_MAX: 'progress_max',
	PROGRESS_COLOR: 'progress_color',
	PROGRESS_BG: 'progress_bg',
	LAYOUT: 'layout',
	VALUE_FONT: 'value_font',
	TEXT_FONT: 'text_font',
	NOTIFICATION_NAME: 'notification_name',
	TRIGGER_ENTITY: 'trigger_entity_id',
	TRIGGER_STATE: 'trigger_state',
	FONT: 'font',
	ALIGN: 'align',
	HOLD: 'hold',
	REPEAT: 'repeat',
	COOLDOWN: 'cooldown',
	DURATION: 'duration',
	SOUND: 'sound',
	STACK: 'stack',
	DISMISS_ON_CLEAR: 'dismiss_on_clear',
	DISPLAY: 'display',
};

const ICON_FIXED = 'fixed';
const ICON_BY_STATE = 'state';
const ICON_BY_VALUE = 'value';
const ICON_MODES = [ICON_FIXED, ICON_BY_STATE, ICON_BY_VALUE];
const MAX_ICON_STATES = 40;
const MAX_ICON_STEPS = 20;

const COLOR_FIXED = 'fixed';
const COLOR_STEPS = 'steps';
const COLOR_GRADIENT = 'gradient';
const COLOR_STATE = 'state';
const APP_COLOR_MODES = [COLOR_FIXED, COLOR_STEPS, COLOR_GRADIENT];
const INDICATOR_COLOR_MODES = [COLOR_STATE, COLOR_GRADIENT];
const GRADIENT_CUSTOM = 'custom';

const INDICATORS = ['1', '2', '3'];
const EFFECT_NONE = 'none';
const EFFECTS = [EFFECT_NONE, 'blink', 'fade'];

const DEFAULT_COLOR = [255, 255, 255];
const DEFAULT_SEPARATOR = ' ';
const MAX_SEGMENTS = 5;
const MAX_SEPARATOR = 8;
const MAX_UNIT = 16;
// ioBroker has booleans where Home Assistant has "on" / "off".
const DEFAULT_ACTIVE_STATE = 'true';
const DEFAULT_INDICATOR_COLOR = [255, 140, 0];
const DEFAULT_EFFECT_INTERVAL = 1000;

const DEFAULT_PAGE_INTERVAL = 1.5;
const DEFAULT_CYCLE_ONLY_ON_SCREEN = true;
const DEFAULT_HIDE_WHEN_EMPTY = true;
const DEFAULT_LIFETIME = 0;
const MIN_PAGE_INTERVAL = 0.5;
const MAX_PAGE_INTERVAL = 60;
const MAX_LIFETIME = 86400;

/** AWTRIX strips spaces from app names; keep names to a safe, topic-friendly set. */
const APP_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
/** An item runs on every clock, also on clocks added later. */
const ALL_CLOCKS = '*';

/** Minimum delay between two publications triggered by data changes, per app (ms). */
const DATA_CHANGE_COOLDOWN = 1000;

const DEFAULT_PROGRESS_MIN = 0;
const DEFAULT_PROGRESS_MAX = 100;
const DEFAULT_PROGRESS_BG = [46, 46, 46];

const LAYOUT_VALUE = 'value';
const LAYOUT_TITLE_VALUE = 'title_value';
const LAYOUT_VALUE_BAR = 'value_bar';
const LAYOUT_TWO_LINES = 'two_lines';
const LAYOUT_VALUE_TIME = 'value_time';
const LAYOUTS = [LAYOUT_VALUE, LAYOUT_TITLE_VALUE, LAYOUT_VALUE_BAR, LAYOUT_TWO_LINES, LAYOUT_VALUE_TIME];
const VALUE_FONTS = ['matrix-chunky8', 'matrix-light8', 'matrix-chunky8x6', 'matrix-light8x6'];
const TEXT_FONTS = ['matrix-light6', 'matrix-chunky6'];

const LAYOUT_LINE = 'line';
const NOTIFICATION_LAYOUTS = [LAYOUT_LINE, LAYOUT_TWO_LINES, LAYOUT_TITLE_VALUE];
const LINE_ALIGNS = ['start', 'center', 'end'];
const DEFAULT_TRIGGER_STATE = 'true';
const DEFAULT_NOTIFICATION_DURATION = 10;
const MAX_NOTIFICATION_DURATION = 3600;
const MAX_NOTIFICATION_REPEAT = 100;
const MAX_NOTIFICATION_COOLDOWN = 1440;
/** How long a test notification stays before it is taken off the clock (ms). */
const NOTIFICATION_TEST_DURATION = 15000;

module.exports = {
	ALL_CLOCKS,
	KIND_APP,
	KIND_INDICATOR,
	KIND_NOTIFICATION,
	KINDS,
	MANAGED_KINDS,
	MODE_SIMPLE,
	MODE_TEMPLATE,
	CONF,
	ICON_FIXED,
	ICON_BY_STATE,
	ICON_BY_VALUE,
	ICON_MODES,
	MAX_ICON_STATES,
	MAX_ICON_STEPS,
	COLOR_FIXED,
	COLOR_STEPS,
	COLOR_GRADIENT,
	COLOR_STATE,
	APP_COLOR_MODES,
	INDICATOR_COLOR_MODES,
	GRADIENT_CUSTOM,
	INDICATORS,
	EFFECT_NONE,
	EFFECTS,
	DEFAULT_COLOR,
	DEFAULT_SEPARATOR,
	MAX_SEGMENTS,
	MAX_SEPARATOR,
	MAX_UNIT,
	DEFAULT_ACTIVE_STATE,
	DEFAULT_INDICATOR_COLOR,
	DEFAULT_EFFECT_INTERVAL,
	DEFAULT_PAGE_INTERVAL,
	DEFAULT_CYCLE_ONLY_ON_SCREEN,
	DEFAULT_HIDE_WHEN_EMPTY,
	DEFAULT_LIFETIME,
	MIN_PAGE_INTERVAL,
	MAX_PAGE_INTERVAL,
	MAX_LIFETIME,
	APP_NAME_RE,
	DATA_CHANGE_COOLDOWN,
	DEFAULT_PROGRESS_MIN,
	DEFAULT_PROGRESS_MAX,
	DEFAULT_PROGRESS_BG,
	LAYOUT_VALUE,
	LAYOUT_TITLE_VALUE,
	LAYOUT_VALUE_BAR,
	LAYOUT_TWO_LINES,
	LAYOUT_VALUE_TIME,
	LAYOUTS,
	VALUE_FONTS,
	TEXT_FONTS,
	LAYOUT_LINE,
	NOTIFICATION_LAYOUTS,
	LINE_ALIGNS,
	DEFAULT_TRIGGER_STATE,
	DEFAULT_NOTIFICATION_DURATION,
	MAX_NOTIFICATION_DURATION,
	MAX_NOTIFICATION_REPEAT,
	MAX_NOTIFICATION_COOLDOWN,
	NOTIFICATION_TEST_DURATION,
};
