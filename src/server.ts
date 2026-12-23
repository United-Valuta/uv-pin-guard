import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { isPinShape, isWeakPin, type PinOutcome } from "./policy.ts";

/** What you store per account. Useless without the server key, which must live outside the database. */
export interface PinRecord {
  v: 1;
  cost: number;
  salt: string;
  mac: string;
}
export interface Limits {
  /** Wrong tries in a row before the PIN is blocked. */
  maxAttempts: number;
  /** Wrong tries in total before the PIN is blocked. */
  maxTotal: number;
  /** Wait after 1, 2, 3, ... wrong tries in a row, in milliseconds. The last entry repeats. */
  waits: readonly number[];
}
export interface Reserved {
  /** False when the try was refused: nothing was counted and the totals are the old ones. */
  counted: boolean;
  /** Tries since the last correct PIN. */
  streak: number;
  /** Tries since the last strong re-authentication that did not turn out correct. Neither time nor a correct PIN clears these. */
  total: number;
  /** Time still to wait, or 0. */
  waitMs: number;
  /** How often `clear` ran for this account: 0, 1, 2, ... */
  generation: number;
}
export interface AttemptStore {
  /**
   * In ONE atomic step (one transaction or one statement), with one clock for all servers, such as the database's:
   * 1. Streak at maxAttempts or total at maxTotal: change nothing, return counted false and waitMs 0.
   * 2. The wait is `waits[streak - 1]`, or the last entry when the streak is longer, or 0 when the streak is 0 or the list
   *    is empty. It runs from the last COUNTED try. Still waiting: change nothing, return counted false and the time left.
   * 3. Otherwise add one to both, remember the time, and return the new totals with counted true and waitMs 0.
   * Reading first and writing later lets parallel requests slip past the limit. Never let the totals expire.
   */
  reserve(accountId: string, limits: Limits): Promise<Reserved>;
  /**
   * Called after a correct PIN, atomically: lower the streak by `reserved.streak` and the total by 1 (neither below 0).
   * Do not set them to 0: that would erase tries that others made. If the account's generation is no longer
   * `reserved.generation`, change nothing: `clear` already took this try away.
   */
  settle(accountId: string, reserved: Reserved): Promise<void>;
  /** Atomically sets both totals to 0 and adds 1 to the generation. Keep the generation for good. Only `resetAfterStrongReauth` calls this. */
  clear(accountId: string): Promise<void>;
}
export interface PinResult {
  outcome: PinOutcome;
  /** Wrong tries that can still follow before the PIN is blocked, if no correct one comes in between. */
  attemptsLeft: number;
  /** How long to wait before the next try, in milliseconds. Show this to the user. */
  retryAfterMs: number;
  /**
   * Only with OK: wrong tries since the last strong re-authentication. Tell the owner ("3 wrong tries, was that you?"):
   * it is how they notice someone else guessing.
   */
  wrongTries?: number;
}

const MIN_COST = 2 ** 14;
const DEFAULT_COST = 2 ** 17;
const MAX_COST = 2 ** 20;
const MINUTE = 60_000;
/** Wait after 1, 2, 3, ... wrong PINs in a row. */
export const DEFAULT_WAITS: readonly number[] = Object.freeze([0, 0, 0, MINUTE / 2, MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE, 180 * MINUTE]);
const MAX_WAIT = 7 * 24 * 60 * MINUTE;
const waitAfter = (waits: readonly number[], streak: number): number => (streak < 1 ? 0 : (waits[Math.min(streak, waits.length) - 1] ?? 0));
const validCost = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= MIN_COST && (n as number) <= MAX_COST && Number.isInteger(Math.log2(n as number));

function slowHash(pin: string, salt: Buffer, cost: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, 32, { N: cost, r: 8, p: 1, maxmem: 256 * cost * 8 }, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** Strict base64 of exactly `length` bytes. Buffer.from alone silently skips characters that do not belong. */
function decode(value: unknown, length: number): Buffer | null {
  if (typeof value !== "string") return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.length === length && bytes.toString("base64") === value ? bytes : null;
}

export interface PinVerifierOptions {
  /** 32 or more random bytes, kept outside the database. */
  serverKey: Uint8Array;
  store: AttemptStore;
  /** Wrong tries in a row before the PIN is blocked. 1 to 10. */
  maxAttempts?: number;
  /** Wrong tries in total before the PIN is blocked, no matter how often the owner signs in between or how much time passes. */
  maxTotal?: number;
  /** Wait after 1, 2, 3, ... wrong PINs in a row, in milliseconds; the last entry repeats. Never decreasing. [] turns waiting off. */
  waits?: readonly number[];
  cost?: number;
  /** Costs of older records that must keep working. Every check does the work for all of them, so timing shows nothing. */
  olderCosts?: number[];
  /** Told about a damaged record. The caller of verify only sees WRONG_PIN. Must not throw. */
  onBadRecord?: (accountId: string) => void;
}

/**
 * Checks PINs on the server. A PIN has so few possibilities that a hash alone does not protect a stolen database;
 * the secret server key and the attempt limits do the real work.
 */
export function createPinVerifier(options: PinVerifierOptions) {
  const { store, maxAttempts = 5, maxTotal = 20, cost = DEFAULT_COST, olderCosts = [], onBadRecord } = options;
  const waits = Object.freeze([...(options.waits ?? DEFAULT_WAITS)]);
  if (!(options.serverKey instanceof Uint8Array) || options.serverKey.length < 32) throw new Error("server_key_too_short");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new RangeError("max_attempts");
  if ("maxRecent" in options || "windowMs" in options) throw new Error("option_replaced_by_max_total"); // never ignore an old limit silently
  if (!Number.isInteger(maxTotal) || maxTotal < maxAttempts || maxTotal > 100) throw new RangeError("max_total");
  if (waits.length > 100 || !waits.every((w, i) => Number.isSafeInteger(w) && w >= 0 && w <= MAX_WAIT && w >= (waits[i - 1] ?? 0))) throw new RangeError("waits");
  if (typeof store?.clear !== "function") throw new Error("store_clear_missing");
  const limits: Limits = Object.freeze({ maxAttempts, maxTotal, waits });
  const costs = [...new Set([cost, ...olderCosts])];
  if (!costs.every(validCost) || costs.length > 3) throw new RangeError("cost");
  const serverKey = Buffer.from(options.serverKey);
  const dummySalt = randomBytes(16);

  /** Bound to the account, so a record copied to another account does not work there. */
  const mac = async (accountId: string, pin: string, salt: Buffer, n: number) =>
    createHmac("sha256", serverKey).update(JSON.stringify(["uv-pin-guard/1", accountId, n])).update(await slowHash(pin, salt, n)).digest();
  const checkId = (accountId: string) => {
    if (typeof accountId !== "string" || accountId.length < 1 || accountId.length > 256) throw new TypeError("account_id");
  };
  const readRecord = (record: PinRecord) => {
    const salt = decode(record.salt, 16), expected = decode(record.mac, 32);
    return record.v === 1 && costs.includes(record.cost) && salt && expected ? { cost: record.cost, salt, expected } : null;
  };

  return {
    async enroll(accountId: string, pin: string): Promise<PinRecord> {
      checkId(accountId);
      if (!isPinShape(pin)) throw new Error("pin_invalid");
      if (isWeakPin(pin)) throw new Error("pin_too_easy");
      const salt = randomBytes(16);
      return { v: 1, cost, salt: salt.toString("base64"), mac: (await mac(accountId, pin, salt, cost)).toString("base64") };
    },

    /**
     * Pass null when the account has no PIN. No PIN, a damaged record and a wrong PIN give the same answer after the same
     * work. Store errors are thrown: treat them as a refusal.
     */
    async verify(accountId: string, pin: unknown, record: PinRecord | null): Promise<PinResult> {
      checkId(accountId);
      if (!isPinShape(pin)) return { outcome: "INVALID_INPUT", attemptsLeft: 0, retryAfterMs: 0 };
      const used = await store.reserve(accountId, limits); // counted BEFORE checking, so a crash or a race never gives a free try
      const least = used?.counted ? 1 : 0;
      if (typeof used?.counted !== "boolean" || ![used.streak, used.total].every((n) => Number.isInteger(n) && n >= least) || !Number.isFinite(used.waitMs) || used.waitMs < 0 || (used.counted && used.waitMs > 0) || !Number.isSafeInteger(used.generation) || used.generation < 0) throw new Error("attempt_store_invalid");
      const left = Math.min(maxAttempts - used.streak, maxTotal - used.total);
      if (left < 0 || (!used.counted && left === 0)) return { outcome: "LOCKED", attemptsLeft: 0, retryAfterMs: 0 };
      if (!used.counted) {
        if (used.waitMs === 0) throw new Error("attempt_store_invalid");
        return { outcome: "WAIT", attemptsLeft: left, retryAfterMs: Math.ceil(used.waitMs) };
      }
      const known = record === null ? null : readRecord(record);
      if (record !== null && known === null) onBadRecord?.(accountId);
      const expected = known?.expected ?? randomBytes(32);
      let match = false;
      for (const n of costs) {
        const mine = known?.cost === n;
        const same = timingSafeEqual(await mac(accountId, pin, mine ? known.salt : dummySalt, n), expected);
        match = (same && mine) || match;
      }
      if (!match) return left === 0 ? { outcome: "LOCKED", attemptsLeft: 0, retryAfterMs: 0 } : { outcome: "WRONG_PIN", attemptsLeft: left, retryAfterMs: waitAfter(waits, used.streak) };
      await store.settle(accountId, used);
      return { outcome: "OK", attemptsLeft: Math.min(maxAttempts, maxTotal - used.total + 1), retryAfterMs: 0, wrongTries: used.total - 1 };
    },

    /**
     * The ONLY way to lift a block or start the count again. Call it only right after the owner proved who they are without the
     * PIN: a passkey or biometrics on the device, checked by your server on a fresh challenge, or account recovery. After a
     * block, also let them choose a new PIN. Every call gives a guesser a new set of tries, so do not call it after a PIN alone.
     */
    async resetAfterStrongReauth(accountId: string): Promise<void> {
      checkId(accountId);
      await store.clear(accountId);
    },
  };
}

/** For tests and demos only: one process, lost on restart. Refuses new accounts when full instead of growing or forgetting. */
export function memoryAttemptStore(options: { maxAccounts?: number; now?: () => number } = {}): AttemptStore {
  const { maxAccounts = 10_000, now = Date.now } = options;
  const accounts = new Map<string, { streak: number; total: number; last: number; generation: number }>();
  return {
    async reserve(id, { maxAttempts, maxTotal, waits }) {
      let a = accounts.get(id);
      if (!a) {
        if (accounts.size >= maxAccounts) throw new Error("memory_store_full");
        accounts.set(id, (a = { streak: 0, total: 0, last: 0, generation: 0 }));
      }
      if (a.streak >= maxAttempts || a.total >= maxTotal) return { counted: false, streak: a.streak, total: a.total, waitMs: 0, generation: a.generation };
      const time = now(), wait = waitAfter(waits, a.streak);
      const waitMs = wait === 0 ? 0 : Math.min(wait, a.last + wait - time); // never longer than the wait itself, also if the clock went back
      if (waitMs > 0) return { counted: false, streak: a.streak, total: a.total, waitMs, generation: a.generation };
      a.streak++;
      a.total++;
      a.last = time;
      return { counted: true, streak: a.streak, total: a.total, waitMs: 0, generation: a.generation };
    },
    async settle(id, reserved) {
      const a = accounts.get(id);
      if (!a || a.generation !== reserved.generation) return;
      a.streak = Math.max(0, a.streak - reserved.streak);
      a.total = Math.max(0, a.total - 1);
    },
    async clear(id) {
      const a = accounts.get(id);
      if (a) accounts.set(id, { streak: 0, total: 0, last: 0, generation: a.generation + 1 });
    },
  };
}
