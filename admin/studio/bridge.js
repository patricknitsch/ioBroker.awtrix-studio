// Awtrix Studio for ioBroker — the bridge between the studio panel and the adapter.
//
// The panel was written for Home Assistant: it calls `hass.callWS`, subscribes with
// `hass.connection.subscribeMessage` and reads `hass.states`. This object offers the same, on top of
// the admin's socket: commands go to the adapter with sendTo, subscriptions are polled (long polling
// for the snapshot of a clock), and the states come from the adapter's object database.
//
// Clocks of every running instance are listed: a clock's id in the panel is "<instance>|<clock>".

const SCREEN_POLL = 1000;
const PREVIEW_POLL = 2000;
const RETRY_DELAY = 3000;

/** Ask an instance something; resolves with `result`, rejects with `{code, message}`. */
function sendTo(socket, instance, command, message) {
  return new Promise((resolve, reject) => {
    socket.emit("sendTo", instance, command, message, (answer) => {
      if (answer && typeof answer === "object" && answer.error) {
        const error = typeof answer.error === "object" ? answer.error : { code: "failed", message: String(answer.error) };
        reject(error);
      } else {
        resolve(answer && typeof answer === "object" ? answer.result : undefined);
      }
    });
  });
}

function emit(socket, ...args) {
  return new Promise((resolve, reject) => {
    socket.emit(...args, (err, result) => (err ? reject(new Error(String(err))) : resolve(result)));
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Bridge {
  /**
   * @param {object} socket the admin's socket (from socket.io.js)
   * @param {string[]} instances running instances, e.g. ["awtrix-studio.0"]
   * @param {string} language ioBroker's language
   */
  constructor(socket, instances, language) {
    this.socket = socket;
    this.instances = instances;
    this.language = language;
    this.locale = { language };
    /** Entities as Home Assistant has them: { [id]: { entity_id, state, attributes } }. */
    this.states = {};
    this.connection = { subscribeMessage: (callback, message) => this._subscribe(callback, message) };
  }

  /**
   * The admin's own state selection dialog (DialogSelectID of @iobroker/gui-components), loaded
   * on first use. Resolves with the id picked, or null when cancelled; rejects when it cannot load.
   */
  async selectState(selected) {
    const { openSelectId } = await import("./select-id/select-id.js");
    return openSelectId({
      selected: selected || "",
      themeName: document.documentElement.dataset.themeName || "light",
      language: this.language,
    });
  }

  /** The current values of some states, for the state browser: { [id]: {val, ack, ts} }. */
  async readValues(ids) {
    const out = {};
    await Promise.all(ids.map(async (id) => {
      try {
        out[id] = await emit(this.socket, "getState", id);
      } catch (_err) { /* not readable */ }
    }));
    return out;
  }

  /** Load the list of states for the pickers (once; the adapter keeps it a minute). */
  async loadStates() {
    if (!this.instances.length) return;
    try {
      const items = await sendTo(this.socket, this.instances[0], "states/index", {});
      const states = {};
      for (const item of items || []) {
        const labels = item.states && typeof item.states === "object" ? item.states : null;
        states[item.id] = {
          entity_id: item.id,
          state: "",
          attributes: {
            friendly_name: item.name || "",
            unit_of_measurement: item.unit || "",
            type: item.type || "",
            role: item.role || "",
            options: labels ? Object.keys(labels) : [],
            labels: labels || {},
          },
        };
      }
      this.states = states;
    } catch (err) {
      console.warn("Awtrix Studio: cannot list the states", err);
    }
  }

  /** The instance and the clock of a panel id "<instance>|<clock>". */
  _route(entryId) {
    const text = String(entryId || "");
    const cut = text.lastIndexOf("|");
    if (cut < 0) return { instance: this.instances[0], dev: text };
    return { instance: text.slice(0, cut), dev: text.slice(cut + 1) };
  }

  /** A command of the panel ("awtrix_studio/<command>") sent to the instance it concerns. */
  async callWS(message) {
    const { type, entry_id: entryId, ...rest } = message;
    const command = String(type).replace(/^awtrix_studio\//, "");
    if (command === "clocks") {
      const all = [];
      for (const instance of this.instances) {
        try {
          const clocks = await sendTo(this.socket, instance, "clocks", {});
          (clocks || []).forEach((clock) => all.push({ ...clock, entry_id: `${instance}|${clock.entry_id}`,
            title: this.instances.length > 1 ? `${clock.title} (${instance})` : clock.title }));
        } catch (err) {
          console.warn(`Awtrix Studio: ${instance} does not answer`, err);
        }
      }
      return all;
    }
    if (entryId === undefined) {
      return sendTo(this.socket, this.instances[0], command, rest);
    }
    const { instance, dev } = this._route(entryId);
    return sendTo(this.socket, instance, command, { ...rest, entry_id: dev });
  }

  /** The panel's subscriptions, polled. Resolves with the function that stops it. */
  async _subscribe(callback, message) {
    const { type, entry_id: entryId, ...rest } = message;
    const command = String(type).replace(/^awtrix_studio\//, "");
    const { instance, dev } = this._route(entryId);
    let active = true;
    const stop = () => { active = false; };

    if (command === "subscribe") {
      // Long polling: the adapter answers when the clock changed, or after a few seconds.
      (async () => {
        let since;
        while (active) {
          try {
            const answer = await sendTo(this.socket, instance, "snapshot", { entry_id: dev, since });
            if (!active) break;
            if (answer && answer.version !== since) {
              since = answer.version;
              callback({ ...answer.snapshot, entry_id: entryId });
            }
          } catch (_err) {
            await sleep(RETRY_DELAY);
          }
        }
      })();
      return stop;
    }

    if (command === "screen") {
      let last = 0;
      (async () => {
        while (active) {
          try {
            const screen = await sendTo(this.socket, instance, "screen", { entry_id: dev });
            if (active && screen && screen.at !== last) {
              last = screen.at;
              callback({ width: screen.width, height: screen.height, pixels: screen.pixels });
            }
          } catch (_err) {
            // The mirror waits.
          }
          await sleep(SCREEN_POLL);
        }
      })();
      return stop;
    }

    if (command === "preview") {
      // Rendered once now, then again every few seconds, so that it follows the states.
      const first = await sendTo(this.socket, instance, "preview", { ...rest, entry_id: dev });
      callback(first);
      let lastText = JSON.stringify(first);
      (async () => {
        while (active) {
          await sleep(PREVIEW_POLL);
          if (!active) break;
          try {
            const result = await sendTo(this.socket, instance, "preview", { ...rest, entry_id: dev });
            const text = JSON.stringify(result);
            if (active && text !== lastText) {
              lastText = text;
              callback(result);
            }
          } catch (_err) {
            // Shown again at the next round.
          }
        }
      })();
      return stop;
    }

    throw { code: "unknown_command", message: `Unknown subscription ${command}` };
  }
}

/** Start the panel in the page. */
export async function start(io, host) {
  const base = window.location.pathname.replace(/\/adapter\/.*$/, "");
  const socket = io.connect(`${window.location.protocol}//${window.location.host}${base}/`, { name: "awtrix-studio-tab" });
  await new Promise((resolve) => {
    if (socket.connected) resolve();
    else socket.on("connect", () => resolve());
  });

  let language = "en";
  try {
    const config = await emit(socket, "getObject", "system.config");
    language = config?.common?.language || "en";
  } catch (_err) { /* English */ }

  // The running instances; one named in the address (?instance=1, or ?1) comes first.
  let instances = [];
  try {
    const view = await emit(socket, "getObjectView", "system", "instance",
      { startkey: "system.adapter.awtrix-studio.", endkey: "system.adapter.awtrix-studio.香" });
    for (const row of view?.rows || []) {
      const id = row.id.replace(/^system\.adapter\./, "");
      try {
        const alive = await emit(socket, "getState", `${row.id}.alive`);
        if (alive && alive.val) instances.push(id);
      } catch (_err) { /* not running */ }
    }
  } catch (err) {
    console.warn("Awtrix Studio: cannot list the instances", err);
  }
  const params = new URLSearchParams(window.location.search);
  const wanted = params.get("instance") ?? [...params.keys()].find((key) => /^\d+$/.test(key));
  if (wanted !== null && wanted !== undefined) {
    const id = `awtrix-studio.${wanted}`;
    if (instances.includes(id)) instances = [id, ...instances.filter((i) => i !== id)];
  }

  const bridge = new Bridge(socket, instances, language);
  await bridge.loadStates();
  host.hass = bridge;
  return bridge;
}
