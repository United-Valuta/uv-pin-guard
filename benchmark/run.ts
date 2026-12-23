import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { isWeakPin } from "../src/policy.ts";
import { candidates, slotsFor, successRate, type Pad } from "./simulate.ts";

const all = Array.from({ length: 10_000 }, (_, i) => String(i).padStart(4, "0"));
const allowed = all.filter((p) => !isWeakPin(p));
const pads: Pad[] = ["fixed", "entry", "digit"];
const pct = (x: number) => `${(100 * x).toFixed(2)}%`;
const rows = pads.map((pad) => {
  let naive = 0;
  const runs = 20_000;
  for (let i = 0; i < runs; i++) {
    const pin = all[(i * 7919) % all.length]!;
    if (candidates(slotsFor(pin, pad).slice(), "fixed")[0] === pin) naive++;
  }
  return { pad, readAsFixedPad: naive / runs, best3AllPins: successRate(pad, 3), best3AllowedPins: successRate(pad, 3, allowed), best10AllowedPins: successRate(pad, 10, allowed), best20AllowedPins: successRate(pad, 20, allowed), candidatesFor1111: candidates(slotsFor("1111", pad), pad).length };
});
let commit = "UNKNOWN", dirty = true;
try {
  commit = execFileSync("git", ["rev-parse", "HEAD"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  dirty = execFileSync("git", ["status", "--porcelain"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() !== "";
} catch { /* not a git checkout */ }
console.log("Observer knows every hand position exactly, cannot see the screen. PINs of 4 digits, all equally likely.");
for (const r of rows) console.log(`${r.pad.padEnd(6)} read as a fixed pad: ${pct(r.readAsFixedPad)} | best observer, 3 tries: ${pct(r.best3AllPins)} | same, weak PINs refused: ${pct(r.best3AllowedPins)}, 10 tries: ${pct(r.best10AllowedPins)}, 20 tries: ${pct(r.best20AllowedPins)} | candidates left for 1111: ${r.candidatesFor1111}`);
const out = process.argv.indexOf("--out");
if (out > 0) writeFileSync(process.argv[out + 1]!, JSON.stringify({ format: "uv-pin-guard-simulation/1", commit, dirty, model: "slots known, screen hidden, uniform PINs", rows }, null, 2) + "\n");
