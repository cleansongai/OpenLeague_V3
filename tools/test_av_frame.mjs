/**
 * Angular-velocity frame test: from a recorded car state, integrate rotation
 * using the recorded angVel interpreted as (A) world-frame and (B) local-frame,
 * and see which reproduces the recorded rotation 10-30 ticks later.
 * Usage: node tools/test_av_frame.mjs captures\cap_XXXX.ndjson
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { qFromEuler, eulerFromQuat, qMul, qRotate, carAxes } from "../physics/car.js";

const qNormalize = (q) => {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};

const capturePath = process.argv[2];
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);
const dt = 1 / 120;

const N = Number(process.argv[3] || 20);

let errWorld = [], errLocal = [];
let checked = 0;

for (let i = 1; i < ticks.length - N; i++) {
  for (let ci = 0; ci < ticks[i].cars.length; ci++) {
    const car = ticks[i].cars[ci];
    if (!car.av || !car.rot) continue;
    const spin = Math.hypot(...car.av);
    if (spin < 0.5) continue;               // need actual rotation
    if (car.p[2] < 30) continue;            // airborne only (no ground clamping)
    // continuity + no ball nearby + active
    let ok = ticks[i].phase === "Active";
    let prev = car.p;
    for (let k = 1; k <= N && ok; k++) {
      const c = ticks[i + k]?.cars?.[ci];
      if (!c || c.p[2] < 25) ok = false;
      else if (Math.hypot(c.p[0] - prev[0], c.p[1] - prev[1], c.p[2] - prev[2]) > 100) ok = false;
      prev = c.p;
    }
    if (!ok) continue;

    checked++;

    // (A) world-frame integration: q' = q + 0.5 dt (w_world ⊗ q)
    let qA = qFromEuler(car.rot);
    for (let k = 0; k < N; k++) {
      const w = ticks[i + k].cars[ci].av;
      const wq = [w[0], w[1], w[2], 0];
      const dq = qMul(wq, qA).map((v) => v * 0.5 * dt);
      qA = qNormalize([qA[0] + dq[0], qA[1] + dq[1], qA[2] + dq[2], qA[3] + dq[3]]);
    }
    const rotA = eulerFromQuat(qA);

    // (B) local-frame integration: w_world = q · w_local
    let qB = qFromEuler(car.rot);
    for (let k = 0; k < N; k++) {
      const wl = ticks[i + k].cars[ci].av;
      const ww = qRotate(qB, wl);
      const wq = [ww[0], ww[1], ww[2], 0];
      const dq = qMul(wq, qB).map((v) => v * 0.5 * dt);
      qB = qNormalize([qB[0] + dq[0], qB[1] + dq[1], qB[2] + dq[2], qB[3] + dq[3]]);
    }
    const rotB = eulerFromQuat(qB);

    const rec = ticks[i + N].cars[ci].rot;
    const angleDiff = (a, b) => {
      const qa = qFromEuler(a), qb = qFromEuler(b);
      const d = Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]);
      return 2 * Math.acos(Math.min(1, d));
    };
    errWorld.push(angleDiff(rotA, rec));
    errLocal.push(angleDiff(rotB, rec));

    if (checked >= 400) break;
  }
  if (checked >= 400) break;
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log(`samples: ${checked} | horizon: ${N} ticks (${(N / 120).toFixed(2)} s)`);
console.log(`rotation error (rad): world-frame av: mean ${mean(errWorld).toFixed(4)} | local-frame av: mean ${mean(errLocal).toFixed(4)}`);
console.log(mean(errWorld) < mean(errLocal) ? "=> av is WORLD-frame" : "=> av is LOCAL-frame");
