/**
 * Car-ball touch validator.
 * Usage: node tools/validate_ballcar.mjs captures\cap_XXXX.ndjson
 *
 * Finds clean touch events, replays the BALL through our physics (stepBall +
 * applyCarBallTouch driven by the recorded car kinematics) and compares
 * predicted vs recorded ball trajectory for 30 ticks after the touch.
 * Sweeps the impulse scale K.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepBall } from "../physics/ball.js";
import { applyCarBallTouch, obbContact } from "../physics/ballcar.js";
import { carAxes, angVelFromRecorded } from "../physics/car.js";

const capturePath = process.argv[2];
const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);
const dt = 1 / C.tick_rate;
const R = C.ball.radius;

// ---- find touch events: intervals where ball-car OBB gap < 20 ----
function carOf(ci, t) {
  const c = t.cars?.[ci];
  const b = t.ball;
  if (!c || !b) return null;
  return { pos: c.p, vel: c.v, rot: c.rot, angVel: angVelFromRecorded(c.av), boost: c.boost };
}
function distOf(carRec, ballRec) {
  const { dist } = obbContact(carRec, ballRec);
  return dist;
}

const events = [];
for (let ci = 0; ci < (ticks[0].cars?.length || 0); ci++) {
  let inTouch = false, start = -1;
  for (let i = 1; i < ticks.length; i++) {
    const t = ticks[i];
    if (t.phase !== "Active" || !t.ball || !t.cars?.[ci] || t.cars[ci].demolished) {
      if (inTouch) { inTouch = false; }
      continue;
    }
    const car = carOf(ci, t);
    const d = distOf(car, { pos: t.ball.p });
    const touching = d < R + 20;
    if (touching && !inTouch) { inTouch = true; start = i - 1; }
    else if (!touching && inTouch) {
      inTouch = false;
      if (i - start <= 40 && start >= 0) events.push([ci, start, i]);
    }
  }
}

// clean filter: no other car near the ball across [start, start+30 after]
function cleanEvent(ci, s, e) {
  for (let k = s; k <= e + 30; k++) {
    const t = ticks[k];
    if (!t || t.phase !== "Active") return false;
    const ball = t.ball;
    if (!ball) return false;
    for (let cj = 0; cj < t.cars.length; cj++) {
      if (cj === ci) continue;
      const d = Math.hypot(t.cars[cj].p[0] - ball.p[0], t.cars[cj].p[1] - ball.p[1], t.cars[cj].p[2] - ball.p[2]);
      if (d < 250) return false;
    }
    if (ball.p[2] < R + 2) return false;
  }
  return true;
}

const clean = events.filter(([ci, s, e]) => cleanEvent(ci, s, e));
console.log(`touch events: ${events.length}, clean: ${clean.length}`);
if (!clean.length) process.exit(0);

function score(Kh, Kz, mode) {
  const CC = structuredClone(C);
  CC.ball.touch_impulse_scale_h = Kh;
  CC.ball.touch_impulse_scale_z = Kz;
  CC.ball.touch_normal_mode = mode;
  const errs = [];
  let fired = 0, noContact = 0;
  for (const [ci, s, e] of clean) {
    const b0 = ticks[s].ball;
    if (!b0) continue;
    const ball = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
    const pair = { inTouch: false };
    let prevBall = [...b0.p];
    let contactSeen = false;
    for (let k = s; k <= e + 30; k++) {
      const t = ticks[k];
      const car = carOf(ci, t);
      const carPrevP = ticks[k - 1]?.cars?.[ci]?.p ?? car.pos;
      const rec = { pos: [...t.ball.p], vel: [...t.ball.v] };
      if (k > s) {
        const { dist } = obbContact(car, ball);
        if (dist <= R) contactSeen = true;
        applyCarBallTouch(car, ball, { ball: [...prevBall], car: [...carPrevP] }, pair, CC, dt);
        prevBall = [...ball.pos];
        stepBall(ball, dt, CC, {
          halfWidthX: 4096, halfLengthY: 5120, ceiling: 2044,
          goalHalfWidth: 890, goalHeight: 642, goalDepth: 880,
        });
      }
      if (k > e) {
        errs.push(Math.hypot(ball.pos[0] - rec.pos[0], ball.pos[1] - rec.pos[1], ball.pos[2] - rec.pos[2]));
      }
    }
    if (contactSeen) fired++;
    else noContact++;
  }
  console.log(`  (contact seen in ${fired}/${clean.length} events)`);
  return errs.reduce((a, b2) => a + b2, 0) / errs.length;
}

for (const [Kh, Kz] of [[0.7, 1.0], [0.55, 1.0], [0.4, 1.0], [0.55, 0.7], [0.4, 0.7], [0.55, 0.5]]) {
  console.log(`Kh×${Kh} Kz×${Kz}: mean error after touch: ${score(Kh, Kz, "c2c").toFixed(1)} uu`);
}
