import assert from "node:assert/strict";
import { test } from "node:test";
import { PinEntry } from "../src/entry.ts";
import { FIXED_LAYOUT, randomInt, randomLayout } from "../src/layout.ts";
import { decideAccess, isWeakPin } from "../src/policy.ts";
import { candidates, pattern, slotsFor, successRate } from "../benchmark/simulate.ts";

const typeIn = (e: PinEntry, pin: string) => [...pin].map((d) => e.press(e.layout.indexOf(Number(d)))).at(-1);

test("a layout always holds each digit once, and every digit reaches every slot equally often", () => {
  const seen = Array.from({ length: 10 }, () => new Array<number>(10).fill(0));
  const runs = 20_000;
  for (let i = 0; i < runs; i++) {
    const l = randomLayout();
    assert.equal(new Set(l).size, 10);
    l.forEach((digit, slot) => seen[slot]![digit]!++);
  }
  // Chi-square over 100 cells, 81 degrees of freedom: above 160 happens by chance less than once in a million runs.
  const expected = runs / 10;
  const chi = seen.flat().reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
  assert.ok(chi < 160, `chi-square ${chi}`);
});

test("random integers skip the biased tail, and a broken random source fails instead of looping", () => {
  const bytes = [255, 250, 249];
  assert.equal(randomInt(10, (b) => { b[0] = bytes.shift()!; }), 9); // 255 and 250 are rejected
  assert.throws(() => randomInt(10, (b) => { b[0] = 255; }), /random_source_failed/);
  for (const n of [0, 257, 1.5, NaN]) assert.throws(() => randomInt(n), RangeError);
});

test("an entry returns the PIN once, on the last press, and moves the digits for the next entry", () => {
  for (const reshuffle of ["entry", "digit"] as const) {
    const e = new PinEntry({ length: 6, reshuffle });
    assert.equal(typeIn(e, "80214"), null);
    assert.equal(e.count, 5);
    assert.equal(typeIn(e, "4"), "802144");
    assert.equal(e.count, 0);
  }
  let same = 0;
  for (let i = 0; i < 200; i++) {
    const e = new PinEntry({ length: 4 });
    const before = e.layout.join();
    typeIn(e, "1123");
    if (e.layout.join() === before) same++;
  }
  assert.equal(same, 0);
});

test("clear forgets the digits and moves them; the layout handed out cannot be used to change the pad", () => {
  const e = new PinEntry({ length: 4 });
  const before = e.layout.join();
  typeIn(e, "12");
  (e.layout as number[]).fill(7);
  assert.equal(e.layout.join(), before);
  e.clear();
  assert.equal(e.count, 0);
  assert.equal(typeIn(e, "3456"), "3456");
  for (const slot of [-1, 10, 1.5, NaN]) assert.throws(() => e.press(slot), RangeError);
  for (const length of [3, 13, 4.5]) assert.throws(() => new PinEntry({ length }), RangeError);
});

test("simulator: hand positions give the PIN on a fixed pad and no longer do on a moving pad", () => {
  const pins = Array.from({ length: 2_000 }, (_, i) => String((i * 7919) % 10_000).padStart(4, "0"));
  const readAsFixed = (pad: "fixed" | "entry" | "digit") => pins.filter((p) => slotsFor(p, pad).map((s) => FIXED_LAYOUT[s]).join("") === p).length;
  assert.equal(readAsFixed("fixed"), pins.length);
  assert.ok(readAsFixed("entry") < 20); // expected about 3 of 2,000
  assert.ok(readAsFixed("digit") < 8); // expected about 0.2 of 2,000
});

test("simulator: what the hand still shows is stated exactly, not hidden", () => {
  // One layout per entry: equal presses stay visible, so 1111 leaves 10 candidates and four different digits leave 5,040.
  assert.equal(pattern(slotsFor("1123", "entry")), "0,0,1,2");
  assert.equal(candidates(slotsFor("1111", "entry"), "entry").length, 10);
  assert.equal(candidates(slotsFor("4071", "entry"), "entry").length, 5_040);
  assert.ok(candidates(slotsFor("1123", "entry"), "entry").includes("1123"));
  // A new layout per digit hides that as well.
  assert.equal(candidates(slotsFor("1111", "digit"), "digit").length, 10_000);
  assert.equal(successRate("fixed", 3), 1);
  assert.equal(successRate("entry", 3), 0.0045);
  assert.equal(successRate("digit", 3), 0.0003);
});

test("limit: whoever sees both the hand and the screen still reads the PIN", () => {
  const e = new PinEntry({ length: 4 });
  const screen = e.layout;
  const slots = [..."5938"].map((d) => screen.indexOf(Number(d)));
  assert.equal(slots.map((s) => screen[s]).join(""), "5938");
});

test("easy PINs are refused, and a PIN alone never gives access", () => {
  for (const p of ["1111", "1212", "1122", "1234", "9876", "2468", "1987", "2026", "000000", "123456", "7890", "12", "12a4", ""]) assert.ok(isWeakPin(p), p);
  for (const p of ["4071", "802144", "2580"]) assert.ok(!isWeakPin(p), p);
  assert.equal(decideAccess({ pin: "OK", deviceKeyVerified: true }), "ALLOW");
  assert.equal(decideAccess({ pin: "OK", deviceKeyVerified: false }), "DENY");
  assert.equal(decideAccess({ pin: "OK", deviceKeyVerified: "yes" as unknown as boolean }), "DENY");
  for (const pin of ["WRONG_PIN", "WAIT", "LOCKED", "INVALID_INPUT"] as const) assert.equal(decideAccess({ pin, deviceKeyVerified: true }), "DENY");
});
