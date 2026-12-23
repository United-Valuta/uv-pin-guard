import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createPinVerifier, memoryAttemptStore, type AttemptStore, type PinVerifierOptions } from "../src/server.ts";

const serverKey = randomBytes(32);
const limits = { maxAttempts: 10, maxTotal: 100, waits: [] };
const make = (store: AttemptStore = memoryAttemptStore(), key: Uint8Array = serverKey, more: Partial<PinVerifierOptions> = {}) => createPinVerifier({ serverKey: key, store, maxAttempts: 3, cost: 2 ** 14, ...more });

test("the right PIN passes and resets the counter; wrong PINs run out", async () => {
  const v = make();
  const r = await v.enroll("a", "4071");
  assert.deepEqual(await v.verify("a", "4072", r), { outcome: "WRONG_PIN", attemptsLeft: 2, retryAfterMs: 0 });
  assert.deepEqual(await v.verify("a", "4071", r), { outcome: "OK", attemptsLeft: 3, retryAfterMs: 0, wrongTries: 1 });
  for (const outcome of ["WRONG_PIN", "WRONG_PIN", "LOCKED"]) assert.equal((await v.verify("a", "0471", r)).outcome, outcome);
  assert.equal((await v.verify("a", "4071", r)).outcome, "LOCKED"); // the right PIN does not unlock
});

test("parallel guesses cannot pass the limit", async () => {
  let checked = 0;
  const base = memoryAttemptStore();
  const v = make({ ...base, reserve: async (id, l) => { const n = await base.reserve(id, l); if (n.counted) checked++; return n; } });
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
  const broken = (reserve: AttemptStore["reserve"]) => make({ reserve, settle: async () => {}, clear: async () => {} });
  await assert.rejects(broken(async () => { throw new Error("db down"); }).verify("a", "4071", r), /db down/);
  const good = { counted: true, streak: 1, total: 1, waitMs: 0, generation: 0 };
  for (const n of [0, "1", null, { streak: 1, recent: 1 }, { ...good, counted: undefined }, { ...good, streak: 0 }, { ...good, total: 0 }, { ...good, total: NaN }, { ...good, streak: 1.5 }, { ...good, waitMs: undefined }, { ...good, waitMs: NaN }, { ...good, waitMs: -1 }, { ...good, waitMs: 5 }, { ...good, counted: false }, { ...good, generation: undefined }, { ...good, generation: -1 }, { ...good, generation: 0.5 }]) await assert.rejects(broken(async () => n as never).verify("a", "4071", r), /attempt_store_invalid/);
  await assert.rejects(make({ reserve: async () => ({ counted: true, streak: 1, total: 1, waitMs: 0, generation: 0 }), settle: async () => { throw new Error("db down"); }, clear: async () => {} }).verify("a", "4071", r), /db down/);
  await assert.rejects(v.enroll("a", "1234"), /pin_too_easy/);
  await assert.rejects(v.enroll("a", "12"), /pin_invalid/);
  assert.throws(() => make(undefined, randomBytes(16)), /server_key_too_short/);
  assert.throws(() => createPinVerifier({ serverKey, store: memoryAttemptStore(), maxAttempts: 100 }), RangeError);
  assert.throws(() => createPinVerifier({ serverKey, store: memoryAttemptStore(), cost: 1024 }), RangeError);
  for (const waits of [[-1], [2, 1], [1.5], [NaN], ["1"], [1e12], Array(101).fill(0)]) assert.throws(() => make(undefined, undefined, { waits: waits as number[] }), RangeError);
});

test("a correct PIN does not erase guesses made while it was being checked", async () => {
  const store = memoryAttemptStore();
  const mine = await store.reserve("a", limits);
  await store.reserve("a", limits);
  await store.reserve("a", limits);
  await store.settle("a", mine);
  assert.deepEqual(await store.reserve("a", limits), { counted: true, streak: 3, total: 3, waitMs: 0, generation: 0 });
});

test("a damaged record looks like a wrong PIN and is reported to the owner of the server", async () => {
  const bad: string[] = [];
  const v = make(undefined, undefined, { onBadRecord: (id) => bad.push(id) });
  const r = await v.enroll("a", "4071");
  const records = [{ ...r, cost: 2 }, { ...r, cost: 2 ** 15 }, { ...r, mac: "" }, { ...r, mac: r.mac + "!" }, { ...r, salt: "*" + r.salt }, { ...r, salt: r.salt.slice(4) }, { ...r, salt: 5 }, { ...r, v: 2 }];
  for (const [i, record] of records.entries()) assert.deepEqual(await v.verify(`x${i}`, "4071", record as typeof r), { outcome: "WRONG_PIN", attemptsLeft: 2, retryAfterMs: 0 });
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
  await store.reserve("a", limits);
  await store.reserve("b", limits);
  await assert.rejects(store.reserve("c", limits), /memory_store_full/);
  assert.equal((await store.reserve("a", limits)).streak, 2);
});

const S = 1000, MIN = 60 * S, HOUR = 60 * MIN;

test("the wait grows with every wrong PIN in a row; a try inside the wait is not checked and not counted", async () => {
  let time = 1e12;
  const v = make(memoryAttemptStore({ now: () => time }), undefined, { maxAttempts: 10, maxTotal: 10 });
  const r = await v.enroll("a", "4071");
  for (const [i, wait] of [0, 0, 0, 30 * S, MIN, 5 * MIN, 15 * MIN, HOUR, 3 * HOUR].entries()) {
    assert.deepEqual(await v.verify("a", "4072", r), { outcome: "WRONG_PIN", attemptsLeft: 9 - i, retryAfterMs: wait });
    if (wait === 0) continue;
    for (const pin of ["4071", "4072"]) assert.deepEqual(await v.verify("a", pin, r), { outcome: "WAIT", attemptsLeft: 9 - i, retryAfterMs: wait }); // the right PIN gets no other answer
    time += wait - 1;
    assert.deepEqual(await v.verify("a", "4071", r), { outcome: "WAIT", attemptsLeft: 9 - i, retryAfterMs: 1 });
    time += 1;
  }
  assert.deepEqual(await v.verify("a", "4072", r), { outcome: "LOCKED", attemptsLeft: 0, retryAfterMs: 0 });
  assert.equal((await v.verify("a", "4071", r)).outcome, "LOCKED"); // also inside the wait after the last try
  time += 24 * HOUR;
  assert.equal((await v.verify("a", "4071", r)).outcome, "LOCKED");
});

test("a correct PIN ends the waiting, but not the total", async () => {
  let time = 1e12;
  const v = make(memoryAttemptStore({ now: () => time }), undefined, { maxAttempts: 10, maxTotal: 10 });
  const r = await v.enroll("a", "4071");
  for (let i = 0; i < 4; i++) await v.verify("a", "4072", r);
  time += 30 * S;
  assert.equal((await v.verify("a", "4071", r)).outcome, "OK");
  for (let i = 0; i < 3; i++) assert.deepEqual(await v.verify("a", "4072", r), { outcome: "WRONG_PIN", attemptsLeft: 5 - i, retryAfterMs: 0 });
  assert.equal((await v.verify("a", "4071", r)).outcome, "OK");
  for (const outcome of ["WRONG_PIN", "WRONG_PIN", "LOCKED"]) assert.equal((await v.verify("a", "4072", r)).outcome, outcome);
});

test("a burst of guesses gets no more than the tries before the first wait", async () => {
  const v = make(memoryAttemptStore({ now: () => 1e12 }), undefined, { maxAttempts: 10, maxTotal: 10 });
  const r = await v.enroll("a", "4071");
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => v.verify("a", String(5000 + i), r)));
  assert.equal(results.filter((x) => x.outcome === "WRONG_PIN").length, 4);
  assert.equal(results.filter((x) => x.outcome === "WAIT").length, 36);
});

test("a clock that jumps back never makes the wait longer than planned", async () => {
  let time = 1e12;
  const v = make(memoryAttemptStore({ now: () => time }), undefined, { maxAttempts: 10, maxTotal: 10 });
  const r = await v.enroll("a", "4071");
  for (let i = 0; i < 4; i++) await v.verify("a", "4072", r);
  time -= 24 * HOUR;
  assert.deepEqual(await v.verify("a", "4071", r), { outcome: "WAIT", attemptsLeft: 6, retryAfterMs: 30 * S });
});

test("waiting can be turned off, and an account without a PIN waits just the same", async () => {
  const off = make(undefined, undefined, { maxAttempts: 10, maxTotal: 10, waits: [] });
  const r = await off.enroll("a", "4071");
  for (let i = 0; i < 6; i++) assert.equal((await off.verify("a", "4072", r)).retryAfterMs, 0);
  const v = make(memoryAttemptStore({ now: () => 1e12 }), undefined, { maxAttempts: 10, maxTotal: 10 });
  for (let i = 0; i < 6; i++) assert.deepEqual(await v.verify("nobody", "4072", null), await v.verify("a", "4072", r));
});

test("guessing between the owner's sign-ins runs out for good: no time and no correct PIN reopens it", async () => {
  let time = 1e12;
  const v = make(memoryAttemptStore({ now: () => time }), undefined, { maxTotal: 10 });
  const r = await v.enroll("a", "4071");
  let guesses = 0;
  for (let day = 0; day < 40; day++) {
    for (let k = 0; k < 2; k++) if ((await v.verify("a", "4072", r)).outcome !== "LOCKED") guesses++;
    await v.verify("a", "4071", r);
    time += 30 * 24 * HOUR; // more than three years in all
  }
  assert.equal(guesses, 9); // the 10th wrong try is checked too, and blocks
  time += 1000 * 24 * HOUR;
  assert.deepEqual(await v.verify("a", "4071", r), { outcome: "LOCKED", attemptsLeft: 0, retryAfterMs: 0 });
});

test("only a strong re-authentication lifts the block and starts the count again", async () => {
  const v = make(undefined, undefined, { maxAttempts: 2, maxTotal: 3 });
  const r = await v.enroll("a", "4071");
  await v.verify("a", "4072", r);
  assert.deepEqual(await v.verify("a", "4071", r), { outcome: "OK", attemptsLeft: 2, retryAfterMs: 0, wrongTries: 1 });
  await v.verify("a", "4072", r);
  assert.deepEqual(await v.verify("a", "4071", r), { outcome: "OK", attemptsLeft: 1, retryAfterMs: 0, wrongTries: 2 }); // third since the start, but correct
  assert.equal((await v.verify("a", "4072", r)).outcome, "LOCKED");
  await v.enroll("a", "4071"); // a new PIN alone does not lift it
  for (let i = 0; i < 3; i++) assert.equal((await v.verify("a", "4071", r)).outcome, "LOCKED");
  await v.resetAfterStrongReauth("b");
  assert.equal((await v.verify("a", "4071", r)).outcome, "LOCKED"); // somebody else's reset does nothing here
  await v.resetAfterStrongReauth("a");
  assert.deepEqual(await v.verify("a", "4071", r), { outcome: "OK", attemptsLeft: 2, retryAfterMs: 0, wrongTries: 0 });
});

test("many correct sign-ins, also at the same moment, never use up the total", async () => {
  const v = make(undefined, undefined, { maxAttempts: 3, maxTotal: 3 });
  const r = await v.enroll("a", "4071");
  await Promise.all(Array.from({ length: 12 }, () => v.verify("a", "4071", r)));
  for (let i = 0; i < 5; i++) assert.deepEqual(await v.verify("a", "4071", r), { outcome: "OK", attemptsLeft: 3, retryAfterMs: 0, wrongTries: 0 });
});

test("old options and old stores are refused instead of ignored", () => {
  for (const old of [{ maxRecent: 20 }, { windowMs: 1e10 }]) assert.throws(() => make(undefined, undefined, old as object), /option_replaced_by_max_total/);
  const { reserve, settle } = memoryAttemptStore();
  assert.throws(() => make({ reserve, settle } as AttemptStore), /store_clear_missing/);
  for (const maxTotal of [0, 2, 101, NaN]) assert.throws(() => make(undefined, undefined, { maxTotal }), RangeError);
});

test("the store itself refuses at each limit and then changes nothing", async () => {
  let time = 1e12;
  const step = { maxAttempts: 2, maxTotal: 3, waits: [0, 0] };
  const store = memoryAttemptStore({ now: () => time });
  const first = await store.reserve("a", step);
  await store.reserve("a", step);
  for (let i = 0; i < 3; i++) assert.deepEqual(await store.reserve("a", step), { counted: false, streak: 2, total: 2, waitMs: 0, generation: 0 }); // in a row
  await store.settle("a", { ...first, streak: 2 });
  await store.reserve("a", step);
  await store.settle("a", { ...first, streak: 1, total: 2 });
  await store.reserve("a", step);
  await store.reserve("a", { ...step, maxAttempts: 9 });
  time += 1e12;
  for (let i = 0; i < 3; i++) assert.deepEqual(await store.reserve("a", { ...step, maxAttempts: 9 }), { counted: false, streak: 2, total: 3, waitMs: 0, generation: 0 }); // in total
  const slow = { maxAttempts: 9, maxTotal: 9, waits: [50] };
  await store.reserve("b", slow);
  for (let i = 0; i < 3; i++) assert.deepEqual(await store.reserve("b", slow), { counted: false, streak: 1, total: 1, waitMs: 50, generation: 0 }); // waiting
  time += 50;
  assert.deepEqual(await store.reserve("b", slow), { counted: true, streak: 2, total: 2, waitMs: 0, generation: 0 });
});

test("a correct PIN that finishes after a reset takes no later try off the count", async () => {
  const store = memoryAttemptStore();
  const late = await store.reserve("a", limits);
  await store.clear("a");
  for (let i = 0; i < 2; i++) await store.reserve("a", limits);
  await store.settle("a", late);
  assert.deepEqual(await store.reserve("a", limits), { counted: true, streak: 3, total: 3, waitMs: 0, generation: 1 });
  // the same through the verifier: the owner's check is still running when the reset and a wrong try happen
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const base = memoryAttemptStore();
  const v = make({ ...base, settle: async (id, r) => { await held; await base.settle(id, r); } }, undefined, { maxAttempts: 3, maxTotal: 3 });
  const r = await v.enroll("a", "4071");
  const running = v.verify("a", "4071", r);
  await v.resetAfterStrongReauth("a");
  assert.equal((await v.verify("a", "4072", r)).attemptsLeft, 2);
  release();
  assert.equal((await running).outcome, "OK");
  assert.equal((await v.verify("a", "4072", r)).attemptsLeft, 1);
});

test("after a correct PIN, attemptsLeft is exactly the number of mistakes until the block", async () => {
  for (const wrongBefore of [0, 5, 7, 9]) {
    const v = make(undefined, undefined, { maxAttempts: 4, maxTotal: 10, waits: [] });
    const r = await v.enroll("a", "4071");
    for (let i = 0; i < wrongBefore; i++) {
      await v.verify("a", "4072", r);
      await v.verify("a", "4071", r);
    }
    const ok = await v.verify("a", "4071", r);
    assert.equal(ok.wrongTries, wrongBefore);
    let mistakes = 1;
    while ((await v.verify("a", "4072", r)).outcome !== "LOCKED") mistakes++;
    assert.equal(mistakes, ok.attemptsLeft);
  }
});
