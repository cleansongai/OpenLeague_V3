/**
 * Bounce validator.
 * Usage:  node tools/validate_bounce.mjs captures\cap_XXXX.ndjson
 *
 * Finds clean floor-bounce events in the capture (no car nearby, active play),
 * then integrates OUR ball physics (including floor collision) starting one
 * tick before the bounce and compares predicted vs recorded positions for
 * 60 ticks (0.5 s) afterwards.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepBall } from "../physics/ball.js";

const capturePath = process.argv[2];
if (!capturePath) {
  console.error("Usage: node tools/validate_bounce.mjs <capture.ndjson>");
  process.exit(1);
}

const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8")
  .trim()
  .split(/\r?\n/)
  .map((l) => JSON.parse(l));

const dt = 1 / C.tick_rate;
const R = C.ball.radius;
const FIELD = {
  halfWidthX: 4096, halfLengthY: 5120, ceiling: 2044,
  goalHalfWidth: 890, goalHeight: 642, goalDepth: 880,
};
const CAR_CLEAR = 300;
const WALL_MARGIN = 300;

const posErrors = [];
let events = 0;

function clearOfCars(i, j) {
  let prevBall = null;
  const prevCars = new Map();
  for (let k = i; k <= j; k++) {
    const t = ticks[k];
    if (t.phase !== "Active") return false;  // kickoff resets teleport the ball!
    const b = t.ball;
    if (!b) return false; // goal explosions can briefly remove the ball
    if (prevBall) {
      const jump = Math.hypot(b.p[0] - prevBall[0], b.p[1] - prevBall[1], b.p[2] - prevBall[2]);
      if (jump > 100) return false; // teleport
    }
    prevBall = b.p;
    for (const car of t.cars) {
      const prev = prevCars.get(car.player_id);
      if (prev) {
        const cj = Math.hypot(car.p[0] - prev[0], car.p[1] - prev[1], car.p[2] - prev[2]);
        if (cj > 100) return false; // car respawn/teleport
      }
      prevCars.set(car.player_id, car.p);
      const d = Math.hypot(car.p[0] - b.p[0], car.p[1] - b.p[1], car.p[2] - b.p[2]);
      if (d < CAR_CLEAR) return false;
    }
  }
  return true;
}

for (let i = 1; i < ticks.length - 60; i++) {
  const t0 = ticks[i - 1], t1 = ticks[i];
  if (t0.phase !== "Active" || t1.phase !== "Active") continue;
  const b0 = t0.ball, b1 = t1.ball;
  if (!b0 || !b1) continue;

  // floor bounce: at ground level, vz flips from falling to rising
  if (!(b0.p[2] < R + 2 && b1.p[2] < R + 2)) continue;
  if (!(b0.v[2] < -30 && b1.v[2] > 10)) continue;

  // stay clear of walls/ceiling for the whole window (floor-only test)
  let clean = true;
  for (let k = i - 1; k <= i + 60 && clean; k++) {
    const p = ticks[k].ball.p;
    if (Math.abs(p[0]) > 4096 - 91 - WALL_MARGIN) clean = false;
    if (Math.abs(p[1]) > 5120 - 91 - WALL_MARGIN) clean = false;
    if (p[2] > 2044 - 91 - WALL_MARGIN) clean = false;
  }
  if (!clean || !clearOfCars(i - 1, i + 60)) continue;

  // integrate from one tick before the bounce
  const sim = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
  stepBall(sim, dt, C, FIELD);
  events++;

  for (let k = 1; k <= 60; k++) {
    stepBall(sim, dt, C, FIELD);
    const rec = ticks[i + k].ball;
    posErrors.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
  }
  i += 60; // skip past this event's window
}

if (events === 0) {
  console.log("No clean floor-bounce events found in this capture.");
  process.exit(0);
}

posErrors.sort((a, b) => a - b);
const mean = (arr) => arr.reduce((x, y) => x + y, 0) / arr.length;
const pct = (p) => posErrors[Math.min(posErrors.length - 1, Math.floor(p * posErrors.length))].toFixed(2);

console.log(`Bounce validator — ${capturePath}`);
console.log(`  events: ${events} (${events * 60} tick comparisons over 0.5 s after each bounce)`);
console.log(`  position error (uu): mean ${mean(posErrors).toFixed(2)} | median ${pct(0.5)} | p95 ${pct(0.95)} | max ${posErrors[posErrors.length - 1].toFixed(2)}`);
console.log(`  verdict: ${mean(posErrors) < 10 ? "EXCELLENT" : mean(posErrors) < 30 ? "GOOD" : mean(posErrors) < 100 ? "NEEDS TUNING" : "MODEL WRONG"}`);
