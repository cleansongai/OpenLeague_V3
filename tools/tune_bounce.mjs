/**
 * Bounce parameter tuner.
 * Usage: node tools/tune_bounce.mjs captures\cap_XXXX.ndjson
 *
 * Grid-searches restitution and bounce_slip_keep, scoring each combo with the
 * same method as validate_bounce.mjs (position error over 0.5 s after each
 * clean floor bounce). Prints the leaderboard and the best parameters.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepBall } from "../physics/ball.js";

const capturePath = process.argv[2];
if (!capturePath) {
  console.error("Usage: node tools/tune_bounce.mjs <capture.ndjson>");
  process.exit(1);
}

const BASE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);

const dt = 1 / BASE.tick_rate;
const R = BASE.ball.radius;
const FIELD = {
  halfWidthX: 4096, halfLengthY: 5120, ceiling: 2044,
  goalHalfWidth: 890, goalHeight: 642, goalDepth: 880,
};

// collect clean bounce events once (independent of parameters)
const events = [];
for (let i = 1; i < ticks.length - 60; i++) {
  const t0 = ticks[i - 1], t1 = ticks[i];
  if (t0.phase !== "Active" || t1.phase !== "Active") continue;
  const b0 = t0.ball, b1 = t1.ball;
  if (!b0 || !b1) continue;
  if (!(b0.p[2] < R + 2 && b1.p[2] < R + 2)) continue;
  if (!(b0.v[2] < -30 && b1.v[2] > 10)) continue;

  // clean window: active phase, ball present and continuous (no teleports),
  // cars continuous, clear of walls/ceiling and of every car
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
        if (jump > 100) clean = false; // teleport (kickoff reset etc.)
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
        if (cj > 100) clean = false; // car respawn/teleport
      }
      prevCars.set(car.player_id, car.p);
      const d = Math.hypot(car.p[0] - p[0], car.p[1] - p[1], car.p[2] - p[2]);
      if (d < 300) clean = false;
    }
  }
  if (clean) events.push(i);
  i += 60;
}
console.log(`clean bounce events: ${events.length}`);

function score(restitution, slipKeep) {
  const C = structuredClone(BASE);
  C.ball.restitution = restitution;
  C.ball.bounce_slip_keep = slipKeep;
  const errs = [];
  for (const i of events) {
    const b0 = ticks[i - 1].ball;
    const sim = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
    stepBall(sim, dt, C, FIELD);
    for (let k = 1; k <= 60; k++) {
      stepBall(sim, dt, C, FIELD);
      const rec = ticks[i + k].ball;
      errs.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
    }
  }
  return errs.reduce((a, b) => a + b, 0) / errs.length;
}

const REST = [0.50, 0.53, 0.547, 0.57, 0.60];
const SLIP = [0.70, 0.80, 0.85, 0.90, 0.95, 1.0];

const results = [];
for (const e of REST) {
  for (const s of SLIP) {
    const m = score(e, s);
    results.push({ e, s, m });
  }
}
results.sort((a, b) => a.m - b.m);
console.log("   rest   slip   meanErr(uu)");
for (const r of results.slice(0, 8)) {
  console.log(`   ${r.e.toFixed(3)}  ${r.s.toFixed(2)}   ${r.m.toFixed(2)}`);
}
console.log(`\nBEST: restitution=${results[0].e} slip_keep=${results[0].s} (mean ${results[0].m.toFixed(2)} uu)`);
