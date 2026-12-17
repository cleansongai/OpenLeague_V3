/**
 * Air-control tuner: calibrates aerial torque & angular damping using
 * segments where the car is airborne with active air-control inputs
 * (no dodge in the window, ball clear, continuous motion).
 * Usage: node tools/tune_aircontrol.mjs captures\cap_XXXX.ndjson
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepCar, qFromEuler, angVelFromRecorded } from "../physics/car.js";

const capturePath = process.argv[2];
const BASE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);

const dt = 1 / BASE.tick_rate;
const WINDOW = 60;
const HB = 42;

/**
 * Aerial segment: car starts already airborne (z > 60), stays airborne,
 * air-control inputs active (pitch/yaw/roll activity), no jump presses
 * (so no dodge interference), ball clear, continuous.
 */
function findAerialSegments() {
  const segs = [];
  for (let ci = 0; ci < (ticks[0].cars?.length || 0); ci++) {
    for (let i = 1; i < ticks.length - WINDOW; i++) {
      const c0 = ticks[i].cars?.[ci];
      if (!c0?.input || c0.p[2] < 60) continue;
      let ok = true, activity = 0, prevP = null;
      for (let k = i; k <= i + WINDOW && ok; k++) {
        const t = ticks[k];
        if (t.phase !== "Active") ok = false;
        const car = t.cars?.[ci];
        const ball = t.ball;
        if (!car || car.demolished || !car.input) ok = false;
        else {
          if (car.p[2] < 25) ok = false;              // landed: excluded
          if (car.input.j > 0.5) ok = false;          // no jump presses
          activity += Math.abs(car.input.p) + Math.abs(car.input.y) + Math.abs(car.input.r);
          if (ball) {
            const d = Math.hypot(car.p[0] - ball.p[0], car.p[1] - ball.p[1], car.p[2] - ball.p[2]);
            if (d < 250) ok = false;
          }
          if (prevP) {
            const jump = Math.hypot(car.p[0] - prevP[0], car.p[1] - prevP[1], car.p[2] - prevP[2]);
            if (jump > 100) ok = false;
          }
        }
        prevP = car?.p;
      }
      if (ok && activity > 20) segs.push([ci, i]);
      i += WINDOW;
    }
  }
  return segs;
}

function score(segs, patch) {
  const C = structuredClone(BASE);
  Object.assign(C.car, patch);
  const rotErrs = [];
  const posErrs = [];
  for (const [ci, i] of segs) {
    const car0 = ticks[i].cars[ci];
    const sim = {
      pos: [...car0.p], vel: [...car0.v], rot: [...car0.rot],
      angVel: angVelFromRecorded(car0.av), boost: car0.boost,
      prevJump: 0,
    };
    for (let k = 0; k < WINDOW; k++) {
      const input = ticks[i + k + 1]?.cars?.[ci]?.input ?? { t: 0, s: 0, j: 0, b: 0, h: 0, p: 0, y: 0, r: 0 };
      stepCar(sim, input, dt, C);
      const rec = ticks[i + k + 1].cars[ci];
      posErrs.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
      const qa = qFromEuler(sim.rot);
      const qb = qFromEuler(rec.rot);
      const d = Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]);
      rotErrs.push(2 * Math.acos(Math.min(1, d)));
    }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return { pos: mean(posErrs), rot: mean(rotErrs) };
}

const segs = findAerialSegments();
console.log(`aerial segments: ${segs.length}`);
if (!segs.length) { console.log("none found"); process.exit(0); }

const results = [];
const SIGNS = [];
for (const ps of [-1, 1]) for (const ys of [-1, 1]) for (const rs of [-1, 1]) SIGNS.push([ps, ys, rs]);
for (const [ps, ys, rs] of SIGNS) {
  const s = score(segs, {
    air_torque: 12.46, air_ang_damping: 2.5,
    air_pitch_sign: ps, air_yaw_sign: ys, air_roll_sign: rs,
  });
  results.push({ ps, ys, rs, ...s, combined: s.pos + 150 * s.rot });
}
results.sort((a, b) => a.combined - b.combined);
console.log("  pitch  yaw  roll   posErr  rotErr(rad)");
for (const r of results.slice(0, 8)) {
  console.log(`  ${r.ps}    ${r.ys}    ${r.rs}    ${r.pos.toFixed(1)}   ${r.rot.toFixed(3)}`);
}
const b = results[0];
console.log(`\nBEST SIGNS: pitch=${b.ps} yaw=${b.ys} roll=${b.rs} (pos ${b.pos.toFixed(1)} uu, rot ${b.rot.toFixed(3)} rad)`);

// then refine per-axis torque & damping with the winning signs
const results2 = [];
for (const tp of [6, 9.11, 12.46, 15]) {
  for (const ty of [6, 9.11, 12.46, 15]) {
    for (const tr2 of [6, 9.11, 12.46, 15]) {
      const s = score(segs, {
        air_torque_pitch: tp, air_torque_yaw: ty, air_torque_roll: tr2,
        air_ang_damping: 1.0,
        air_pitch_sign: b.ps, air_yaw_sign: b.ys, air_roll_sign: b.rs,
      });
      results2.push({ tp, ty, tr: tr2, ...s, combined: s.pos + 150 * s.rot });
    }
  }
}
results2.sort((a, b2) => a.combined - b2.combined);
console.log("\n  t_pitch  t_yaw  t_roll  posErr  rotErr(rad)");
for (const r of results2.slice(0, 6)) {
  console.log(`  ${String(r.tp).padStart(7)}  ${String(r.ty).padStart(6)}  ${String(r.tr).padStart(6)}  ${r.pos.toFixed(1)}   ${r.rot.toFixed(3)}`);
}
const w = results2[0];
console.log(`\nFINAL: pitch=${w.tp} yaw=${w.ty} roll=${w.tr} (pos ${w.pos.toFixed(1)} uu, rot ${w.rot.toFixed(3)} rad)`);
