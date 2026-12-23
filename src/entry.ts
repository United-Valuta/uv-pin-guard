import { SLOTS, randomLayout, type RandomBytes } from "./layout.ts";

/**
 * When the digits move.
 * "entry": once per PIN entry. Easier to use, but the hand still shows WHICH presses were the same key (1123 looks like AABC).
 * "digit": after every press. Hides that too, at the cost of a slower entry.
 */
export type Reshuffle = "entry" | "digit";
export const MIN_LENGTH = 4;
export const MAX_LENGTH = 12;

/** One PIN entry, without any user interface. Holds the digits only until the PIN is complete. */
export class PinEntry {
  readonly length: number;
  readonly #reshuffle: Reshuffle;
  readonly #random: RandomBytes | undefined;
  #layout: number[];
  #digits: number[] = [];

  constructor(options: { length: number; reshuffle?: Reshuffle; random?: RandomBytes }) {
    const { length, reshuffle = "entry", random } = options;
    if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) throw new RangeError("pin_length");
    if (reshuffle !== "entry" && reshuffle !== "digit") throw new TypeError("reshuffle");
    this.length = length;
    this.#reshuffle = reshuffle;
    this.#random = random;
    this.#layout = randomLayout(random);
  }

  /** The digit to show in each slot right now. */
  get layout(): readonly number[] {
    return [...this.#layout];
  }
  get count(): number {
    return this.#digits.length;
  }

  /** Returns the PIN on the last press, and null before that. A complete entry is wiped and gets a new layout at once. */
  press(slot: number): string | null {
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) throw new RangeError("slot");
    this.#digits.push(this.#layout[slot]!);
    if (this.#digits.length === this.length) {
      const pin = this.#digits.join("");
      this.clear();
      return pin;
    }
    if (this.#reshuffle === "digit") this.#layout = randomLayout(this.#random);
    return null;
  }

  /** Forgets everything typed so far and moves the digits. There is no "delete one digit": it would reveal more presses on one layout. */
  clear(): void {
    this.#digits.fill(0);
    this.#digits = [];
    this.#layout = randomLayout(this.#random);
  }
}
