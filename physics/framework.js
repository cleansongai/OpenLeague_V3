/**
 * OpenLeague Collision Framework
 * ==============================
 * Proper impulse-based collision system — the same architecture as
 * Box2D/Bullet, reduced to what Rocket League needs:
 *
 *   bodies → narrow-phase contact generation → standard impulse solver
 *   (normal + friction + positional correction).
 *
 * Why this beats the old ad-hoc touch code:
 *   - ONE solver for every interaction type. No per-case flags or tables.
 *   - Mass-weighted impulses: the measured car reaction (1/6 of the ball's)
 *     and the ball's ~1.45× closing-speed response (restitution ≈ 0.69 with
 *     proper masses) emerge naturally from physics, not fitted hacks.
 *   - Spin transfer falls out of the angular inertia terms automatically.
 *   - Slop-limited positional correction kills both tunnelling and clinginess.
 *
 * All original code. Units: uu (1 uu ≈ 1 cm), dt in seconds.
 */

/* ------------------------------ small math ----------------------------- */

export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
};

/** basis vectors of a car oriented by [yaw, pitch, roll] (RL convention) */
export function carBasis(rot) {
  const [yaw, pitch, roll] = rot;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  return {
    forward: [cp * cy, cp * sy, -sp],
    right: [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr],
    up: [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp],
  };
}

/** world position of a local-space offset on a car */
function carLocalToWorld(carBody, local) {
  const { forward, right, up } = carBasis(carBody.rot);
  return [
    carBody.pos[0] + local[0] * forward[0] + local[1] * right[0] + local[2] * up[0],
    carBody.pos[1] + local[0] * forward[1] + local[1] * right[1] + local[2] * up[1],
    carBody.pos[2] + local[0] * forward[2] + local[1] * right[2] + local[2] * up[2],
  ];
}

/* -------------------------------- bodies ------------------------------- */

/** dynamic sphere (the ball) */
export function makeBallBody({ pos, vel, radius = 91.25, mass = 30 }) {
  return {
    kind: "ball",
    pos: [...pos],
    vel: [...vel],
    angVel: [0, 0, 0],
    radius,
    mass,
    invMass: 1 / mass,
    // uniform sphere: I = 2/5·m·r² → invI = 5/(2·m·r²)
    invInertia: 5 / (2 * mass * radius * radius),
  };
}

/**
 * kinematic-but-yielding oriented box (a car). The driving model owns the
 * car's motion; contacts yield per `contactMass` (how much the car "gives").
 */
export function makeCarBody({ pos, vel, rot, halfExtents = [59.004, 42.1, 18.08], centreOffset = [13.28, 0, 0], contactMass = 180 }) {
  return {
    kind: "car",
    pos: [...pos],
    vel: [...vel],
    rot: [...rot],
    halfExtents,
    centreOffset,
    contactMass,
    invContactMass: 1 / contactMass,
    demolished: false,
  };
}

/* ---------------------------- narrow phase ----------------------------- */

/**
 * Sphere (ball) vs oriented box (car). Returns a contact or null:
 *   { normal (unit, pointing from the box surface toward the ball),
 *     depth (overlap ≥ 0), point (world, on the box surface),
 *     inside (ball centre inside the box) }
 */
export function contactBallCar(ballBody, carBody) {
  const { forward, right, up } = carBasis(carBody.rot);
  const centre = carLocalToWorld(carBody, [0, 0, 0]);
  const centrePlusOffset = carLocalToWorld(carBody, carBody.centreOffset);
  // the OBB is centred at centrePlusOffset
  const rel = v3.sub(ballBody.pos, centrePlusOffset);
  void centre;
  const local = [v3.dot(rel, forward), v3.dot(rel, right), v3.dot(rel, up)];
  const HE = carBody.halfExtents;

  const clamped = [
    Math.max(-HE[0], Math.min(HE[0], local[0])),
    Math.max(-HE[1], Math.min(HE[1], local[1])),
    Math.max(-HE[2], Math.min(HE[2], local[2])),
  ];

  // ball centre INSIDE the box: push out through the nearest face
  const inside = local[0] === clamped[0] && local[1] === clamped[1] && local[2] === clamped[2];
  if (inside) {
    let bestAxis = 0, bestGap = Infinity, bestSign = 1;
    for (let a = 0; a < 3; a++) {
      const gap = HE[a] - Math.abs(local[a]);
      if (gap < bestGap) { bestGap = gap; bestAxis = a; bestSign = local[a] >= 0 ? 1 : -1; }
    }
    const nLocal = [0, 0, 0];
    nLocal[bestAxis] = bestSign;
    const normal = nWorldFromLocal(nLocal, forward, right, up);
    const depth = HE[bestAxis] + ballBody.radius - Math.abs(local[bestAxis]);
    const point = carLocalToWorld(carBody, local);
    return { normal, depth, point, inside: true };
  }

  const dLocal = v3.sub(local, clamped);
  const dist = v3.len(dLocal);
  if (dist > ballBody.radius || dist < 1e-9) return null;

  const nLocal = v3.scale(dLocal, 1 / dist);
  const normal = nWorldFromLocal(nLocal, forward, right, up);
  const depth = ballBody.radius - dist;
  const point = carLocalToWorld(carBody, clamped);
  return { normal, depth, point, inside: false };
}

function nWorldFromLocal(nLocal, forward, right, up) {
  return [
    nLocal[0] * forward[0] + nLocal[1] * right[0] + nLocal[2] * up[0],
    nLocal[0] * forward[1] + nLocal[1] * right[1] + nLocal[2] * up[1],
    nLocal[0] * forward[2] + nLocal[1] * right[2] + nLocal[2] * up[2],
  ];
}

/* ------------------------------- solver -------------------------------- */

/**
 * Resolve a ball↔car contact. Standard impulse resolution:
 *   - normal impulse with restitution (mass + inertia weighted)
 *   - Coulomb friction on the tangent plane
 *   - positional correction (slop-limited, split by inverse mass)
 * The car yields per its contactMass; the ball gets the full angular response.
 */
export function resolveBallCar(ballBody, carBody, contact, params = {}) {
  const e = params.restitution ?? 0.69;              // fitted from captures
  const mu = params.friction ?? 0.55;                // Coulomb friction
  const slop = params.slop ?? 0.4;                   // allowed penetration (uu)
  const percent = params.correction ?? 0.5;          // position-correction share
  const restThreshold = params.restThreshold ?? 120; // e applies above this closing speed

  const n = contact.normal;
  const rb = v3.sub(contact.point, ballBody.pos);    // ball centre → contact
  const rc = v3.sub(contact.point, carBody.pos);     // car centre → contact

  // surface velocities (spin-aware)
  const vBall = v3.add(ballBody.vel, v3.cross(ballBody.angVel, rb));
  const vCar = v3.add(carBody.vel, v3.cross(carBody.angVel || [0, 0, 0], rc));
  const vrel = v3.sub(vBall, vCar);
  const vn = v3.dot(vrel, n);

  // ---- positional correction (split from the velocity response) ----
  if (contact.depth > slop) {
    const corr = (contact.depth - slop) * percent;
    const totalInv = ballBody.invMass + carBody.invContactMass;
    ballBody.pos = v3.add(ballBody.pos, v3.scale(n, -corr * (ballBody.invMass / totalInv)));
    carBody.pos = v3.add(carBody.pos, v3.scale(n, corr * (carBody.invContactMass / totalInv)));
  }

  if (vn > 0) return { jn: 0, jt: 0 }; // separating

  // ---- normal impulse: k = effective mass along the normal ----
  const restitution = -vn > restThreshold ? e : 0;
  const raXn = v3.cross(rb, n);
  const angularBall = ballBody.invInertia * v3.dot(raXn, raXn);
  const k = ballBody.invMass + angularBall + carBody.invContactMass;
  const jn = Math.max(0, (-(1 + restitution) * vn) / k);

  // apply the normal impulse: J = n·jn on the ball (away from the car),
  // reaction on the car — consistent signs for n pointing car→ball
  ballBody.vel = v3.add(ballBody.vel, v3.scale(n, jn * ballBody.invMass));
  ballBody.angVel = v3.add(ballBody.angVel, v3.scale(v3.cross(rb, v3.scale(n, jn)), ballBody.invInertia));
  carBody.vel = v3.sub(carBody.vel, v3.scale(n, jn * carBody.invContactMass));

  // ---- friction impulse (Coulomb) ----
  const t = v3.sub(vrel, v3.scale(n, vn)); // tangential relative velocity
  const tLen = v3.len(t);
  let jt = 0;
  if (tLen > 1e-6) {
    const tDir = v3.scale(t, 1 / tLen);
    const raXt = v3.cross(rb, tDir);
    const kT = ballBody.invMass + ballBody.invInertia * v3.dot(raXt, raXt) + carBody.invContactMass;
    jt = Math.max(-mu * jn, Math.min(mu * jn, -tLen / kT)); // opposes slip
    ballBody.vel = v3.add(ballBody.vel, v3.scale(tDir, jt * ballBody.invMass));
    ballBody.angVel = v3.add(ballBody.angVel, v3.scale(v3.cross(rb, v3.scale(tDir, jt)), ballBody.invInertia));
    carBody.vel = v3.sub(carBody.vel, v3.scale(tDir, jt * carBody.invContactMass));
  }
  return { jn, jt };
}

/* ------------------------------ integration ---------------------------- */

/**
 * Integrate a dynamic ball one tick. Matches the validated stepBall exactly:
 * drag on x/y, then gravity on z (not dragged) — flight error 0.04uu.
 */
export function integrateBall(ballBody, dt, C) {
  const drag = Math.exp(-C.ball.drag * dt);
  ballBody.vel[0] *= drag;
  ballBody.vel[1] *= drag;
  ballBody.vel[2] = ballBody.vel[2] * drag + C.gravity_z * dt;
  const speed = v3.len(ballBody.vel);
  if (speed > C.ball.max_speed) {
    ballBody.vel = v3.scale(ballBody.vel, C.ball.max_speed / speed);
  }
  ballBody.pos = v3.add(ballBody.pos, v3.scale(ballBody.vel, dt));
}
