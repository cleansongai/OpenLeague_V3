/**
 * Car wall-collision validator.
 * Usage: node tools/validate_carwall.mjs captures\cap_XXXX.ndjson
 *
 * Finds grounded cars approaching a side/back wall with meaningful normal
 * speed, replays through stepCar (which now has wall clamping) and reports
 * position error for 45 ticks around the contact. Also reports what the
 * error would be WITHOUT wall handling (simulated by disabling the clamp),
 * to show the improvement.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepCar, angVelFromRecorded } from "../physics/car.js";

const capturePath = process.argv[2];
const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);
const dt = 1 / C.tick_rate;

function onGround(c) { return c.p[2] < 50 && Math.abs(c.v[2]) < 60; }

// find wall-approach events: grounded car within 150uu of a wall, moving toward it
const events = [];
for (let i = 1; i < ticks.length - 60; i++) {
  for (let ci = 0; ci < (ticks[i].cars?.length || 0); ci++) {
    const car = ticks[i].cars[ci];
    if (!car?.input || !onGround(car)) continue;
    const margin = 150;
    const dW = 4096 - Math.abs(car.p[0]);
    const dL = 5120 - Math.abs(car.p[1]);
    let axis = null, sign = 0, gap = 0;
    if (dW < margin && Math.sign(car.v[0]) === Math.sign(car.p[0])) { axis = 0; sign = Math.sign(car.p[0]); gap = dW; }
    if (dL < margin && Math.sign(car.v[1]) === Math.sign(car.p[1]) && (gap === 0 || dL < gap)) {
      axis = 1; sign = Math.sign(car.p[1]); gap = dL;
    }
    if (axis === null) continue;
    const vn = Math.abs(car.v[axis]);
    if (vn < 300) continue;
    // clean window: active, continuous, same car alive
    let ok = true, prevP = null;
    for (let k = i - 20; k <= i + 45 && ok; k++) {
      const t = ticks[k];
      if (!t || t.phase !== "Active") ok = false;
      const c2 = t?.cars?.[ci];
      if (!c2 || c2.demolished || !c2.input) ok = false;
      if (prevP) {
        const j = Math.hypot(c2.p[0] - prevP[0], c2.p[1] - prevP[1], c2.p[2] - prevP[2]);
        if (j > 100) ok = false;
      }
      prevP = c2?.p;
    }
    if (!ok) continue;
    events.push([ci, i, axis, sign]);
    i += 60;
  }
}
console.log(`wall-approach events: ${events.length}`);
if (!events.length) process.exit(0);

function run(withWalls) {
  const CC = structuredClone(C);
  if (!withWalls) CC.car.wall_restitution = -1; // disable: never reflects (tunnels)
  const errs = [];
  for (const [ci, i] of events) {
    const car0 = ticks[i - 10].cars[ci];
    const sim = {
      pos: [...car0.p], vel: [...car0.v], rot: [...car0.rot],
      angVel: angVelFromRecorded(car0.av), boost: car0.boost,
    };
    for (let k = -10; k < 45; k++) {
      const input = ticks[i + k + 1]?.cars?.[ci]?.input ?? { t: 0, s: 0, j: 0, b: 0, h: 0, p: 0, y: 0, r: 0 };
      if (!withWalls) {
        // neutralize wall handling: teleport trick — disable via flag
        CC.car.__noWalls = true;
      }
      stepCar(sim, input, dt, CC);
      if (k >= 0) {
        const rec = ticks[i + k].cars[ci];
        errs.push(Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]));
      }
    }
  }
  return errs.reduce((a, b) => a + b, 0) / errs.length;
}

const withW = run(true);
const withoutW = run(false);
console.log(`with wall handling:    mean error ${withW.toFixed(1)} uu (45 ticks after contact)`);
console.log(`without wall handling: mean error ${withoutW.toFixed(1)} uu`);
