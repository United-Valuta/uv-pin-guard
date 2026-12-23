import { PinEntry, type Reshuffle } from "./entry.ts";
import { SLOTS, type RandomBytes } from "./layout.ts";

export interface PinPadOptions {
  length: number;
  onComplete: (pin: string) => void;
  reshuffle?: Reshuffle;
  /** Texts for people and screen readers. */
  labels?: { pad?: string; clear?: string; progress?: (count: number, length: number) => string };
  random?: RandomBytes;
}
export interface PinPad {
  /** Forget the current entry and show a new layout. Also starts the next entry after onComplete. */
  reset(): void;
  destroy(): void;
}

/* Every state of a key looks the same: no press, hover or tap highlight. Keyboard focus keeps its outline (accessibility). */
const CSS = `
:host{display:inline-block}
.pad{display:grid;grid-template-columns:repeat(3,4.5rem);gap:.5rem;user-select:none;-webkit-user-select:none;touch-action:manipulation}
.count{grid-column:1/-1;text-align:center;font:1rem system-ui,sans-serif;min-height:1.5rem}
button,button:hover,button:active,button:disabled{appearance:none;height:3.5rem;border:1px solid #767676;border-radius:.5rem;background:#fff;color:#111;font:1.5rem system-ui,sans-serif;opacity:1;transform:none;transition:none;animation:none;-webkit-tap-highlight-color:transparent;cursor:pointer}
button.clear{font-size:1rem;grid-column:1}
button:focus:not(:focus-visible){outline:none}
button:focus-visible{outline:3px solid #0b57d0;outline-offset:2px}
`;

/**
 * Shows a PIN pad whose digits move. It uses buttons only: no input field, no key listeners, no sound, no vibration.
 * The pad lives in a closed shadow root, so ordinary page-wide listeners (analytics, session replay) see a click on the
 * host element, not which digit. That does not stop a hostile script that runs in the page before this code.
 */
export function createPinPad(host: HTMLElement, options: PinPadOptions): PinPad {
  if (typeof options.onComplete !== "function") throw new TypeError("onComplete");
  const doc = host.ownerDocument;
  const entry = new PinEntry(options);
  const progress = options.labels?.progress ?? ((n: number, of: number) => `${n} / ${of}`);
  const root = host.attachShadow({ mode: "closed" });

  const style = doc.createElement("style");
  style.textContent = CSS;
  const pad = doc.createElement("div");
  pad.className = "pad";
  pad.setAttribute("role", "group");
  pad.setAttribute("aria-label", options.labels?.pad ?? "PIN pad. The digits change place.");
  const count = doc.createElement("div");
  count.className = "count";
  count.setAttribute("role", "status");
  pad.append(count);

  const keys: HTMLButtonElement[] = [];
  const clear = doc.createElement("button");
  clear.type = "button";
  clear.className = "clear";
  clear.textContent = options.labels?.clear ?? "Clear";
  for (let slot = 0; slot < SLOTS; slot++) {
    const key = doc.createElement("button");
    key.type = "button";
    keys.push(key);
    if (slot === SLOTS - 1) pad.append(clear);
    pad.append(key);
  }
  root.append(style, pad);

  let open = true;
  /** After the last digit the pad goes blank, so heat or smudges left on the glass cannot be read against the digits. */
  const draw = () => {
    const layout = entry.layout;
    keys.forEach((key, slot) => {
      key.textContent = open ? String(layout[slot]) : "";
      key.disabled = !open;
    });
    count.textContent = progress(open ? entry.count : options.length, options.length);
  };
  const reset = () => {
    entry.clear();
    open = true;
    draw();
  };
  const onClick = (event: Event) => {
    if (!event.isTrusted || !open) return; // presses made by a script do not count
    if (event.target === clear) return reset();
    const slot = keys.indexOf(event.target as HTMLButtonElement);
    if (slot < 0) return;
    const pin = entry.press(slot);
    if (pin !== null) open = false;
    draw();
    if (pin !== null) options.onComplete(pin);
  };
  /** Leaving the page or switching apps drops a half-typed PIN. */
  const onHidden = () => {
    if (doc.visibilityState === "hidden" && open) reset();
  };
  root.addEventListener("click", onClick);
  doc.addEventListener("visibilitychange", onHidden);
  draw();
  return {
    reset,
    destroy() {
      root.removeEventListener("click", onClick);
      doc.removeEventListener("visibilitychange", onHidden);
      open = false;
      entry.clear();
      draw();
      root.replaceChildren();
    },
  };
}
