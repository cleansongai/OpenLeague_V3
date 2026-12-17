/**
 * Car axes diagnostic: validates the rotator -> forward/right/up convention
 * directly against recorded motion.
 *
 * For ground cars with significant speed:
 *   - dot(vel, forward) should be ~ +|vel| for forward-driving, ~ -|vel| while reversing
 *   - dot(vel, right) should be ~ 0 (cars mostly don't slide sideways)
 * If dot(vel, forward) is mostly NEGATIVE, our forward axis is flipped.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { carAxes } from "../physics/car.js";

const capturePath = process.argv[2];
const C = JSON.parse(
  readFileSync(fileURLToPath(new URL("../physics/constants.json", import.meta.url)), "utf-8")
);
const ticks = readFileSync(capturePath, "utf-8").trim().split(/\r?\n/).map(JSON.parse);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

let fwdPos = 0, fwdNeg = 0, rightBig = 0, total = 0;
const fwdRatios = [];
let sample = null;

for (const t of ticks) {
  if (t.phase !== "Active") continue;
  for (const car of t.cars || []) {
    if (car.p[2] > 50 || Math.abs(car.v[2]) > 60) continue;
    const speed = Math.hypot(car.v[0], car.v[1], car.v[2]);
    if (speed < 200) continue;
    const ax = carAxes(car.rot);
    const df = dot(car.v, ax.forward) / speed;   // +1 driving forward, -1 reversing
    const dr = dot(car.v, ax.right) / speed;     // ~0 if grip holds
    fwdRatios.push(df);
    total++;
    if (df > 0.5) fwdPos++;
    else if (df < -0.5) fwdNeg++;
    else if (Math.abs(df) < 0.5) { if (!sample) sample = { car, df, dr, speed }; }
    if (Math.abs(dr) > 0.3) rightBig++;
  }
}

fwdRatios.sort((a, b) => a - b);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log(`ground samples with speed > 200: ${total}`);
console.log(`dot(vel, forward)/speed: mean ${mean(fwdRatios).toFixed(3)} | p05 ${fwdRatios[Math.floor(fwdRatios.length * 0.05)].toFixed(3)} | p50 ${fwdRatios[Math.floor(fwdRatios.length * 0.5)].toFixed(3)} | p95 ${fwdRatios[Math.floor(fwdRatios.length * 0.95)].toFixed(3)}`);
console.log(`strongly forward: ${fwdPos} | strongly backward: ${fwdNeg} | neither (mismatch!): ${total - fwdPos - fwdNeg}`);
console.log(`large lateral component (|dr| > 0.3): ${rightBig}`);
if (sample) {
  console.log("\nexample 'neither' car (possible convention mismatch):");
  console.log(`  rot=${JSON.stringify(sample.car.rot)} vel=${JSON.stringify(sample.car.v)} speed=${sample.speed.toFixed(0)} df=${sample.df.toFixed(2)} dr=${sample.dr.toFixed(2)}`);
}
