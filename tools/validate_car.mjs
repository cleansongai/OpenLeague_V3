/**
 * Closed-loop car validator (ground driving).
 * Usage: node tools/validate_car.mjs captures\cap_XXXX.ndjson
 *
 * Replays the recorded controller INPUTS through OUR ground-driving physics
 * and compares predicted vs recorded car trajectories tick by tick.
 * Sweeps the input-timing offset and steering-sign convention to find which
 * convention matches the real game.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepCar, angVelFromRecorded } from "../physics/car.js";

const capturePath = process.argv[2];
if (!capturePath) {
  console.error("Usage: node tools/validate_car.mjs <capture.ndjson>");
  process.exit(1);
}

const BASE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);

const dt = 1 / BASE.tick_rate;
const WINDOW = 60; // 0.5 s
const HB = 42;     // car hitbox half-width-ish (walls clearance uses this)

function onGround(c) {
  return c.p[2] < 50 && Math.abs(c.v[2]) < 60;
}

/** ball must stay far from the car for the whole window (car-ball contact is a separate model) */
function ballClear(ci, i, j) {
  for (let k = i; k <= j; k++) {
    const t = ticks[k];
    const car = t.cars?.[ci];
    const ball = t.ball;
    if (!car || !ball) return false;
    const d = Math.hypot(car.p[0] - ball.p[0], car.p[1] - ball.p[1], car.p[2] - ball.p[2]);
    if (d < 250) return false;
  }
  return true;
}

/** collect clean segments: (carIdx, startIdx) — ground OR air, but continuous */
function findSegments() {
  const segs = [];
  for (let ci = 0; ci < (ticks[0].cars?.length || 0); ci++) {
    for (let i = 1; i < ticks.length - WINDOW; i++) {
      let ok = true;
      let prevP = null;
      for (let k = i; k <= i + WINDOW && ok; k++) {
        const t = ticks[k];
        if (t.phase !== "Active") ok = false;
        const car = t.cars?.[ci];
        if (!car || car.demolished || !car.input) ok = false;
        else if (Math.abs(car.p[0]) > 4096 - HB - 100) ok = false;
        else if (Math.abs(car.p[1]) > 5120 - HB - 100) ok = false;
        else if (car.p[2] > 1800) ok = false; // no wall/ceiling interactions
        else if (prevP) {
          const jump = Math.hypot(car.p[0] - prevP[0], car.p[1] - prevP[1], car.p[2] - prevP[2]);
          if (jump > 100) ok = false; // respawn/teleport
        }
        prevP = car?.p;
      }
      if (ok && ballClear(ci, i, i + WINDOW)) segs.push([ci, i]);
      i += WINDOW; // skip ahead
    }
  }
  return segs;
}

function run(segs, offset, yawSign) {
  const C = structuredClone(BASE);
  C.car.yaw_sign = yawSign;
  const posErrs = [];
  const velErrs = [];
  for (const [ci, i] of segs) {
    const car0 = ticks[i].cars[ci];
    const sim = {
      pos: [...car0.p], vel: [...car0.v], rot: [...car0.rot],
      angVel: angVelFromRecorded(car0.av), boost: car0.boost,
    };
    for (let k = 0; k < WINDOW; k++) {
      const input = ticks[i + k + offset]?.cars?.[ci]?.input ?? { t: 0, s: 0, j: 0, b: 0, h: 0, p: 0, y: 0, r: 0 };
      stepCar(sim, input, dt, C);
      const rec = ticks[i + k + 1].cars[ci];
      posErrs.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
      velErrs.push(Math.hypot(sim.vel[0] - rec.v[0], sim.vel[1] - rec.v[1], sim.vel[2] - rec.v[2]));
    }
  }
  return { posErrs, velErrs };
}

function report(label, { posErrs, velErrs }) {
  const sorted = [...posErrs].sort((a, b) => a - b);
  const vs = [...velErrs].sort((a, b) => a - b);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const p = (arr, q) => arr[Math.min(arr.length - 1, Math.floor(q * arr.length))];
  console.log(`${label}: mean pos err ${mean(posErrs).toFixed(1)} | median ${p(sorted, 0.5).toFixed(1)} | p95 ${p(sorted, 0.95).toFixed(1)} | vel err mean ${mean(velErrs).toFixed(0)} uu/s`);
}

const segs = findSegments();
console.log(`clean ground-driving segments: ${segs.length}`);
if (segs.length === 0) {
  console.log("no segments found");
  process.exit(0);
}

console.log("\n--- input timing offset sweep (yaw_sign=-1) ---");
for (const offset of [0, 1, 2]) {
  report(`offset ${offset}`, run(segs, offset, -1));
}

console.log("\n--- steering sign convention (best offset) ---");
for (const sign of [-1, 1]) {
  report(`yaw_sign ${sign}`, run(segs, 1, sign));
}
