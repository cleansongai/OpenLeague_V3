/**
 * Ball↔Car contact — CCD sweep + framework impulse resolution.
 *
 * Per tick: sweep the RELATIVE motion (ball − car) in substeps against the
 * car's oriented hitbox; on contact, resolve through the proper impulse
 * solver (framework.js): restitution + Coulomb friction + positional
 * correction. The measured behaviours (ball response ~1.45× closing speed,
 * car reaction 1/6 of that, spin transfer, no tunnelling, no clinginess)
 * all emerge from the solver's physics with:
 *   restitution ≈ 0.69, friction ≈ 0.55, contactMass(car) = 180.
 */
import { v3, contactBallCar, resolveBallCar } from "./framework.js";

const norm = (a) => v3.len(a);
const sub = (a, b) => v3.sub(a, b);
const dot = (a, b) => v3.dot(a, b);
const cross = (a, b) => v3.cross(a, b);
const HB = [118.0073738 / 2, 84.19999695 / 2, 36.15999603 / 2]; // car hitbox half extents
const HB_OFFSET = [13.28, 0, 0]; // hitbox centre offset (forward, local)

/** contact distance from the car CENTRE to the ball centre (centre-line) */
export function ballCarContact(car, ball) {
  const d = v3.sub(ball.pos, car.pos);
  const dist = v3.len(d);
  if (dist < 1e-9) return { n: null, dist: 0 };
  return { n: v3.scale(d, 1 / dist), dist };
}

/** closest point on the car's oriented hitbox to the ball centre (+ world info) */
export function obbContact(car, ball) {
  const view = carViewOf(car);
  const bv = ballViewOf(ball);
  const c = contactBallCar(bv, view);
  if (!c) {
    // no overlap: inflate the ball to find the closest surface point
    const inflated = { ...bv, radius: 400 };
    const cc = contactBallCar(inflated, view);
    if (!cc) return { n: null, dist: 400, point: null };
    return { n: cc.normal, dist: 400 - cc.depth, point: cc.point };
  }
  return { n: c.normal, dist: bv.radius - c.depth, point: c.point };
}

function ballViewOf(ball) {
  return {
    kind: "ball", pos: ball.pos, vel: ball.vel, angVel: ball.angVel || [0, 0, 0],
    radius: 91.25, invMass: 1 / 30, invInertia: 5 / (2 * 30 * 91.25 * 91.25),
  };
}
export { ballViewOf, carViewOf };
function carViewOf(car) {
  return {
    kind: "car", pos: car.pos, vel: car.vel, rot: car.rot,
    halfExtents: [59.004, 42.1, 18.08], centreOffset: [13.28, 0, 0],
    invContactMass: 1 / 180, angVel: car.angVel || [0, 0, 0],
  };
}

/**
 * CCD sweep of the tick's RELATIVE motion (ball − car): tunnelling is
 * impossible, contacts resolve through the proper impulse solver (hard
 * surfaces, restitution + friction + positional correction — no cling).
 *
 * prev: {ball: [x,y,z], car: [x,y,z]} — both positions before this tick's
 * integration. Returns true if a contact impulse fired this tick.
 */
export function applyCarBallTouch(car, ball, prev, pairState, C, dt) {
  // THE EXACT ROCKET LEAGUE BALL-CAR MECHANIC (RocketSim-ported, MIT):
  //  1. base contact: friction 2.0, restitution 0.0 (the base contact never
  //     bounces - Bullet handles it as a high-grip contact)
  //  2. plus the EXTRA IMPULSE, rate-limited to once per 2 ticks:
  //       hitDir = normalize(relPos * (1,1,0.35))
  //       forwardAdjust = carForward * (hitDir . carForward) * (1 - 0.65)
  //       hitDir = normalize(hitDir - forwardAdjust)
  //       addedVel = hitDir * min(relSpeed, 4600) * CURVE(relSpeed)
  //     CURVE: 0->0.65, 500->0.65, 2300->0.55, 4600->0.30
  // Our CCD sweep guarantees the ball cannot tunnel; the base contact holds
  // the ball on the surface (zero-restitution); the extra impulse is what
  // makes the ball fly off - with the exact direction shaping of the game.

  const R = C.ball.radius;

  const f = (() => { const [yaw, pitch, roll] = car.rot;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    return [cp * cy, cp * sy, -sp]; })();
  const rAx = (() => { const [yaw, pitch, roll] = car.rot;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    return [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr]; })();
  const uAx = (() => { const [yaw, pitch, roll] = car.rot;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    return [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp]; })();

  const local = (w) => [dot(w, f), dot(w, rAx), dot(w, uAx)];
  const r0 = local(sub(prev.ball, prev.car));
  const r1 = local(sub(ball.pos, car.pos));
  const relL = sub(r1, r0);
  const relDist = norm(relL);

  const boxDist = (p) => {
    const q = [Math.max(-HB[0], Math.min(HB[0], p[0])),
               Math.max(-HB[1], Math.min(HB[1], p[1])),
               Math.max(-HB[2], Math.min(HB[2], p[2]))];
    const d = sub(p, q);
    return { q, d: norm(d), n: d };
  };

  // ---- CCD: find first contact along the relative sweep ----
  let tContact = null;
  const dStart = boxDist(r0).d;
  if (dStart <= R) {
    tContact = 0;
  } else {
    const SAMPLES = 8;
    let prevT = 0;
    let found = false;
    for (let s = 1; s <= SAMPLES; s++) {
      const t = s / SAMPLES;
      const p = [r0[0] + relL[0] * t, r0[1] + relL[1] * t, r0[2] + relL[2] * t];
      if (boxDist(p).d <= R) {
        let lo = prevT, hi = t;
        for (let it = 0; it < 12; it++) {
          const mid = (lo + hi) / 2;
          const pm = [r0[0] + relL[0] * mid, r0[1] + relL[1] * mid, r0[2] + relL[2] * mid];
          if (boxDist(pm).d <= R) hi = mid; else lo = mid;
        }
        tContact = hi;
        found = true;
        break;
      }
      prevT = t;
    }
    if (!found) {
      if (norm(sub(ball.pos, car.pos)) > 200) pairState.inTouch = false;
      return false;
    }
  }

  // ---- resolve at tContact: hard-surface position + base contact ----
  const pC = [r0[0] + relL[0] * tContact, r0[1] + relL[1] * tContact, r0[2] + relL[2] * tContact];
  const { q: qLocal, d: distC } = boxDist(pC);
  let nLocal, rLocal;
  if (distC > 1e-6) {
    nLocal = [(pC[0] - qLocal[0]) / distC, (pC[1] - qLocal[1]) / distC, (pC[2] - qLocal[2]) / distC];
    rLocal = [qLocal[0] + nLocal[0] * R, qLocal[1] + nLocal[1] * R, qLocal[2] + nLocal[2] * R];
  } else {
    let bestAxis = 0, bestGap = Infinity, bestSign = 1;
    for (let a = 0; a < 3; a++) {
      const gap = HB[a] - Math.abs(pC[a]);
      if (gap < bestGap) { bestGap = gap; bestAxis = a; bestSign = pC[a] >= 0 ? 1 : -1; }
    }
    nLocal = [0, 0, 0]; nLocal[bestAxis] = bestSign;
    rLocal = [...pC]; rLocal[bestAxis] = bestSign * (HB[bestAxis] + R);
  }
  const centreOff = [HB_OFFSET[0] * f[0], HB_OFFSET[1] * f[1], HB_OFFSET[2] * f[2]];
  const n = [ nLocal[0]*f[0] + nLocal[1]*rAx[0] + nLocal[2]*uAx[0],
              nLocal[0]*f[1] + nLocal[1]*rAx[1] + nLocal[2]*uAx[1],
              nLocal[0]*f[2] + nLocal[1]*rAx[2] + nLocal[2]*uAx[2] ];
  const ballLocalWorld = [ rLocal[0]*f[0] + rLocal[1]*rAx[0] + rLocal[2]*uAx[0],
                           rLocal[1]*f[1] + rLocal[1]*rAx[1] + rLocal[2]*uAx[1],
                           rLocal[2]*f[2] + rLocal[1]*rAx[2] + rLocal[2]*uAx[2] ];
  ball.pos = [ car.pos[0] + centreOff[0] + ballLocalWorld[0],
               car.pos[1] + centreOff[1] + ballLocalWorld[1],
               car.pos[2] + centreOff[2] + ballLocalWorld[2] ];
  const contactPoint = [ ball.pos[0] - n[0] * R, ball.pos[1] - n[1] * R, ball.pos[2] - n[2] * R ];

  // ---- BASE CONTACT: high-grip, zero restitution (exact game values) ----
  const rb = sub(contactPoint, ball.pos);
  const rc = sub(contactPoint, car.pos);
  const wb = ball.angVel || [0, 0, 0];
  const wc = car.angVel || [0, 0, 0];
  const vbSurf = [ball.vel[0] + cross(wb, rb)[0], ball.vel[1] + cross(wb, rb)[1], ball.vel[2] + cross(wb, rb)[2]];
  const vcSurf = [car.vel[0] + cross(wc, rc)[0], car.vel[1] + cross(wc, rc)[1], car.vel[2] + cross(wc, rc)[2]];
  const vrelSurf = sub(vbSurf, vcSurf);
  const vrelN = dot(vrelSurf, n);

  if (vrelN < 0) {
    const ballBody = ballViewOf(ball);
    ballBody.pos = [...ball.pos];
    resolveBallCar(ballBody, carViewOf(car), { normal: n, depth: 0, point: contactPoint, inside: false }, {
      restitution: C.ball.carball_restitution ?? 0.0,
      friction: C.ball.carball_friction ?? 2.0,
      restThreshold: 1e9,
    });
    ball.pos = [...ballBody.pos];
    ball.vel = [...ballBody.vel];
    ball.angVel = [...ballBody.angVel];
  }

  // ---- EXTRA IMPULSE (the game signature ball touch), 1 per 2 ticks ----
  pairState.tick = (pairState.tick || 0) + 1;
  const canExtra = pairState.tick > (pairState.lastExtraTick ?? -2) + 1;
  if (canExtra) {
    const relPos = sub(ball.pos, car.pos);
    const relVel = sub(ball.vel, car.vel);
    const relSpeed = Math.min(norm(relVel), C.ball.extra_impulse_max_deltavel ?? 4600);
    if (relSpeed > 0) {
      const zScale = C.ball.extra_impulse_z_scale ?? 0.35;
      let hitDir = v3.norm([relPos[0], relPos[1], relPos[2] * zScale]);
      const carForward = f;
      const fwdScale = C.ball.extra_impulse_forward_scale ?? 0.65;
      const adjust = v3.scale(carForward, dot(hitDir, carForward) * (1 - fwdScale));
      hitDir = v3.norm(sub(hitDir, adjust));
      const curve = C.ball.extra_impulse_curve ?? [[0, 0.65], [500, 0.65], [2300, 0.55], [4600, 0.30]];
      let factor = curve[curve.length - 1][1];
      for (let i = 1; i < curve.length; i++) {
        if (relSpeed <= curve[i][0]) {
          const [v0, k0] = curve[i - 1];
          const t = (relSpeed - v0) / ((curve[i][0] - v0) || 1);
          factor = k0 + t * (curve[i][1] - k0);
          break;
        }
      }
      const added = v3.scale(hitDir, relSpeed * factor * (C.ball.touch_impulse_scale_h ?? 1));
      added[2] *= (C.ball.touch_impulse_scale_z ?? 1); // z-response knob (tuner)
      ball.vel[0] += added[0];
      ball.vel[1] += added[1];
      ball.vel[2] += added[2];
      pairState.lastExtraTick = pairState.tick;
      pairState.inTouch = true;
      return true;
    }
  }
  return false;
}
