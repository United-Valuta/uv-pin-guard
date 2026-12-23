import { PinEntry, type Reshuffle } from "../src/entry.ts";
import { FIXED_LAYOUT } from "../src/layout.ts";

/** The worst case for the hand: an observer who knows every pressed slot exactly, but cannot see the screen. */
export type Pad = "fixed" | Reshuffle;
export const slotsFor = (pin: string, pad: Pad): number[] => {
  if (pad === "fixed") return [...pin].map((d) => FIXED_LAYOUT.indexOf(Number(d)));
  const entry = new PinEntry({ length: pin.length, reshuffle: pad });
  return [...pin].map((d) => {
    const slot = entry.layout.indexOf(Number(d));
    entry.press(slot);
    return slot;
  });
};
/** 1123 and 7780 both become "0,0,1,2": which presses were the same key. */
export const pattern = (values: ArrayLike<string | number>): string => {
  const seen: (string | number)[] = [];
  return Array.from(values, (v) => (seen.includes(v) ? seen.indexOf(v) : seen.push(v) - 1)).join();
};
/** All PINs that still fit what the observer saw, given how the pad works. */
export function candidates(slots: number[], pad: Pad): string[] {
  if (pad === "fixed") return [slots.map((s) => FIXED_LAYOUT[s]).join("")];
  const all = Array.from({ length: 10 ** slots.length }, (_, i) => String(i).padStart(slots.length, "0"));
  if (pad === "digit") return all;
  const want = pattern(slots);
  return all.filter((pin) => pattern(pin) === want);
}
/** Chance that the best possible observer has the PIN within `guesses` tries, over all 4-digit PINs, exactly. */
export function successRate(pad: Pad, guesses: number, pins?: string[]): number {
  const all = pins ?? Array.from({ length: 10_000 }, (_, i) => String(i).padStart(4, "0"));
  if (pad === "fixed") return 1;
  const size = new Map<string, number>();
  for (const pin of all) size.set(pattern(pin), (size.get(pattern(pin)) ?? 0) + 1);
  if (pad === "digit") return Math.min(1, guesses / all.length);
  let hits = 0;
  for (const n of size.values()) hits += Math.min(n, guesses);
  return hits / all.length;
}
