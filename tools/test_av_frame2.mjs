/**
 * Angular-velocity convention solver: tries every hypothesis
 * (world/local frame) x (axis permutation) x (axis signs) and finds which
 * reproduces the recorded rotation when integrating from recorded states.
 * Usage: node tools/test_av_frame2.mjs captures\cap_XXXX.ndjson [horizon]
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { qFromEuler, eulerFromQuat, qMul, qRotate } from "../physics/car.js";

const capturePath = process.argv[2];
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);
const dt = 1 / 120;
const N = Number(process.argv[3] || 15);

const qNormalize = (q) => {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};

// collect clean mid-air samples
const samples = [];
for (let i = 1; i < ticks.length - N - 1; i++) {
  for (let ci = 0; ci < ticks[i].cars.length; ci++) {
    const car = ticks[i].cars[ci];
    if (!car.av) continue;
    const spin = Math.hypot(...car.av);
    if (spin < 1.0) continue;
    if (car.p[2] < 60) continue;
    let ok = ticks[i].phase === "Active";
    let prev = car.p;
    for (let k = 1; k <= N && ok; k++) {
      const c = ticks[i + k]?.cars?.[ci];
      const b = ticks[i + k]?.ball;
      if (!c || c.p[2] < 40) ok = false;
      else if (Math.hypot(c.p[0] - prev[0], c.p[1] - prev[1], c.p[2] - prev[2]) > 100) ok = false;
      else if (b && Math.hypot(c.p[0] - b.p[0], c.p[1] - b.p[1], c.p[2] - b.p[2]) < 250) ok = false;
      prev = c.p;
    }
    if (!ok) continue;
    samples.push([i, ci]);
    if (samples.length >= 300) break;
  }
  if (samples.length >= 300) break;
}
console.log(`samples: ${samples.length}`);

function angleDiff(a, b) {
  const qa = qFromEuler(a), qb = qFromEuler(b);
  const d = Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]);
  return 2 * Math.acos(Math.min(1, d));
}

const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const results = [];
for (const frame of ["world", "local"]) {
  for (const perm of PERMS) {
    for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) {
      const signs = [sx, sy, sz];
      let total = 0;
      for (const [i, ci] of samples) {
        const car = ticks[i].cars[ci];
        let q = qFromEuler(car.rot);
        for (let k = 0; k < N; k++) {
          const av = ticks[i + k].cars[ci].av;
          // apply permutation + signs
          const wv = [av[perm[0]] * signs[0], av[perm[1]] * signs[1], av[perm[2]] * signs[2]];
          const w = frame === "local" ? qRotate(q, wv) : wv;
          const wq = [w[0], w[1], w[2], 0];
          const dq = qMul(wq, q).map((v) => v * 0.5 * dt);
          q = qNormalize([q[0] + dq[0], q[1] + dq[1], q[2] + dq[2], q[3] + dq[3]]);
        }
        total += angleDiff(eulerFromQuat(q), ticks[i + N].cars[ci].rot);
      }
      results.push({ frame, perm, signs, err: total / samples.length });
    }
  }
}
results.sort((a, b) => a.err - b.err);
console.log("frame  perm        signs       rotErr(rad)");
for (const r of results.slice(0, 8)) {
  console.log(`${r.frame.padEnd(6)} [${r.perm}]  [${r.signs}]   ${r.err.toFixed(4)}`);
}
