/**
 * Air physics tuner: tunes flip rate/time/sign and air-control constants
 * using segments that contain at least one dodge or aerial maneuver.
 * Usage: node tools/tune_air.mjs captures\cap_XXXX.ndjson
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepCar, qFromEuler } from "../physics/car.js";

const capturePath = process.argv[2];
const BASE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);

const dt = 1 / BASE.tick_rate;
const WINDOW = 120; // 1 s: enough to include takeoff + dodge + flip
const HB = 42;
const SUBSAMPLE = 3;

function findAirSegments() {
  const segs = [];
  for (let ci = 0; ci < (ticks[0].cars?.length || 0); ci++) {
    for (let i = 1; i < ticks.length - WINDOW; i++) {
      // must start grounded so the state machine begins cleanly
      if (ticks[i].cars?.[ci]?.p[2] > 30) continue;
      let ok = true, hasAir = false, prevP = null;
      for (let k = i; k <= i + WINDOW && ok; k++) {
        const t = ticks[k];
        if (t.phase !== "Active") ok = false;
        const car = t.cars?.[ci];
        const ball = t.ball;
        if (!car || car.demolished || !car.input) ok = false;
        else {
          if (car.p[2] > 60) hasAir = true;
          if (Math.abs(car.p[0]) > 4096 - HB - 100) ok = false;
          if (Math.abs(car.p[1]) > 5120 - HB - 100) ok = false;
          if (car.p[2] > 1800) ok = false;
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
      if (ok && hasAir) segs.push([ci, i]);
      i += WINDOW;
    }
  }
  return segs.filter((_, idx) => idx % SUBSAMPLE === 0);
}

function score(segs, patch) {
  const C = structuredClone(BASE);
  C.car.yaw_sign = 1;
  Object.assign(C.car, patch);
  const errs = [];
  const rotErrs = [];
  for (const [ci, i] of segs) {
    const car0 = ticks[i].cars[ci];
    const sim = {
      pos: [...car0.p], vel: [...car0.v], rot: [...car0.rot],
      angVel: [...(car0.av || [0, 0, 0])], boost: car0.boost,
    };
    for (let k = 0; k < WINDOW; k++) {
      const input = ticks[i + k + 1]?.cars?.[ci]?.input ?? { t: 0, s: 0, j: 0, b: 0, h: 0, p: 0, y: 0, r: 0 };
      stepCar(sim, input, dt, C);
      const rec = ticks[i + k + 1].cars[ci];
      errs.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
      // orientation error (radians): angle between the two rotations
      const qa = qFromEuler(sim.rot);
      const qb = qFromEuler(rec.rot);
      const d = Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]);
      rotErrs.push(2 * Math.acos(Math.min(1, d)));
    }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return { pos: mean(errs), rot: mean(rotErrs) };
}

const segs = findAirSegments();
console.log(`air segments (subsampled): ${segs.length}`);
if (!segs.length) { console.log("none found"); process.exit(0); }

const results = [];
for (const fs of [-1, 1]) {
  for (const fr of [5.5, 6.0, 6.5, 7.0, 7.5]) {
    for (const ft of [0.45, 0.6, 0.75, 0.9]) {
      for (const ad of [2.5, 3.5, 4.5]) {
        const s = score(segs, { flip_sign: fs, flip_rate: fr, flip_time: ft, air_ang_damping: ad });
        results.push({ fs, fr, ft, ad, ...s, combined: s.pos + 150 * s.rot });
      }
    }
  }
}
results.sort((a, b) => a.combined - b.combined);
console.log("  sign  rate  time  damp   posErr  rotErr(rad)");
for (const r of results.slice(0, 10)) {
  console.log(`  ${r.fs}   ${r.fr.toFixed(2)}  ${r.ft.toFixed(2)}  ${r.ad.toFixed(1)}   ${r.pos.toFixed(1)}   ${r.rot.toFixed(3)}`);
}
const b = results[0];
console.log(`\nBEST: flip_sign=${b.fs} flip_rate=${b.fr} flip_time=${b.ft} air_ang_damping=${b.ad} (pos ${b.pos.toFixed(1)} uu, rot ${b.rot.toFixed(3)} rad)`);
