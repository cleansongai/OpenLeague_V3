/**
 * OpenLeague Live Auto-Tuner
 * ==========================
 * Continuously compares the LAST 30 SECONDS of real gameplay against our
 * physics simulation and auto-tweaks the tunable constants until the error
 * stops improving. Improved constants are written back to constants.json
 * (atomically), and every tuning step is logged to tools/tuning_log.jsonl.
 *
 * Usage:  node tools/auto_tune.mjs
 * Requires: a capture (live .ndjson from the bridge, or a finished .gz).
 *
 * Honest convergence note: constants converge to many decimals, but the
 * trajectory error bottoms out at each model layer's structural residual —
 * the real game itself is not reproducible to 12 decimals from 120 Hz data.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { stepBall } from "../physics/ball.js";
import { stepCar, angVelFromRecorded } from "../physics/car.js";
import { applyCarBallTouch, obbContact } from "../physics/ballcar.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CAPTURES = path.join(ROOT, "captures");
const CONSTANTS_PATH = path.join(ROOT, "physics", "constants.json");
const LOG_PATH = path.join(ROOT, "tools", "tuning_log.jsonl");

const WINDOW_TICKS = 3600;   // 30 s at 120 Hz
const DT = 1 / 120;
const R_ARENA = { halfWidthX: 4096, halfLengthY: 5120, ceiling: 2044, goalHalfWidth: 890, goalHeight: 642, goalDepth: 880 };

/* tunable constants: [jsonPath, step, min, max]
   Bounds are validated priors: values outside these ranges made some other
   layer worse in past validation, so the tuner may not drift there. */
const TUNABLES = [
  ["ball.drag", 0.0008, 0.028, 0.034],
  ["ball.restitution", 0.006, 0.48, 0.60],
  ["ball.rest_height", 0.2, 92.0, 95.0],
  ["ball.roll_drag", 0.008, 0.08, 0.25],
  ["ball.roll_spin_coupling", 0.02, 0.0, 0.5],
  ["ball.touch_impulse_scale_h", 0.03, 0.15, 0.8],
  ["ball.touch_impulse_scale_z", 0.03, 0.5, 1.5],
  ["car.curvature_scale", 0.01, 0.75, 0.95],
  ["car.lateral_friction", 0.7, 10, 22],
];
const MIN_IMPROVEMENT = 0.002; // reject noise-level "wins"
const FLIGHT_LEN = 75;         // long horizon: pins drag by real data
const FLIGHT_WEIGHT = 3;       // flight is the cleanest signal

/* ------------------------------ helpers ------------------------------ */

function findCapture() {
  const entries = fs.existsSync(CAPTURES) ? fs.readdirSync(CAPTURES) : [];
  const nd = entries.filter((f) => f.endsWith(".ndjson"))
    .map((f) => ({ f, m: fs.statSync(path.join(CAPTURES, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  if (nd.length) return { file: path.join(CAPTURES, nd[0].f), gz: false, active: true };
  const gz = entries.filter((f) => f.endsWith(".ndjson.gz"))
    .map((f) => ({ f, m: fs.statSync(path.join(CAPTURES, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  if (gz.length) return { file: path.join(CAPTURES, gz[0].f), gz: true, active: false };
  return null;
}

function loadTicks(info) {
  if (!info.gz) {
    // tail-read the growing file: last 12 MB is plenty for 30 s
    const size = fs.statSync(info.file).size;
    const start = Math.max(0, size - 12 * 1024 * 1024);
    const buf = fs.readFileSync(info.file).subarray(start);
    let text = buf.toString("utf-8");
    if (start > 0) text = text.slice(text.indexOf("\n") + 1); // drop partial line
    return text.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  }
  const text = zlib.gunzipSync(fs.readFileSync(info.file)).toString("utf-8");
  const all = text.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  return all.slice(-Math.max(WINDOW_TICKS * 3, 12000));
}

function onGroundCar(c) {
  return c.p[2] < 50 && Math.abs(c.v[2]) < 60;
}

/* --------- segment extraction (window = last 30 s of active play) ------ */

function extractWindow(ticks) {
  const active = ticks.filter((t) => t.phase === "Active" && t.ball);
  return active.slice(-WINDOW_TICKS);
}

function findFlightSegs(w) {
  const segs = [];
  const HIST = 30, LEN = FLIGHT_LEN, CAR_CLEAR = 250, AIR = 200, WALL = 300;
  for (let i = HIST; i < w.length - LEN; i++) {
    let ok = true;
    for (let j = i - HIST; j <= i + LEN && ok; j++) {
      const b = w[j].ball;
      if (b.p[2] < AIR) ok = false;
      else if (Math.abs(b.p[0]) > 4096 - 91 - WALL) ok = false;
      else if (Math.abs(b.p[1]) > 5120 - 91 - WALL) ok = false;
      else if (b.p[2] > 2044 - 91 - WALL) ok = false;
      else {
        for (const car of w[j].cars) {
          if (Math.hypot(car.p[0] - b.p[0], car.p[1] - b.p[1], car.p[2] - b.p[2]) < CAR_CLEAR) { ok = false; break; }
        }
      }
    }
    if (!ok) continue;
    segs.push(i);
    i += LEN;
  }
  return segs;
}

function findBounceSegs(w) {
  const segs = [];
  const R = 91.25;
  for (let i = 1; i < w.length - 60; i++) {
    const b0 = w[i - 1].ball, b1 = w[i].ball;
    if (!(b0.p[2] < R + 2 && b1.p[2] < R + 2)) continue;
    if (!(b0.v[2] < -90 && b1.v[2] > 10)) continue;
    let ok = true;
    for (let k = i - 1; k <= i + 60 && ok; k++) {
      const p = w[k].ball.p;
      if (Math.abs(p[0]) > 4096 - 91 - 300) ok = false;
      if (Math.abs(p[1]) > 5120 - 91 - 300) ok = false;
      if (p[2] > 2044 - 91 - 300) ok = false;
      for (const car of w[k].cars) {
        if (Math.hypot(car.p[0] - p[0], car.p[1] - p[1], car.p[2] - p[2]) < 300) { ok = false; break; }
      }
    }
    if (!ok) continue;
    segs.push(i);
    i += 60;
  }
  return segs;
}

function findCarSegs(w, maxCount) {
  const segs = [];
  const HB = 42, LEN = 60;
  for (let ci = 0; ci < (w[0].cars?.length || 0); ci++) {
    for (let i = 1; i < w.length - LEN; i++) {
      let ok = true, prevP = null;
      for (let k = i; k <= i + LEN && ok; k++) {
        const t = w[k];
        const car = t.cars?.[ci];
        const ball = t.ball;
        if (!car || car.demolished || !car.input) ok = false;
        else if (!onGroundCar(car)) ok = false;
        else if (Math.abs(car.p[0]) > 4096 - HB - 100) ok = false;
        else if (Math.abs(car.p[1]) > 5120 - HB - 100) ok = false;
        else if (ball) {
          const d = Math.hypot(car.p[0] - ball.p[0], car.p[1] - ball.p[1], car.p[2] - ball.p[2]);
          if (d < 250) ok = false;
        }
        if (prevP) {
          const j = Math.hypot(car.p[0] - prevP[0], car.p[1] - prevP[1], car.p[2] - prevP[2]);
          if (j > 100) ok = false;
        }
        prevP = car?.p;
      }
      if (ok) {
        segs.push([ci, i]);
        i += LEN;
        if (segs.length >= maxCount) return segs;
      }
    }
  }
  return segs;
}

/* ------------------------------ objective ----------------------------- */

function setParam(C, pathStr, value) {
  const [a, b] = pathStr.split(".");
  C[a][b] = value;
}

function getParam(C, pathStr) {
  const [a, b] = pathStr.split(".");
  return C[a][b];
}

function evalSegs(w, flightSegs, bounceSegs, carSegs, C) {
  let flightErr = 0, bounceErr = 0, carErr = 0;
  // flight (long horizon — pins drag against real data)
  let n = 0;
  for (const i of flightSegs) {
    const b0 = w[i].ball;
    const sim = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
    let e = 0;
    for (let k = 1; k <= FLIGHT_LEN; k++) {
      stepBall(sim, DT, C, null);
      const rec = w[i + k].ball;
      e += Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]);
    }
    flightErr += e / FLIGHT_LEN;
    n++;
  }
  flightErr = n ? flightErr / n : -1;
  // bounce
  n = 0;
  for (const i of bounceSegs) {
    const b0 = w[i - 1].ball;
    const sim = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
    stepBall(sim, DT, C, R_ARENA);
    let e = 0;
    for (let k = 1; k <= 60; k++) {
      stepBall(sim, DT, C, R_ARENA);
      const rec = w[i + k].ball;
      e += Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]);
    }
    bounceErr += e / 60;
    n++;
  }
  bounceErr = n ? bounceErr / n : -1;
  // car ground driving
  n = 0;
  for (const [ci, i] of carSegs) {
    const car0 = w[i].cars[ci];
    const sim = {
      pos: [...car0.p], vel: [...car0.v], rot: [...car0.rot],
      angVel: angVelFromRecorded(car0.av), boost: car0.boost,
    };
    let e = 0;
    for (let k = 0; k < 60; k++) {
      const input = w[i + k + 1]?.cars?.[ci]?.input ?? { t: 0, s: 0, j: 0, b: 0, h: 0, p: 0, y: 0, r: 0 };
      stepCar(sim, input, DT, C);
      const rec = w[i + k + 1].cars[ci];
      e += Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]);
    }
    carErr += e / 60;
    n++;
  }
  carErr = n ? carErr / n : -1;
  const parts = [];
  if (flightErr >= 0) parts.push([flightErr * FLIGHT_WEIGHT, "flight"]);
  if (bounceErr >= 0) parts.push([bounceErr, "bounce"]);
  if (carErr >= 0) parts.push([carErr, "car"]);
  const obj = parts.reduce((a, [v]) => a + v, 0) / Math.max(1, parts.length);
  return { obj, flightErr, bounceErr, carErr };
}

/* ------------------------- real vs expected peek ---------------------- */

function sampleComparison(w, i, C) {
  const b0 = w[i].ball;
  const sim = { pos: [...b0.p], vel: [...b0.v], angVel: [...(b0.av || [0, 0, 0])] };
  const rows = [];
  for (let k = 0; k <= 30; k++) {
    if (k > 0) stepBall(sim, DT, C, null);
    if (k % 15 === 0) {
      const rec = w[i + k].ball;
      rows.push({
        t: +(k * DT).toFixed(2),
        real: rec.p.map((v) => +v.toFixed(2)),
        sim: sim.pos.map((v) => +v.toFixed(2)),
        err: +Math.hypot(sim.pos[0] - rec.p[0], sim.pos[1] - rec.p[1], sim.pos[2] - rec.p[2]).toFixed(3),
      });
    }
  }
  return rows;
}

/* -------------------------------- main -------------------------------- */

function writeConstants(C) {
  const tmp = CONSTANTS_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(C, null, 2) + "\n");
  fs.renameSync(tmp, CONSTANTS_PATH);
}

async function main() {
  // single-instance lock (double-clicking Start AutoTune.bat twice must not
  // spawn competing tuners)
  const LOCK = path.join(ROOT, "tools", "autotune.lock");
  if (fs.existsSync(LOCK)) {
    try {
      process.kill(parseInt(fs.readFileSync(LOCK, "utf-8").trim() || "0"), 0);
      console.log("Auto-tuner already running (autotune.lock). Close the other window first.");
      process.exit(0);
    } catch (e) {
      fs.unlinkSync(LOCK); // stale lock
    }
  }
  fs.writeFileSync(LOCK, String(process.pid));
  process.on("exit", () => { try { fs.unlinkSync(LOCK); } catch (e) { void e; } });

  const BASE = JSON.parse(fs.readFileSync(CONSTANTS_PATH, "utf-8"));

  // current best = start from constants.json
  const best = structuredClone(BASE);
  let steps = TUNABLES.map(([, , s]) => s);
  let lastCycleStamp = -1;

  console.log("=".repeat(72));
  console.log(" OpenLeague Live Auto-Tuner — real vs expected, auto-tweaking forever");
  console.log(" (constants converge; trajectory error bottoms out at the model's floor)");
  console.log("=".repeat(72));

  let iter = 0;
  let lastLog = 0;

  while (true) {
    const info = findCapture();
    if (!info) {
      console.log(`[${new Date().toLocaleTimeString()}] waiting for a capture... (start the bridge + play)`);
      await new Promise((r) => setTimeout(r, 10000));
      continue;
    }

    let ticks;
    try {
      ticks = loadTicks(info);
    } catch (e) {
      console.log(`[${new Date().toLocaleTimeString()}] capture not readable yet (${e.message})`);
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }

    const w = extractWindow(ticks);
    if (w.length < 1200) {
      console.log(`[${new Date().toLocaleTimeString()}] waiting for 10+ s of active gameplay in the capture... (${w.length} ticks)`);
      await new Promise((r) => setTimeout(r, 10000));
      continue;
    }

    // stamp = last frame number, used to detect fresh data
    const stamp = w[w.length - 1].frame;
    const fresh = stamp !== lastCycleStamp;
    lastCycleStamp = stamp;

    const flightSegs = findFlightSegs(w);
    const bounceSegs = findBounceSegs(w);
    const carSegs = findCarSegs(w, 40);
    if (!flightSegs.length && !bounceSegs.length && !carSegs.length) {
      console.log(`[${new Date().toLocaleTimeString()}] no analysable segments in this window (play more!)`);
      await new Promise((r) => setTimeout(r, 15000));
      continue;
    }

    // evaluate current best on this window
    const cur = evalSegs(w, flightSegs, bounceSegs, carSegs, best);
    let bestObj = cur.obj;

    console.log(`\n[${new Date().toLocaleTimeString()}] window: last ${(w.length / 120).toFixed(1)} s ` +
      `| segments: ${flightSegs.length} flight, ${bounceSegs.length} bounce, ${carSegs.length} car`);
    console.log(`  current error: flight ${cur.flightErr >= 0 ? cur.flightErr.toFixed(3) : "n/a"} uu | ` +
      `bounce ${cur.bounceErr >= 0 ? cur.bounceErr.toFixed(2) : "n/a"} uu | car ${cur.carErr >= 0 ? cur.carErr.toFixed(2) : "n/a"} uu | objective ${bestObj.toFixed(3)}`);

    // heartbeat for the viewer's self-improvement panel
    fs.appendFileSync(LOG_PATH, JSON.stringify({
      t: Date.now(), hb: true, iter, obj: bestObj,
      flight: cur.flightErr, bounce: cur.bounceErr, car: cur.carErr,
    }) + "\n");

    // real-vs-expected peek on one flight segment
    if (flightSegs.length) {
      const rows = sampleComparison(w, flightSegs[0], best);
      console.log("  real vs expected (flight sample):");
      for (const r of rows) {
        console.log(`    t=${r.t}s  real=[${r.real.join(", ")}]  sim=[${r.sim.join(", ")}]  err=${r.err} uu`);
      }
    }

    // coordinate descent burst
    let improvedThisCycle = false;
    for (let pass = 0; pass < 6; pass++) {
      let improvedPass = false;
      for (let p = 0; p < TUNABLES.length; p++) {
        const [name] = TUNABLES[p];
        const step = steps[p];
        if (step <= 1e-9) continue;
        for (const dir of [+1, -1]) {
          const trial = structuredClone(best);
          const v0 = getParam(trial, name);
          const v1 = Math.min(TUNABLES[p][3], Math.max(TUNABLES[p][2], v0 + dir * step));
          if (v1 === v0) continue;
          setParam(trial, name, v1);
          const res = evalSegs(w, flightSegs, bounceSegs, carSegs, trial);
          iter++;
          if (res.obj < bestObj - MIN_IMPROVEMENT) {
            setParam(best, name, v1);
            bestObj = res.obj;
            improvedPass = true;
            improvedThisCycle = true;
            console.log(`  ✔ iter ${iter}: ${name} = ${v1} -> objective ${bestObj.toFixed(4)} ` +
              `(flight ${res.flightErr.toFixed(3)}, bounce ${res.bounceErr.toFixed(2)}, car ${res.carErr.toFixed(2)})`);
            fs.appendFileSync(LOG_PATH, JSON.stringify({
              t: Date.now(), iter, param: name, value: v1, obj: bestObj,
              flight: res.flightErr, bounce: res.bounceErr, car: res.carErr,
            }) + "\n");
            break; // keep moving in the winning direction
          }
        }
      }
      if (!improvedPass) {
        // shrink all steps when a full pass fails
        steps = steps.map((s) => s / 2);
      }
      if (steps.every((s) => s <= 1e-9)) break;
    }

    if (improvedThisCycle) {
      writeConstants(best);
      console.log(`  💾 constants.json updated (objective ${bestObj.toFixed(4)})`);
    } else {
      console.log(`  no improvement this cycle — steps shrunk; objective ${bestObj.toFixed(4)}`);
    }

    // idle until the next window is likely to have fresh data
    await new Promise((r) => setTimeout(r, info.active ? 20000 : 60000));
  }
}

main().catch((e) => {
  console.error("auto-tuner crashed:", e);
  process.exit(1);
});
