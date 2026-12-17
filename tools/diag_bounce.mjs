/**
 * Bounce error diagnostic.
 * Usage: node tools/diag_bounce.mjs captures\cap_XXXX.ndjson
 *
 * For each clean bounce event, tracks how the position error grows over time
 * and correlates it with the ball's spin, to tell apart:
 *   A) bounce-impulse error  -> error jumps immediately after the bounce
 *   B) flight/roll error     -> error grows steadily afterwards
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepBall } from "../physics/ball.js";

const capturePath = process.argv[2];
const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);

const dt = 1 / C.tick_rate;
const R = C.ball.radius;
const FIELD = {
  halfWidthX: 4096, halfLengthY: 5120, ceiling: 2044,
  goalHalfWidth: 890, goalHeight: 642, goalDepth: 880,
};

const events = [];
for (let i = 1; i < ticks.length - 60; i++) {
  const t0 = ticks[i - 1], t1 = ticks[i];
  if (t0.phase !== "Active" || t1.phase !== "Active") continue;
  const b0 = t0.ball, b1 = t1.ball;
  if (!b0 || !b1) continue;
  if (!(b0.p[2] < R + 2 && b1.p[2] < R + 2)) continue;
  if (!(b0.v[2] < -30 && b1.v[2] > 10)) continue;
  let clean = true;
  let prevBall = null;
  const prevCars = new Map();
  for (let k = i - 1; k <= i + 60 && clean; k++) {
    const t = ticks[k];
    if (t.phase !== "Active") clean = false;
    const b = t.ball;
    if (!b) {
      clean = false; // goal explosions can briefly remove the ball
    } else {
      if (prevBall) {
        const jump = Math.hypot(b.p[0] - prevBall[0], b.p[1] - prevBall[1], b.p[2] - prevBall[2]);
        if (jump > 100) clean = false;
      }
      prevBall = b.p;
    }
    const p = b ? b.p : [0, 0, 0];
    if (Math.abs(p[0]) > 4096 - 91 - 300) clean = false;
    if (Math.abs(p[1]) > 5120 - 91 - 300) clean = false;
    if (p[2] > 2044 - 91 - 300) clean = false;
    for (const car of t.cars) {
      const prev = prevCars.get(car.player_id);
      if (prev) {
        const cj = Math.hypot(car.p[0] - prev[0], car.p[1] - prev[1], car.p[2] - prev[2]);
        if (cj > 100) clean = false;
      }
      prevCars.set(car.player_id, car.p);
      const d = Math.hypot(car.p[0] - p[0], car.p[1] - p[1], car.p[2] - p[2]);
      if (d < 300) clean = false;
    }
  }
  if (clean) events.push(i);
  i += 60;
}

const MARKS = [1, 5, 10, 20, 40, 60];
const buckets = Object.fromEntries(MARKS.map((m) => [m, []]));
let vzErrs = [], vhErrs = [];

for (const i of events) {
  const b0 = ticks[i - 1].ball;
  const sim = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
  stepBall(sim, dt, C, FIELD);
  for (let k = 1; k <= 60; k++) {
    stepBall(sim, dt, C, FIELD);
    const rec = ticks[i + k].ball;
    const e = Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]);
    if (MARKS.includes(k)) buckets[k].push(e);
    if (k === 60) {
      vhErrs.push(Math.hypot(sim.vel[0] - rec.v[0], sim.vel[1] - rec.v[1]));
      vzErrs.push(Math.abs(sim.vel[2] - rec.v[2]));
    }
  }
  // event report line
  const spin0 = Math.hypot(...(b0.av || [0, 0, 0]));
  const vh0 = Math.hypot(b0.v[0], b0.v[1]);
  console.log(
    `event @tick ${ticks[i].frame}: spin_in=${spin0.toFixed(2)} rad/s vh_in=${vh0.toFixed(0)} ` +
    `vz_in=${b0.v[2].toFixed(0)} | err@1,10,60: ` +
    `${buckets[1][buckets[1].length - 1].toFixed(1)},${buckets[10][buckets[10].length - 1].toFixed(1)},${buckets[60][buckets[60].length - 1].toFixed(1)} uu`
  );
}

const mean = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : "-");
console.log(`\nmean error by tick:  ${MARKS.map((m) => `@${m}:${mean(buckets[m])}`).join("  ")}`);
console.log(`@60: horizontal vel err mean ${mean(vhErrs)} uu/s | vertical vel err mean ${mean(vzErrs)} uu/s`);
