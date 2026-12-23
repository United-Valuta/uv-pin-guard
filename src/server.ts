import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { isPinShape, isWeakPin, type PinOutcome } from "./policy.ts";

/** What you store per account. Useless without the server key, which must live outside the database. */
export interface PinRecord {
  v: 1;
  cost: number;
  salt: string;
  mac: string;
}
export interface Reserved {
  /** Attempts since the last correct PIN, this one included. */
  streak: number;
  /** Attempts within the last `windowMs` that did not turn out correct, this one included. A correct PIN does not clear these. */
  recent: number;
}
export interface AttemptStore {
  /**
   * Adds one attempt and returns both totals, in ONE atomic step (one transaction or one statement).
   * Reading first and writing later lets parallel requests slip past the limit.
   */
  reserve(accountId: string, windowMs: number): Promise<Reserved>;
  /**
   * Called after a correct PIN, atomically: lower the streak by `reserved.streak` (not below 0) and take this one attempt
   * out of the recent ones. Do not set the streak to 0: that would erase attempts that others made in the meantime.
   */
  settle(accountId: string, reserved: Reserved): Promise<void>;
}
export interface PinResult {
  outcome: PinOutcome;
  attemptsLeft: number;
}

const MIN_COST = 2 ** 14;
const DEFAULT_COST = 2 ** 17;
const MAX_COST = 2 ** 20;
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
  /** Tries in a row before the account locks. */
  maxAttempts?: number;
  /** Wrong tries within the window before the account locks, no matter how often the owner signs in between. */
  maxRecent?: number;
  windowMs?: number;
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
  const { store, maxAttempts = 5, maxRecent = 20, windowMs = 30 * 24 * 60 * 60 * 1000, cost = DEFAULT_COST, olderCosts = [], onBadRecord } = options;
  if (!(options.serverKey instanceof Uint8Array) || options.serverKey.length < 32) throw new Error("server_key_too_short");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new RangeError("max_attempts");
  if (!Number.isInteger(maxRecent) || maxRecent < maxAttempts || maxRecent > 100) throw new RangeError("max_recent");
  if (!Number.isSafeInteger(windowMs) || windowMs < 60 * 60 * 1000) throw new RangeError("window");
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
      if (!isPinShape(pin)) return { outcome: "INVALID_INPUT", attemptsLeft: 0 };
      const used = await store.reserve(accountId, windowMs); // counted BEFORE checking, so a crash or a race never gives a free try
      if (![used?.streak, used?.recent].every((n) => Number.isInteger(n) && n >= 1)) throw new Error("attempt_store_invalid");
      const left = Math.min(maxAttempts - used.streak, maxRecent - used.recent);
      if (left < 0) return { outcome: "LOCKED", attemptsLeft: 0 };
      const known = record === null ? null : readRecord(record);
      if (record !== null && known === null) onBadRecord?.(accountId);
      const expected = known?.expected ?? randomBytes(32);
      let match = false;
      for (const n of costs) {
        const mine = known?.cost === n;
        const same = timingSafeEqual(await mac(accountId, pin, mine ? known.salt : dummySalt, n), expected);
        match = (same && mine) || match;
      }
      if (!match) return { outcome: left === 0 ? "LOCKED" : "WRONG_PIN", attemptsLeft: left };
      await store.settle(accountId, used);
      return { outcome: "OK", attemptsLeft: Math.min(maxAttempts, maxRecent - used.recent + 1) };
    },
  };
}

/** For tests and demos only: one process, lost on restart. Refuses new accounts when full instead of growing or forgetting. */
export function memoryAttemptStore(options: { maxAccounts?: number; now?: () => number } = {}): AttemptStore & { clear(accountId: string): void } {
  const { maxAccounts = 10_000, now = Date.now } = options;
  const accounts = new Map<string, { streak: number; recent: number[] }>();
  return {
    async reserve(id, windowMs) {
      let a = accounts.get(id);
      if (!a) {
        if (accounts.size >= maxAccounts) throw new Error("memory_store_full");
        accounts.set(id, (a = { streak: 0, recent: [] }));
      }
      a.streak++;
      a.recent = a.recent.filter((t) => t > now() - windowMs).slice(-1000);
      a.recent.push(now());
      return { streak: a.streak, recent: a.recent.length };
    },
    async settle(id, reserved) {
      const a = accounts.get(id);
      if (!a) return;
      a.streak = Math.max(0, a.streak - reserved.streak);
      a.recent.pop();
    },
    /** After the owner recovered the account in a stronger way than the PIN. */
    clear: (id) => void accounts.delete(id),
  };
}
