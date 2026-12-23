import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createPinPad, type PinPadOptions } from "../src/pad.ts";

/** Just enough of a page to press keys. The real browser check is a separate, manual step (see README). */
class El {
  children: El[] = []; attrs: Record<string, string> = {}; listeners: Record<string, (e: unknown) => void> = {};
  textContent = ""; disabled = false; className = ""; type = ""; tag: string; mode = "";
  constructor(tag: string) { this.tag = tag; }
  append(...c: El[]) { this.children.push(...c); }
  replaceChildren() { this.children = []; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(k: string, f: (e: unknown) => void) { this.listeners[k] = f; }
  removeEventListener(k: string) { delete this.listeners[k]; }
}
function setup(options: Partial<PinPadOptions> = {}) {
  const doc = Object.assign(new El("document"), { visibilityState: "visible", createElement: (t: string) => new El(t) });
  const root = new El("root");
  const host = { ownerDocument: doc, attachShadow: (o: { mode: string }) => { root.mode = o.mode; return root; } };
  const pins: string[] = [];
  const pad = createPinPad(host as unknown as HTMLElement, { length: 4, onComplete: (p) => pins.push(p), ...options });
  const box = root.children[1]!;
  const keys = box.children.filter((c) => c.tag === "button" && c.className !== "clear");
  const press = (target: El, isTrusted = true) => root.listeners["click"]?.({ target, isTrusted });
  const type = (pin: string) => { for (const d of pin) press(keys.find((k) => k.textContent === d)!); };
  return { doc, root, box, keys, pins, pad, press, type, count: box.children[0]!, clear: box.children.find((c) => c.className === "clear")! };
}

test("typing the shown digits gives the PIN; the pad then goes blank until it is reset", () => {
  const s = setup();
  s.type("4071");
  assert.deepEqual(s.pins, ["4071"]);
  assert.ok(s.keys.every((k) => k.textContent === "" && k.disabled));
  s.press(s.keys[0]!);
  assert.deepEqual(s.pins, ["4071"]);
  s.pad.reset();
  assert.equal(new Set(s.keys.map((k) => k.textContent)).size, 10);
  s.type("0099");
  assert.deepEqual(s.pins, ["4071", "0099"]);
});

test("only the number of presses is shown, never a digit", () => {
  const s = setup();
  s.type("40");
  assert.equal(s.count.textContent, "2 / 4");
  assert.equal(s.root.mode, "closed");
});

test("the digits stay put within an entry, or move after every press when asked", () => {
  const shown = (s: ReturnType<typeof setup>) => s.keys.map((k) => k.textContent).join("");
  const a = setup();
  const before = shown(a);
  a.type("40");
  assert.equal(shown(a), before);
  const b = setup({ reshuffle: "digit", length: 12 });
  const layouts = new Set([shown(b)]);
  for (const d of "40714071407") { b.type(d); layouts.add(shown(b)); }
  assert.ok(layouts.size > 9);
});

test("presses made by a script, and presses next to a key, do nothing", () => {
  const s = setup();
  s.press(s.keys[0]!, false);
  s.press(s.box);
  assert.equal(s.count.textContent, "0 / 4");
});

test("clear, leaving the page and destroy all drop a half-typed PIN", () => {
  const s = setup();
  s.type("407");
  s.press(s.clear);
  assert.equal(s.count.textContent, "0 / 4");
  s.type("407");
  s.doc.visibilityState = "hidden";
  s.doc.listeners["visibilitychange"]!({});
  assert.equal(s.count.textContent, "0 / 4");
  s.pad.destroy();
  assert.equal(s.root.children.length, 0);
  assert.equal(s.doc.listeners["visibilitychange"], undefined);
  assert.deepEqual(s.pins, []);
});

test("the browser code has no input field, key listener, sound, vibration, storage, logging or network call", () => {
  for (const f of ["pad", "entry", "layout"]) {
    const code = readFileSync(new URL(`../src/${f}.ts`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.doesNotMatch(code, /"input"|key(?:down|up|press)|vibrate|Audio|localStorage|sessionStorage|indexedDB|console\.|fetch\(|sendBeacon|XMLHttp|Math\.random|:active\{|:hover\{(?!appearance)/, f);
  }
});
