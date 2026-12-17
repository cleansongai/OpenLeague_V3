/**
 * Car parameter tuner (ground driving).
 * Usage: node tools/tune_car.mjs captures\cap_XXXX.ndjson
 *
 * Grid-searches curvature scale and lateral grip, scoring with the same
 * closed-loop method as validate_car.mjs (position error over 0.5 s).
 * Uses a subsample of segments to keep runtime reasonable.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepCarGround } from "../physics/car.js";

const capturePath = process.argv[2];
const BASE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);

const dt = 1 / BASE.tick_rate;
const WINDOW = 60;
const HB = 42;
const SUBSAMPLE = 5; // every Nth segment

function onGround(c) {
  return c.p[2] < 50 && Math.abs(c.v[2]) < 60;
}

const segs = [];
for (let ci = 0; ci < (ticks[0].cars?.length || 0); ci++) {
  for (let i = 1; i < ticks.length - WINDOW; i++) {
    let ok = true;
    for (let k = i; k <= i + WINDOW && ok; k++) {
      const t = ticks[k];
      if (t.phase !== "Active") ok = false;
      const car = t.cars?.[ci];
      if (!car || car.demolished || !car.input || !onGround(car)) ok = false;
      else if (Math.abs(car.p[0]) > 4096 - HB - 100) ok = false;
      else if (Math.abs(car.p[1]) > 5120 - HB - 100) ok = false;
    }
    if (ok) segs.push([ci, i]);
    i += WINDOW;
  }
}
const sampled = segs.filter((_, idx) => idx % SUBSAMPLE === 0);
console.log(`segments: ${segs.length}, using ${sampled.length}`);

function score(curvatureScale, lateralFriction) {
  const C = structuredClone(BASE);
  C.car.yaw_sign = 1;
  C.car.lateral_friction = lateralFriction;
  C.car.curvature_table = BASE.car.curvature_table.map(
    ([v, k]) => [v, k * curvatureScale]
  );
  const errs = [];
  for (const [ci, i] of sampled) {
    const car0 = ticks[i].cars[ci];
    const sim = {
      pos: [...car0.p], vel: [...car0.v], rot: [...car0.rot],
      angVel: [...(car0.av || [0, 0, 0])], boost: car0.boost,
    };
    for (let k = 0; k < WINDOW; k++) {
      const input = ticks[i + k + 1]?.cars?.[ci]?.input ?? ticks[i + k]?.cars?.[ci]?.input;
      stepCarGround(sim, input, dt, C);
      const rec = ticks[i + k + 1].cars[ci];
      errs.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
    }
  }
  return errs.reduce((a, b) => a + b, 0) / errs.length;
}

const results = [];
for (const cs of [0.85, 0.9, 0.95, 1.0, 1.05, 1.1]) {
  for (const lf of [4, 6, 8, 10, 12, 15]) {
    const m = score(cs, lf);
    results.push({ cs, lf, m });
  }
}
results.sort((a, b) => a.m - b.m);
console.log("  curv   grip   meanErr(uu)");
for (const r of results.slice(0, 10)) {
  console.log(`  ${r.cs.toFixed(2)}  ${String(r.lf).padStart(4)}   ${r.m.toFixed(2)}`);
}
console.log(`\nBEST: curvature_scale=${results[0].cs} lateral_friction=${results[0].lf} (mean ${results[0].m.toFixed(2)} uu)`);
