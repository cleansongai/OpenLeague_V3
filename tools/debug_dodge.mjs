/**
 * Debug: replay one segment containing a recorded dodge, print sim vs recorded.
 * Usage: node tools/debug_dodge.mjs captures\cap_XXXX.ndjson
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stepCar } from "../physics/car.js";

const capturePath = process.argv[2];
const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);
const dt = 1 / C.tick_rate;

// find a full sequence: grounded start -> jump takeoff -> dodge press in air
let found = null;
for (let i = 21; i < ticks.length - 90 && !found; i++) {
  for (let ci = 0; ci < ticks[i].cars.length; ci++) {
    const c0 = ticks[i].cars[ci];
    if (!c0?.input || c0.p[2] > 25 || c0.input.j > 0.5) continue;
    // j press (takeoff) within next 20 ticks, then another press in air
    let takeoff = -1, dodge = -1;
    for (let k = 1; k < 70; k++) {
      const t = ticks[i + k];
      const car = t?.cars?.[ci];
      const prev = ticks[i + k - 1]?.cars?.[ci];
      if (!car?.input || !prev?.input) continue;
      const pressed = prev.input.j < 0.5 && car.input.j > 0.5;
      if (pressed && takeoff < 0 && car.p[2] < 40) takeoff = k;
      else if (pressed && takeoff > 0 && car.p[2] > 60) { dodge = k; break; }
    }
    if (takeoff > 0 && dodge > 0 && dodge - takeoff < 50) { found = [ci, i, takeoff, dodge]; break; }
  }
}
if (!found) { console.log("no jump->dodge sequence found"); process.exit(0); }
const [ci, i, takeoff, dodge] = found;
console.log(`sequence: start idx ${i}, takeoff +${takeoff}, dodge +${dodge} (car ${ci})`);

const car0 = ticks[i].cars[ci];
const sim = {
  pos: [...car0.p], vel: [...car0.v], rot: [...car0.rot],
  angVel: [...(car0.av || [0, 0, 0])], boost: car0.boost,
};
console.log("tick | frame | sim z  | rec z  | sim vz | rec vz | j | dodged | flipTimer | posErr");
for (let k = 0; k < 70; k++) {
  const input = ticks[i + k + 1]?.cars?.[ci]?.input ?? { t: 0, s: 0, j: 0, b: 0, h: 0, p: 0, y: 0, r: 0 };
  stepCar(sim, input, dt, C);
  const rec = ticks[i + k + 1].cars[ci];
  const err = rec ? Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]) : 0;
  if (k % 2 === 0 || (k >= takeoff - 2 && k <= dodge + 8)) {
    console.log(
      `${String(k).padStart(4)} | ${ticks[i + k + 1].frame} | ` +
      `${sim.pos[2].toFixed(1).padStart(6)} | ${(rec?.p[2] ?? 0).toFixed(1).padStart(6)} | ` +
      `${sim.vel[2].toFixed(0).padStart(6)} | ${(rec?.v[2] ?? 0).toFixed(0).padStart(6)} | ` +
      `${input.j.toFixed(0)} | ${String(sim.dodged ?? false).padStart(6)} | ${(sim.flipTimer ?? 0).toFixed(2).padStart(9)} | ${err.toFixed(0)}`
    );
  }
}
