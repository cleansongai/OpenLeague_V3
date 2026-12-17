/**
 * OpenLeague car physics — original implementation of the publicly-documented
 * Rocket League car state-update math (same approach as RocketSim).
 *
 * Full state machine: ground driving -> jump -> air control -> dodge/flip ->
 * landing. Rotation is integrated with quaternions (Euler angles wrap during
 * flips, so naive Euler integration is wrong — verified against capture data).
 *
 * All values measured from real game captures; see constants.json.
 */

import { curvature } from "./curvature.js";

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a) => {
  const l = norm(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/* ------------------------- quaternion helpers ------------------------- */
/* q = [x, y, z, w], representing R = Rz(yaw)·Ry(pitch)·Rx(roll)           */

export function qFromEuler(rot) {
  const [yaw, pitch, roll] = rot;
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  const qz = [0, 0, sy, cy];
  const qy = [0, sp, 0, cp];
  const qx = [sr, 0, 0, cr];
  // q = qz ⊗ qy ⊗ qx
  const qzy = qMul(qz, qy);
  return qNormalize(qMul(qzy, qx));
}

export function eulerFromQuat(q) {
  const [x, y, z, w] = qNormalize(q);
  const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x))));
  const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  return [yaw, pitch, roll];
}

export function qMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

const qNormalize = (q) => {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};

/** rotate a world vector by the inverse of quaternion q (world -> local) */
function qInvRotate(q, v) {
  const [x, y, z, w] = q;
  const t = cross([x, y, z], v).map((c) => 2 * c);
  const ut = cross([x, y, z], t);
  return [
    v[0] - w * t[0] + ut[0],
    v[1] - w * t[1] + ut[1],
    v[2] - w * t[2] + ut[2],
  ];
}

/** rotate a local vector by quaternion q (local -> world) */
export function qRotate(q, v) {
  const [x, y, z, w] = q;
  const t = cross([x, y, z], v).map((c) => 2 * c);
  const ut = cross([x, y, z], t);
  return [
    v[0] + w * t[0] + ut[0],
    v[1] + w * t[1] + ut[1],
    v[2] + w * t[2] + ut[2],
  ];
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/* ------------------------- local axes (compat) ------------------------- */

export function carAxes(rot) {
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

/* ------------------------------ constants ----------------------------- */

const CAR_REST_Z = 17.01;     // measured: grounded car centre height
const JUMP_IMPULSE = 292;     // vz at takeoff (documented; measured 295.7)
const DODGE_IMPULSE = 500;    // horizontal impulse along dodge direction
const DODGE_WINDOW = 1.5;     // max air time for a dodge (documented 1.25+)
const DIR_MEMORY = 5;         // ticks of stick direction remembered for dodges

/* --------------------------- ground driving ---------------------------- */

export function stepCarGround(car, input, dt, C) {
  const CC = C.car;
  const ax = carAxes(car.rot);
  const forward = [...ax.forward];
  const right = [...ax.right];

  let vf = dot(car.vel, forward);
  let vr = dot(car.vel, right);
  const vz = car.vel[2];

  // yaw control
  const steer = Math.max(-1, Math.min(1, input.s ?? 0));
  if (Math.abs(vf) > 1) {
    const k = curvature(vf, C);
    const yawRate = (CC.yaw_sign ?? 1) * steer * k * vf;
    car.rot[0] += yawRate * dt;
    const ax2 = carAxes(car.rot);
    forward.splice(0, 3, ...ax2.forward);
    right.splice(0, 3, ...ax2.right);
  }

  // longitudinal forces
  const throttle = Math.max(-1, Math.min(1, input.t ?? 0));
  let af = 0;
  if (input.b && car.boost > 0) {
    af += CC.boost_accel;
    car.boost = Math.max(0, car.boost - CC.boost_consumption_per_sec * dt);
  }
  if (throttle > 0.001) {
    if (vf >= -0.05) {
      if (vf < CC.max_throttle_speed) {
        const t = Math.min(Math.max(vf, 0), 1400) / 1400;
        af += throttle * (CC.throttle_accel_0_to_1400 + t * (CC.throttle_accel_at_1400 - CC.throttle_accel_0_to_1400));
      }
    } else {
      af += CC.brake_accel * throttle;
    }
  } else if (throttle < -0.001) {
    if (vf > 0.05) {
      af += CC.brake_accel * throttle;
    } else if (vf > -CC.max_throttle_speed) {
      const t = Math.min(-vf, 1400) / 1400;
      af += throttle * (CC.throttle_accel_0_to_1400 + t * (CC.throttle_accel_at_1400 - CC.throttle_accel_0_to_1400));
    }
  } else if (Math.abs(vf) > 1) {
    af += -Math.sign(vf) * CC.coasting_accel;
    if (Math.abs(vf) <= CC.coasting_accel * dt) vf = 0;
  }

  // lateral grip
  const grip = input.h ? 2.0 : CC.lateral_friction;
  vr *= Math.exp(-grip * dt);

  vf += af * dt;
  const speed = Math.hypot(vf, vr, vz);
  if (speed > CC.max_speed) {
    const s2 = CC.max_speed / speed;
    vf *= s2;
    vr *= s2;
  }

  car.vel[0] = forward[0] * vf + right[0] * vr;
  car.vel[1] = forward[1] * vf + right[1] * vr;
  car.vel[2] = vz;

  // arena walls (grounded cars): clamp + bounce, including 45° corner
  // chamfers (RL corners cut the diagonal at |x|+|y| ≈ 8064 with C=1152).
  // Wall-DRIVING (riding up walls) is a later feature — v1 assumes ground plane.
  const WALL_E = CC.wall_restitution ?? 0.35;
  if (CC.__noWalls) {
    car.pos[0] += car.vel[0] * dt;
    car.pos[1] += car.vel[1] * dt;
    car.pos[2] += car.vel[2] * dt;
    return;
  }
  const halfW = 4096 - 42, halfL = 5120 - 42, netL = 5120 + 880 - 42;
  const inGoal = Math.abs(car.pos[0]) < 890 - 42 && car.pos[2] < 642;
  const limY = inGoal ? netL : halfL;

  // corner chamfer first (takes precedence near corners)
  const absX = Math.abs(car.pos[0]), absY = Math.abs(car.pos[1]);
  const CORNER_CUT = 8064; // 4096 + 5120 - 1152
  if (!inGoal && absX + absY > CORNER_CUT) {
    const sx = Math.sign(car.pos[0]), sy = Math.sign(car.pos[1]);
    const nx = sx / Math.SQRT2, ny = sy / Math.SQRT2;
    // push back onto the chamfer plane
    const pen = absX + absY - CORNER_CUT;
    car.pos[0] -= nx * pen;
    car.pos[1] -= ny * pen;
    const vn = car.vel[0] * nx + car.vel[1] * ny;
    if (vn > 0) {
      car.vel[0] -= vn * nx * (1 + WALL_E);
      car.vel[1] -= vn * ny * (1 + WALL_E);
    }
  }
  if (Math.abs(car.pos[0]) > halfW) {
    car.pos[0] = Math.sign(car.pos[0]) * halfW;
    if (Math.sign(car.vel[0]) === Math.sign(car.pos[0])) car.vel[0] *= -WALL_E;
  }
  if (Math.abs(car.pos[1]) > limY) {
    car.pos[1] = Math.sign(car.pos[1]) * limY;
    if (Math.sign(car.vel[1]) === Math.sign(car.pos[1])) car.vel[1] *= -WALL_E;
  }

  car.pos[0] += car.vel[0] * dt;
  car.pos[1] += car.vel[1] * dt;
  car.pos[2] += car.vel[2] * dt;
}

/* ------------------------------- air step ------------------------------ */

export function stepCarAir(car, input, dt, C) {
  const CC = C.car;
  const q = qFromEuler(car.rot);

  // gravity (sticky supersonic support comes later)
  car.vel[2] += C.gravity_z * dt;

  // boost in air: along forward
  if (input.b && car.boost > 0) {
    const f = qRotate(q, [1, 0, 0]);
    car.vel[0] += f[0] * CC.boost_accel * dt;
    car.vel[1] += f[1] * CC.boost_accel * dt;
    car.vel[2] += f[2] * CC.boost_accel * dt;
    car.boost = Math.max(0, car.boost - CC.boost_consumption_per_sec * dt);
  }

  // jump hold: extra upward accel while held (first 0.2 s)
  car.jumpHold = Math.max(0, (car.jumpHold ?? 0) - dt);
  if (car.jumpHold > 0 && input.j > 0.5) {
    car.vel[2] += CC.jump_hold_accel * dt;
  }

  // dodge / double jump on a fresh jump press while airborne
  car.airTime = (car.airTime ?? 0) + dt;
  if (input.j > 0.5 && !(car.prevJump > 0.5) && !car.dodged && car.airTime < DODGE_WINDOW) {
    // direction from recent stick memory (RL reads the held direction)
    const mem = car.dirMemory || [];
    let df = 0, ds = 0;
    for (const m of mem) { df += m[0]; ds += m[1]; }
    const hasDir = Math.hypot(df, ds) > 0.2;

    if (hasDir) {
      // dodge: horizontal impulse along local direction
      const f = qRotate(q, [1, 0, 0]);
      const r = qRotate(q, [0, 1, 0]);
      const fh = norm3([f[0], f[1], 0]);
      const rh = norm3([r[0], r[1], 0]);
      const dirLocal = norm3([df, ds, 0]);
      // world dir = local dir expressed via horizontal axes
      const wx = fh[0] * dirLocal[0] + rh[0] * dirLocal[1];
      const wy = fh[1] * dirLocal[0] + rh[1] * dirLocal[1];
      const wl = Math.hypot(wx, wy) || 1;
      car.vel[0] += (wx / wl) * DODGE_IMPULSE;
      car.vel[1] += (wy / wl) * DODGE_IMPULSE;
      // flip: angular velocity pinned about the local axis perp. to dodge dir
      const flipAxis = norm3([-dirLocal[1], dirLocal[0], 0]); // local plane axis
      car.flipAxisLocal = flipAxis;
      car.flipTimer = CC.flip_time ?? 0.45;
      car.dodged = true;
    } else {
      // double jump
      car.vel[2] += JUMP_IMPULSE;
      car.dodged = true;
    }
  }

  // rotation
  let omega;
  if (car.flipTimer > 0) {
    car.flipTimer -= dt;
    const axisWorld = qRotate(q, car.flipAxisLocal);
    const sign = CC.flip_sign ?? 1;
    omega = axisWorld.map((v) => v * (CC.flip_rate ?? 5.5) * sign);
  } else {
    // air control: torque inputs (local axes: roll->X, pitch->Y, yaw->Z)
    const tr = CC.air_torque_roll ?? CC.air_torque ?? 12.46;
    const tp = CC.air_torque_pitch ?? CC.air_torque ?? 12.46;
    const ty = CC.air_torque_yaw ?? CC.air_torque ?? 12.46;
    const localTarget = [
      (CC.air_roll_sign ?? 1) * (input.r ?? 0) * tr,
      (CC.air_pitch_sign ?? 1) * (input.p ?? 0) * tp,
      (CC.air_yaw_sign ?? 1) * (input.y ?? 0) * ty,
    ];
    const wLocal = qInvRotate(q, car.angVel || [0, 0, 0]);
    const newLocal = wLocal.map((w, i) => {
      const damped = w * Math.exp(-CC.air_ang_damping * dt);
      return damped + localTarget[i] * dt;
    });
    omega = qRotate(q, newLocal);
  }
  car.angVel = omega;

  // integrate rotation: q += 0.5·dt·ω⊗q
  const wq = [omega[0], omega[1], omega[2], 0];
  const dq = qMul(wq, q).map((v) => (v * 0.5 * dt));
  car.rot = eulerFromQuat(qNormalize([
    q[0] + dq[0], q[1] + dq[1], q[2] + dq[2], q[3] + dq[3],
  ]));

  // integrate position
  car.pos[0] += car.vel[0] * dt;
  car.pos[1] += car.vel[1] * dt;
  car.pos[2] += car.vel[2] * dt;

  // landing
  if (car.pos[2] < CAR_REST_Z && car.vel[2] < 0) {
    car.pos[2] = CAR_REST_Z;
    car.vel[2] = 0;
    car.angVel = [0, 0, 0];
    car.flipTimer = 0;
    // snap to wheels: keep heading, level pitch/roll (RL does this on landing)
    car.rot = [car.rot[0], 0, 0];
  }
}

/* ----------------------------- state machine --------------------------- */

/**
 * Advance a car by dt. Handles ground/air transitions, jumps, dodges, and
 * wall-riding (sticky force: 325 uu/s² presses the car into walls; gravity
 * has no normal component on vertical walls, so the car can drive up them).
 */
export function stepCar(car, input, dt, C) {
  const CC = C.car;
  // stick memory for dodge direction
  car.dirMemory = car.dirMemory || [];
  car.dirMemory.push([input.t ?? 0, input.s ?? 0]);
  if (car.dirMemory.length > DIR_MEMORY) car.dirMemory.shift();

  // first call: adopt the current input as already-held (prevents spurious
  // jumps/dodges when a simulation starts mid-action)
  if (car.prevJump === undefined) car.prevJump = input.j ?? 0;

  // surface state: floor (default) or wall-riding with a stored normal
  car.surfaceN = car.surfaceN || [0, 0, 1];
  const onFloor = car.pos[2] <= CAR_REST_Z + 1 && Math.abs(car.vel[2]) < 60 && car.surfaceN[2] > 0.5;

  if (onFloor) {
    // reset air state
    car.airTime = 0;
    car.dodged = false;
    car.jumpHold = 0;
    car.flipTimer = 0;

    const wasJump = car.prevJump > 0.5;
    stepCarGround(car, input, dt, C);

    // wall-mount transition: pressing into a side wall with speed
    mountWall(car);

    // floor clamp (never sink below the pitch)
    if (car.pos[2] < CAR_REST_Z) {
      car.pos[2] = CAR_REST_Z;
      if (car.vel[2] < 0) car.vel[2] = 0;
    }

    // jump takeoff on fresh press
    if (car.pos[2] <= CAR_REST_Z + 1 && input.j > 0.5 && !wasJump) {
      car.vel[2] += JUMP_IMPULSE;
      car.jumpHold = CC.jump_max_hold_time;
      car.pos[2] += car.vel[2] * dt; // leave the ground this tick
    }
  } else if (car.surfaceN[2] < 0.5) {
    stepCarWall(car, input, dt, C);
  } else {
    stepCarAir(car, input, dt, C);
  }

  car.prevJump = input.j ?? 0;
}

/* ------------------------------ wall-riding ----------------------------- */

const STICKY = 325;           // uu/s² press into the surface (documented)
const STICKY_SUPERSONIC = 525;
const WALL_MOUNT_SPEED = 100; // min closing speed to mount a wall

/** stick to a side wall when driving into it with speed */
function mountWall(car) {
  const speed = Math.hypot(car.vel[0], car.vel[1]);
  if (speed < WALL_MOUNT_SPEED) return;
  const halfW = 4096 - 42, halfL = 5120 - 42;
  const candidates = [
    { n: [1, 0, 0], gap: halfW + car.pos[0] },
    { n: [-1, 0, 0], gap: halfW - car.pos[0] },
    { n: [0, 1, 0], gap: halfL + car.pos[1] },
    { n: [0, -1, 0], gap: halfL - car.pos[1] },
  ];
  for (const w of candidates) {
    if (w.gap < 8) {
      const vn = car.vel[0] * w.n[0] + car.vel[1] * w.n[1]; // <0 = pressing in
      // wall-riding needs the car angled along the wall: enough tangential
      // speed. Head-on impacts just bounce (handled by the ground clamp).
      const vTan = Math.sqrt(Math.max(0, speed * speed - vn * vn));
      if (vn < -WALL_MOUNT_SPEED && vTan > 300) {
        car.surfaceN = w.n;
        // THE CURVE: RL's floor bends up into the wall, so the into-wall
        // speed converts to up-the-wall speed. Redirect + nose up the wall.
        const vTanV = [car.vel[0] - vn * w.n[0], car.vel[1] - vn * w.n[1], 0];
        car.vel = [vTanV[0], vTanV[1], -vn];
        relevelHeadingOnWall(car, w.n);
        return;
      }
    }
  }
}

/** set the car's orientation on a wall: nose up the wall, up = surface normal */
function relevelHeadingOnWall(car, n) {
  const fNew = [0, 0, 1];  // nose pointing up the wall
  const uNew = n;
  // right-handed basis: right = up x forward
  const rNew = [uNew[1] * fNew[2] - uNew[2] * fNew[1],
                uNew[2] * fNew[0] - uNew[0] * fNew[2],
                uNew[0] * fNew[1] - uNew[1] * fNew[0]];
  const m00 = fNew[0], m01 = rNew[0], m02 = uNew[0];
  const m10 = fNew[1], m11 = rNew[1], m12 = uNew[1];
  const m20 = fNew[2], m21 = rNew[2], m22 = uNew[2];
  const tr = m00 + m11 + m22;
  let qw, qx, qy, qz;
  if (tr > 0) {
    const S = Math.sqrt(tr + 1) * 2;
    qw = 0.25 * S; qx = (m21 - m12) / S; qy = (m02 - m20) / S; qz = (m10 - m01) / S;
  } else if (m00 > m11 && m00 > m22) {
    const S = Math.sqrt(1 + m00 - m11 - m22) * 2;
    qw = (m21 - m12) / S; qx = 0.25 * S; qy = (m01 + m10) / S; qz = (m02 + m20) / S;
  } else if (m11 > m22) {
    const S = Math.sqrt(1 + m11 - m00 - m22) * 2;
    qw = (m02 - m20) / S; qx = (m01 + m10) / S; qy = 0.25 * S; qz = (m12 + m21) / S;
  } else {
    const S = Math.sqrt(1 + m22 - m00 - m11) * 2;
    qw = (m10 - m01) / S; qx = (m02 + m20) / S; qy = (m12 + m21) / S; qz = 0.25 * S;
  }
  car.rot = eulerFromQuat(qNormalize([qx, qy, qz, qw]));
}

/** rebuild the car's Euler rotation so its up vector matches the surface */
function relevelOnSurface(car, n) {
  const q = qFromEuler(car.rot);
  const f = qRotate(q, [1, 0, 0]);
  // project current forward onto the surface plane
  const fn = dot(f, n);
  let t = [f[0] - fn * n[0], f[1] - fn * n[1], f[2] - fn * n[2]];
  if (norm(t) < 1e-3) t = [0, 1, 0]; // fallback heading
  const th = norm(t);
  const fNew = [t[0] / th, t[1] / th, t[2] / th];
  const uNew = n;
  // right-handed basis: forward x right = up  ⇒  right = up x forward
  const rNew = [uNew[1] * fNew[2] - uNew[2] * fNew[1],
                uNew[2] * fNew[0] - uNew[0] * fNew[2],
                uNew[0] * fNew[1] - uNew[1] * fNew[0]];
  // rotation matrix from basis (forward, right, up) -> quaternion
  const m00 = fNew[0], m01 = rNew[0], m02 = uNew[0];
  const m10 = fNew[1], m11 = rNew[1], m12 = uNew[1];
  const m20 = fNew[2], m21 = rNew[2], m22 = uNew[2];
  const tr = m00 + m11 + m22;
  let qw, qx, qy, qz;
  if (tr > 0) {
    const S = Math.sqrt(tr + 1) * 2;
    qw = 0.25 * S; qx = (m21 - m12) / S; qy = (m02 - m20) / S; qz = (m10 - m01) / S;
  } else if (m00 > m11 && m00 > m22) {
    const S = Math.sqrt(1 + m00 - m11 - m22) * 2;
    qw = (m21 - m12) / S; qx = 0.25 * S; qy = (m01 + m10) / S; qz = (m02 + m20) / S;
  } else if (m11 > m22) {
    const S = Math.sqrt(1 + m11 - m00 - m22) * 2;
    qw = (m02 - m20) / S; qx = (m01 + m10) / S; qy = 0.25 * S; qz = (m12 + m21) / S;
  } else {
    const S = Math.sqrt(1 + m22 - m00 - m11) * 2;
    qw = (m10 - m01) / S; qx = (m02 + m20) / S; qy = (m12 + m21) / S; qz = 0.25 * S;
  }
  car.rot = eulerFromQuat(qNormalize([qx, qy, qz, qw]));
}

/** drive on a wall/ceiling: generalised ground step with a surface normal */
export function stepCarWall(car, input, dt, C) {
  const CC = C.car;
  const n = car.surfaceN;
  const supersonic = Math.hypot(...car.vel) >= CC.supersonic_min_speed;
  const sticky = supersonic ? STICKY_SUPERSONIC : STICKY;

  // full gravity vector + sticky press into the surface
  // (the wall clamp below cancels the normal component each tick, so
  //  gravity's tangential part is what actually accelerates the car)
  car.vel[2] += C.gravity_z * dt;
  car.vel[0] += -n[0] * sticky * dt;
  car.vel[1] += -n[1] * sticky * dt;
  car.vel[2] += -n[2] * sticky * dt;

  const q = qFromEuler(car.rot);
  const f = qRotate(q, [1, 0, 0]);
  let vf = dot(car.vel, f);
  let vr = dot(car.vel, qRotate(q, [0, 1, 0]));

  // yaw control about the surface normal
  const steer = Math.max(-1, Math.min(1, input.s ?? 0));
  if (Math.abs(vf) > 1) {
    const k = curvature(vf, C);
    const yawRate = (CC.yaw_sign ?? 1) * steer * k * vf;
    const half = yawRate * dt / 2;
    const qYaw = [n[0] * Math.sin(half), n[1] * Math.sin(half), n[2] * Math.sin(half), Math.cos(half)];
    car.rot = eulerFromQuat(qNormalize(qMul(qYaw, q)));
  }

  // throttle / boost along the wall heading
  const q2 = qFromEuler(car.rot);
  const f2 = qRotate(q2, [1, 0, 0]);
  const r2 = qRotate(q2, [0, 1, 0]);
  const throttle = Math.max(-1, Math.min(1, input.t ?? 0));
  let af = 0;
  if (input.b && car.boost > 0) {
    af += CC.boost_accel;
    car.boost = Math.max(0, car.boost - CC.boost_consumption_per_sec * dt);
  }
  if (throttle !== 0 && Math.abs(vf) < CC.max_throttle_speed) {
    const t = Math.min(Math.abs(vf), 1400) / 1400;
    af += throttle * (CC.throttle_accel_0_to_1400 + t * (CC.throttle_accel_at_1400 - CC.throttle_accel_0_to_1400));
  }
  vf += af * dt;
  vr *= Math.exp(-(input.h ? 2 : CC.lateral_friction) * dt);

  car.vel[0] = f2[0] * vf + r2[0] * vr;
  car.vel[1] = f2[1] * vf + r2[1] * vr;
  car.vel[2] = f2[2] * vf + r2[2] * vr;

  car.pos[0] += car.vel[0] * dt;
  car.pos[1] += car.vel[1] * dt;
  car.pos[2] += car.vel[2] * dt;

  // attachment: hold position on the wall plane, cancel inward velocity
  const halfW = 4096 - 42, halfL = 5120 - 42;
  if (n[0] !== 0) car.pos[0] = Math.sign(n[0]) * -halfW;
  if (n[1] !== 0) car.pos[1] = Math.sign(n[1]) * -halfL;
  const vn = car.vel[0] * n[0] + car.vel[1] * n[1] + car.vel[2] * n[2];
  if (vn < 0) {
    car.vel[0] -= n[0] * vn;
    car.vel[1] -= n[1] * vn;
    car.vel[2] -= n[2] * vn;
  }

  // jump off the wall: fresh press pushes along the surface normal
  if (input.j > 0.5 && !(car.prevJump > 0.5)) {
    car.vel[0] += n[0] * JUMP_IMPULSE;
    car.vel[1] += n[1] * JUMP_IMPULSE;
    car.vel[2] += n[2] * JUMP_IMPULSE;
    car.jumpHold = CC.jump_max_hold_time;
    car.surfaceN = [0, 0, 1]; // airborne
    return;
  }

  // detach: sliding down onto the floor, or drove off the wall top
  if (car.pos[2] > 2044 - 42) {
    car.pos[2] = 2044 - 42;
    car.vel[2] = 0;
    car.surfaceN = [0, 0, 1];
    return;
  }
  if (car.pos[2] <= CAR_REST_Z + 1 && car.vel[2] < 0) {
    car.pos[2] = CAR_REST_Z;
    relevelOnSurface(car, [0, 0, 1]); // back onto wheels, keep heading
    car.surfaceN = [0, 0, 1];
  }
}

/** convenience: car state from a recorded tick car dict */
export function carFromTick(t) {
  return {
    pos: [...t.p],
    vel: [...t.v],
    rot: [...t.rot],
    angVel: angVelFromRecorded(t.av),
    boost: t.boost,
  };
}

/**
 * RLBot v5 reports angular velocity in world frame with x/y sign flipped
 * relative to our convention (solved empirically: world [(-1,-1,+1)]).
 * Convert recorded av -> our internal world-frame angVel.
 */
export function angVelFromRecorded(av) {
  return [-(av?.[0] ?? 0), -(av?.[1] ?? 0), av?.[2] ?? 0];
}
