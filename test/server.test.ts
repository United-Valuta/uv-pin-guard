import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createPinVerifier, memoryAttemptStore, type AttemptStore, type PinVerifierOptions } from "../src/server.ts";

const serverKey = randomBytes(32);
const make = (store: AttemptStore = memoryAttemptStore(), key: Uint8Array = serverKey, more: Partial<PinVerifierOptions> = {}) => createPinVerifier({ serverKey: key, store, maxAttempts: 3, cost: 2 ** 14, ...more });

test("the right PIN passes and resets the counter; wrong PINs run out", async () => {
  const v = make();
  const r = await v.enroll("a", "4071");
  assert.deepEqual(await v.verify("a", "4072", r), { outcome: "WRONG_PIN", attemptsLeft: 2 });
  assert.deepEqual(await v.verify("a", "4071", r), { outcome: "OK", attemptsLeft: 3 });
  for (const outcome of ["WRONG_PIN", "WRONG_PIN", "LOCKED"]) assert.equal((await v.verify("a", "0471", r)).outcome, outcome);
  assert.equal((await v.verify("a", "4071", r)).outcome, "LOCKED"); // the right PIN does not unlock
});

test("parallel guesses cannot pass the limit", async () => {
  let checked = 0;
  const base = memoryAttemptStore();
  const v = make({ reserve: async (id, w) => { const n = await base.reserve(id, w); if (n.streak <= 3) checked++; return n; }, settle: base.settle });
  const r = await v.enroll("a", "4071");
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => v.verify("a", String(5000 + i), r)));
  assert.equal(checked, 3);
  assert.equal(results.filter((x) => x.outcome === "WRONG_PIN").length, 2);
  assert.equal(results.filter((x) => x.outcome === "LOCKED").length, 38);
});

test("a record works only for its own account and its own server key", async () => {
  const v = make();
  const r = await v.enroll("a", "4071");
  assert.equal((await v.verify("b", "4071", r)).outcome, "WRONG_PIN");
  assert.equal((await make(undefined, randomBytes(32)).verify("a", "4071", r)).outcome, "WRONG_PIN");
  assert.ok(!JSON.stringify(r).includes("4071"));
  assert.notEqual((await v.enroll("a", "4071")).mac, r.mac);
});

test("an account without a PIN looks like a wrong PIN and does the same slow work", async () => {
  const v = make();
  const r = await v.enroll("a", "4071");
  const timed = async (f: () => Promise<unknown>) => { const t = process.hrtime.bigint(); await f(); return Number(process.hrtime.bigint() - t); };
  assert.deepEqual(await v.verify("nobody", "4072", null), await v.verify("a", "4072", r));
  const median = async (f: (i: number) => Promise<unknown>) => { const t: number[] = []; for (let i = 0; i < 7; i++) t.push(await timed(() => f(i))); return t.sort((x, y) => x - y)[3]!; };
  const none = await median((i) => v.verify(`n${i}`, "4072", null));
  const wrong = await median((i) => v.verify(`w${i}`, "4072", r));
  assert.ok(none > wrong / 3 && none < wrong * 3, `${none} ${wrong}`); // coarse: it catches a skipped hash, not small leaks
});

test("errors and odd input never let anyone in", async () => {
  const v = make();
  const r = await v.enroll("a", "4071");
  for (const pin of [4071, null, undefined, "407", "4071 ", "4071\n", "４０７１", ["4071"], { toString: () => "4071" }]) assert.equal((await v.verify("a", pin, r)).outcome, "INVALID_INPUT");
  const broken = (reserve: AttemptStore["reserve"]) => make({ reserve, settle: async () => {} });
  await assert.rejects(broken(async () => { throw new Error("db down"); }).verify("a", "4071", r), /db down/);
  for (const n of [0, -1, NaN, 1.5, "1", { streak: 1 }, { streak: 1, recent: 0 }, null]) await assert.rejects(broken(async () => n as never).verify("a", "4071", r), /attempt_store_invalid/);
  await assert.rejects(make({ reserve: async () => ({ streak: 1, recent: 1 }), settle: async () => { throw new Error("db down"); } }).verify("a", "4071", r), /db down/);
  await assert.rejects(v.enroll("a", "1234"), /pin_too_easy/);
  await assert.rejects(v.enroll("a", "12"), /pin_invalid/);
  assert.throws(() => make(undefined, randomBytes(16)), /server_key_too_short/);
  assert.throws(() => createPinVerifier({ serverKey, store: memoryAttemptStore(), maxAttempts: 100 }), RangeError);
  assert.throws(() => createPinVerifier({ serverKey, store: memoryAttemptStore(), cost: 1024 }), RangeError);
});

test("someone who keeps guessing between the owner's sign-ins still runs out", async () => {
  let time = 0;
  const day = 86_400_000;
  const v = make(memoryAttemptStore({ now: () => time }), undefined, { maxRecent: 6, windowMs: 30 * day });
  const r = await v.enroll("a", "4071");
  let guesses = 0;
  for (let i = 0; i < 10; i++) {
    for (let k = 0; k < 2; k++) if ((await v.verify("a", String(5000 + i * 2 + k), r)).outcome !== "LOCKED") guesses++;
    await v.verify("a", "4071", r); // the owner signs in and clears the streak
  }
  assert.equal(guesses, 5); // the 6th wrong try locks, instead of 20 free guesses
  assert.equal((await v.verify("a", "4071", r)).outcome, "LOCKED");
});

test("old wrong tries fall away with time, and correct sign-ins do not use up the long limit", async () => {
  let time = 0;
  const day = 86_400_000;
  const v = make(memoryAttemptStore({ now: () => time }), undefined, { maxRecent: 4, windowMs: 30 * day });
  const r = await v.enroll("a", "4071");
  for (let i = 0; i < 8; i++) assert.equal((await v.verify("a", "4071", r)).outcome, "OK");
  for (let i = 0; i < 6; i++) {
    assert.equal((await v.verify("a", "4072", r)).outcome, "WRONG_PIN");
    assert.equal((await v.verify("a", "4071", r)).outcome, "OK");
    time += 11 * day;
  }
});

test("a correct PIN does not erase guesses made while it was being checked", async () => {
  const store = memoryAttemptStore();
  const mine = await store.reserve("a", 1e9);
  await store.reserve("a", 1e9);
  await store.reserve("a", 1e9);
  await store.settle("a", mine);
  assert.deepEqual(await store.reserve("a", 1e9), { streak: 3, recent: 3 });
});

test("a damaged record looks like a wrong PIN and is reported to the owner of the server", async () => {
  const bad: string[] = [];
  const v = make(undefined, undefined, { onBadRecord: (id) => bad.push(id) });
  const r = await v.enroll("a", "4071");
  const records = [{ ...r, cost: 2 }, { ...r, cost: 2 ** 15 }, { ...r, mac: "" }, { ...r, mac: r.mac + "!" }, { ...r, salt: "*" + r.salt }, { ...r, salt: r.salt.slice(4) }, { ...r, salt: 5 }, { ...r, v: 2 }];
  for (const [i, record] of records.entries()) assert.deepEqual(await v.verify(`x${i}`, "4071", record as typeof r), { outcome: "WRONG_PIN", attemptsLeft: 2 });
  assert.equal(bad.length, records.length);
});

test("after a cost change old records keep working, and every account costs the same work", async () => {
  const old = await make().enroll("a", "4071");
  const v = make(undefined, undefined, { cost: 2 ** 15, olderCosts: [2 ** 14] });
  assert.equal((await v.verify("a", "4071", old)).outcome, "OK");
  assert.equal((await v.verify("a", "4072", old)).outcome, "WRONG_PIN");
  const fresh = await v.enroll("b", "4071");
  assert.equal(fresh.cost, 2 ** 15);
  const median = async (record: typeof old | null, id: string) => {
    const t: number[] = [];
    for (let i = 0; i < 7; i++) { const s = process.hrtime.bigint(); await v.verify(`${id}${i}`, "4072", record); t.push(Number(process.hrtime.bigint() - s)); }
    return t.sort((x, y) => x - y)[3]!;
  };
  const times = [await median(old, "o"), await median(fresh, "f"), await median(null, "n")];
  assert.ok(Math.max(...times) < 2 * Math.min(...times), times.join()); // skipping one of the two hashes would make a 1.5 to 3 times difference
});

test("the demo store stops at its limit instead of growing or forgetting", async () => {
  const store = memoryAttemptStore({ maxAccounts: 2 });
  await store.reserve("a", 1e9);
  await store.reserve("b", 1e9);
  await assert.rejects(store.reserve("c", 1e9), /memory_store_full/);
  assert.equal((await store.reserve("a", 1e9)).streak, 2);
});
