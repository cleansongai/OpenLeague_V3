/**
 * Ball physics validator.
 * Usage:  node tools/validate_ball.mjs captures\cap_XXXX.ndjson [segment_len]
 *
 * Finds "free flight" stretches of the recorded ball (no car nearby, airborne,
 * active play), then integrates OUR ball physics from the recorded state and
 * compares predicted vs recorded position/velocity tick by tick.
 *
 * Errors are in uu (1 uu ≈ 1 cm). For a correct model, position error over
 * 0.25 s (30 ticks) should stay small (a few uu); systematic drift indicates
 * wrong gravity/drag constants.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepBall } from "../physics/ball.js";

const capturePath = process.argv[2];
if (!capturePath) {
  console.error("Usage: node tools/validate_ball.mjs <capture.ndjson> [segment_len]");
  process.exit(1);
}
const SEGMENT_LEN = Number(process.argv[3] || 30);

const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8")
  .trim()
  .split(/\r?\n/)
  .map((l) => JSON.parse(l));

const dt = 1 / C.tick_rate;
const CAR_CLEAR = 250;  // uu: nearest car must be farther than this
const AIR_MIN_Z = 200;  // uu: ball must be airborne
const WALL_MARGIN = 300; // uu: ball must be this far from any wall/ceiling
const HISTORY = 60;     // ticks of clean history required

let segments = 0;
const posErrors = [];
const velErrors = [];

for (let i = HISTORY; i < ticks.length - SEGMENT_LEN; i++) {
  const s = ticks[i];
  if (s.phase !== "Active") continue;
  const startBall = s.ball;
  if (!startBall) continue;

  // free-flight condition across the whole window (history + comparison):
  // ball must stay airborne for every tick of the window (otherwise it
  // bounces mid-window and the comparison would unfairly test collisions),
  // and no car may come near it
  let clear = true;
  for (let j = i - HISTORY; j <= i + SEGMENT_LEN && clear; j++) {
    const t = ticks[j];
    if (!t || t.phase !== "Active") { clear = false; break; }
    const b = t.ball;
    if (!b || b.p[2] < AIR_MIN_Z) { clear = false; break; }
    for (const car of t.cars) {
      const d = Math.hypot(car.p[0] - b.p[0], car.p[1] - b.p[1], car.p[2] - b.p[2]);
      if (d < CAR_CLEAR) { clear = false; break; }
    }
  }
  if (!clear) continue;
  // ball must not touch the ground, walls, or ceiling during the window
  // (pure free flight only — collisions get their own dedicated test)
  for (let k = 1; k <= SEGMENT_LEN; k++) {
    const b = ticks[i + k].ball.p;
    if (b[2] < AIR_MIN_Z) { clear = false; break; }
    if (Math.abs(b[0]) > 4096 - 91 - WALL_MARGIN) { clear = false; break; }
    if (Math.abs(b[1]) > 5120 - 91 - WALL_MARGIN) { clear = false; break; }
    if (b[2] > 2044 - 91 - WALL_MARGIN) { clear = false; break; }
  }
  if (!clear) continue;

  // integrate our model from the recorded state at tick i
  const sim = { pos: [...startBall.p], vel: [...startBall.v], angVel: [...(startBall.av || [0, 0, 0])] };
  for (let k = 1; k <= SEGMENT_LEN; k++) {
    stepBall(sim, dt, C, null); // airborne: no arena collisions
    const rec = ticks[i + k].ball;
    posErrors.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
    velErrors.push(Math.hypot(sim.vel[0] - rec.v[0], sim.vel[1] - rec.v[1], sim.vel[2] - rec.v[2]));
  }
  segments++;
  i += SEGMENT_LEN; // skip past this segment
}

if (segments === 0) {
  console.log("No free-flight segments found in this capture (ball was always near cars/ground).");
  process.exit(0);
}

posErrors.sort((a, b) => a - b);
velErrors.sort((a, b) => a - b);
const mean = (arr) => arr.reduce((x, y) => x + y, 0) / arr.length;
const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(p * arr.length))].toFixed(2);

console.log(`Ball validator — ${capturePath}`);
console.log(`  flight segments: ${segments}  (${segments * SEGMENT_LEN} tick comparisons over ${(SEGMENT_LEN / C.tick_rate).toFixed(2)} s each)`);
console.log(`  position error (uu): mean ${mean(posErrors).toFixed(2)} | median ${pct(posErrors, 0.5)} | p95 ${pct(posErrors, 0.95)} | max ${posErrors[posErrors.length - 1].toFixed(2)}`);
console.log(`  velocity error (uu/s): mean ${mean(velErrors).toFixed(2)} | median ${pct(velErrors, 0.5)} | p95 ${pct(velErrors, 0.95)}`);
console.log(`  verdict: ${mean(posErrors) < 10 ? "EXCELLENT" : mean(posErrors) < 30 ? "GOOD" : mean(posErrors) < 100 ? "NEEDS TUNING" : "MODEL WRONG"}`);
