/** Slots on a 3 x 4 pad: 0-8 are the first three rows, 9 is the middle of the last row. Slots carry no digit of their own. */
export const SLOTS = 10;
/** The familiar fixed pad: slot 0 shows "1", slot 8 shows "9", slot 9 shows "0". Only for comparison in tests. */
export const FIXED_LAYOUT: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

/** Fills the array with random bytes from a cryptographic source. */
export type RandomBytes = (into: Uint8Array) => void;
const webCrypto: RandomBytes = (into) => {
  globalThis.crypto.getRandomValues(into as Uint8Array<ArrayBuffer>);
};

/** Uniform integer in [0, n), for n up to 256. Rejects the biased tail instead of using a plain remainder. */
export function randomInt(n: number, random: RandomBytes = webCrypto): number {
  if (!Number.isInteger(n) || n < 1 || n > 256) throw new RangeError("n_out_of_range");
  const limit = 256 - (256 % n);
  const b = new Uint8Array(1);
  for (let i = 0; i < 1000; i++) {
    random(b);
    if (b[0]! < limit) return b[0]! % n;
  }
  throw new Error("random_source_failed");
}

/** A fresh layout: layout[slot] is the digit shown there. Every one of the 10! orders is equally likely (Fisher-Yates). */
export function randomLayout(random: RandomBytes = webCrypto): number[] {
  const a = Array.from({ length: SLOTS }, (_, i) => i);
  for (let i = SLOTS - 1; i > 0; i--) {
    const j = randomInt(i + 1, random);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
