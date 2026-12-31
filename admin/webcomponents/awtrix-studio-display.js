// Web component (@iobroker/web-components): what a clock shows right now, for vis-2, devices, aura and the
// cards of the device manager. It takes the proportions of the clock's display (32 x 8, 52 x 16, 64 x 8 ...).
//
// The screen is not a state (nothing of it may end up in the history): the element asks the instance with
// sendTo while it is visible, and the instance stops asking the clock when nobody asks any more.
import { drawMatrix, screenToPixels } from "../studio/matrix.js";

const TAG = "awtrix-studio-display";
const POLL = 1000;
/** A stopped instance never answers. */
const TIMEOUT = 5000;
const HOST_PROPERTIES = ["socket", "settings", "autoHeight"];
const TEXTS = {
  en: { stopped: "Adapter not reachable", unknown: "Unknown clock", none: "No clock", offline: "Clock offline" },
  de: { stopped: "Adapter nicht erreichbar", unknown: "Unbekannte Uhr", none: "Keine Uhr", offline: "Uhr offline" },
};

const STYLE = `
:host { display: block; width: 100%; height: 100%; container-type: size; }
:host([auto-height]) { height: auto; container-type: inline-size; }
.box { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
.frame { position: relative; box-sizing: border-box; aspect-ratio: var(--ratio); width: min(100cqw, 100cqh * var(--ratio));
  background: #0b0b0d; border-radius: 6px; overflow: hidden; }
:host([auto-height]) .box { height: auto; }
:host([auto-height]) .frame { width: 100%; }
canvas { position: absolute; left: 3%; top: 3%; width: 94% !important; height: 94% !important; object-fit: contain; }
.off canvas { opacity: .3; }
.note { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center;
  color: #fff; font-size: clamp(9px, 4cqw, 16px); }
.note:empty { display: none; }
`;

class AwtrixStudioDisplay extends HTMLElement {
  #socket = null;
  #settings = {};
  #run = 0;
  #timer = null;
  #size = "";
  #pixels = "";
  #frame;
  #canvas;
  #note;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${STYLE}</style><div class="box"><div class="frame"><canvas></canvas><div class="note"></div></div></div>`;
    this.#frame = root.querySelector(".frame");
    this.#canvas = root.querySelector("canvas");
    this.#note = root.querySelector(".note");
    this.#draw(32, 8, null);
  }

  get socket() { return this.#socket; }
  set socket(socket) {
    if (socket === this.#socket) return;
    this.#socket = socket || null;
    this.#start();
  }

  get settings() { return this.#settings; }
  set settings(settings) {
    const { instance, clock } = this.#settings;
    this.#settings = settings || {};
    if (instance !== this.#settings.instance || clock !== this.#settings.clock) this.#start();
  }

  get autoHeight() { return this.hasAttribute("auto-height"); }
  set autoHeight(value) { this.toggleAttribute("auto-height", !!value); }

  connectedCallback() {
    // Set by the host before the element was defined: hand it to the class.
    for (const name of HOST_PROPERTIES) {
      if (Object.hasOwn(this, name)) {
        const value = this[name];
        delete this[name];
        this[name] = value;
      }
    }
    this.#start();
  }

  disconnectedCallback() { this.#stop(); }

  #stop() {
    this.#run++;
    clearTimeout(this.#timer);
  }

  #start() {
    this.#stop();
    if (this.isConnected && this.#socket) this.#poll(this.#run);
  }

  async #poll(run) {
    if (!document.hidden) {
      const answer = await this.#ask();
      // Taken out of the page, or another clock meanwhile.
      if (run !== this.#run) return;
      this.#show(answer);
    }
    this.#timer = setTimeout(() => this.#poll(run), POLL);
  }

  /** The answer of the instance, or null if there is none. */
  async #ask() {
    let timer;
    try {
      return await Promise.race([
        this.#socket.sendTo(this.#settings.instance || "awtrix-studio.0", "display", { clock: this.#settings.clock || "" }),
        new Promise((resolve) => { timer = setTimeout(resolve, TIMEOUT, null); }),
      ]);
    } catch (_err) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  #show(answer) {
    const display = answer?.result;
    let note = "";
    if (display) {
      this.#draw(display.width, display.height, display.pixels);
      if (!display.online) note = "offline";
    } else {
      note = answer?.error?.code === "not_found" ? (this.#settings.clock ? "unknown" : "none") : "stopped";
    }
    this.#note.textContent = note && (TEXTS[this.#socket?.systemLang] || TEXTS.en)[note];
    this.#frame.classList.toggle("off", !!note);
  }

  #draw(width, height, values) {
    const size = `${width}x${height}`;
    const pixels = JSON.stringify(values);
    if (size === this.#size && pixels === this.#pixels) return;
    // drawMatrix only looks at the width to see whether the canvas fits.
    if (size !== this.#size) this.#canvas.width = 0;
    this.#size = size;
    this.#pixels = pixels;
    this.#frame.style.setProperty("--ratio", String(width / height));
    drawMatrix(this.#canvas, screenToPixels(values, width, height), { cell: 12, gap: 2, glow: true, width, height });
  }
}

// Once only: another host on the page may have imported it already.
if (!customElements.get(TAG)) customElements.define(TAG, AwtrixStudioDisplay);
