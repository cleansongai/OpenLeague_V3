/**
 * Per-event car-ball touch debugger: replays a few touch events one by one
 * and prints sim vs recorded ball state around the impulse, to find why the
 * model's error is large and K-insensitive.
 * Usage: node tools/debug_touch.mjs captures\cap_XXXX.ndjson
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepBall } from "../physics/ball.js";
import { applyCarBallTouch, obbContact } from "../physics/ballcar.js";
import { angVelFromRecorded } from "../physics/car.js";

const capturePath = process.argv[2];
const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);
const dt = 1 / C.tick_rate;
const R = C.ball.radius;

function carOf(ci, t) {
  const c = t.cars?.[ci];
  const b = t.ball;
  if (!c || !b) return null;
  return { pos: c.p, vel: c.v, rot: c.rot, angVel: angVelFromRecorded(c.av), boost: c.boost };
}

// find touch events (same as validator)
const events = [];
for (let ci = 0; ci < (ticks[0].cars?.length || 0); ci++) {
  let inTouch = false, start = -1;
  for (let i = 1; i < ticks.length; i++) {
    const t = ticks[i];
    if (t.phase !== "Active" || !t.ball || !t.cars?.[ci] || t.cars[ci].demolished) {
      inTouch = false;
      continue;
    }
    const car = carOf(ci, t);
    const d = obbContact(car, { pos: t.ball.p }).dist;
    if (d < R + 20 && !inTouch) { inTouch = true; start = i - 1; }
    else if (d >= R + 20 && inTouch) {
      inTouch = false;
      if (i - start <= 40 && start >= 0) events.push([ci, start, i]);
    }
  }
}

function cleanEvent(ci, s, e) {
  for (let k = s; k <= e + 30; k++) {
    const t = ticks[k];
    if (!t || t.phase !== "Active" || !t.ball) return false;
    for (let cj = 0; cj < t.cars.length; cj++) {
      if (cj === ci) continue;
      const d = Math.hypot(t.cars[cj].p[0] - t.ball.p[0], t.cars[cj].p[1] - t.ball.p[1], t.cars[cj].p[2] - t.ball.p[2]);
      if (d < 250) return false;
    }
    if (t.ball.p[2] < R + 2) return false;
  }
  return true;
}

const clean = events.filter(([ci, s, e]) => cleanEvent(ci, s, e));
console.log(`events: ${events.length}, clean: ${clean.length}\n`);

// debug the first N events in detail
for (const [ci, s, e] of clean.slice(0, 6)) {
  const b0 = ticks[s].ball;
  const ball = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
  const pair = { inTouch: false };
  console.log(`=== event idx ${s}..${e} (car ${ci}) ===`);
  console.log("k | recDist | simDist | vrelN(sim) | fired | simBallVel -> recBallVel");
  for (let k = s; k <= e + 5; k++) {
    const t = ticks[k];
    const car = carOf(ci, t);
    const rec = t.ball;
    const recDist = ballCarContact(car, { pos: rec.p }).dist;
    let simDist = obbContact(car, ball).dist;
    let vrelN = null, fired = false;
    if (k > s) {
      const vrel = [ball.vel[0] - car.vel[0], ball.vel[1] - car.vel[1], ball.vel[2] - car.vel[2]];
      const n = obbContact(car, ball).n;
      vrelN = n ? vrel[0] * n[0] + vrel[1] * n[1] + vrel[2] * n[2] : null;
      fired = applyCarBallTouch(car, ball, pair, C, dt);
      stepBall(ball, dt, C, { halfWidthX: 4096, halfLengthY: 5120, ceiling: 2044, goalHalfWidth: 890, goalHeight: 642, goalDepth: 880 });
      simDist = obbContact(car, ball).dist;
    }
    const simV = `(${ball.vel[0].toFixed(0)},${ball.vel[1].toFixed(0)},${ball.vel[2].toFixed(0)})`;
    const recV = `(${rec.v[0].toFixed(0)},${rec.v[1].toFixed(0)},${rec.v[2].toFixed(0)})`;
    console.log(`${k - s} | ${recDist?.toFixed(0) ?? "-"} | ${simDist?.toFixed(0) ?? "-"} | ${vrelN === null ? "-" : vrelN.toFixed(0)} | ${fired ? "YES" : "-"} | ${simV} vs ${recV}`);
  }
}
