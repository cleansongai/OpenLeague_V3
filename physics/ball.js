/**
 * OpenLeague ball physics — original implementation of the publicly-documented
 * Rocket League ball state-update math (same approach as RocketSim).
 *
 * All state is in RL coordinates:
 *   x = field length (goals at y = ±5120!) — NOTE: length axis is Y in RLBot v5
 *   y = field width
 *   z = up
 * Velocities in uu/s, angular velocity in rad/s, dt in seconds.
 */

/**
 * Step the ball forward by dt.
 * @param {{pos: number[], vel: number[], angVel: number[]}} ball  mutated in place
 * @param {number} dt  seconds
 * @param {object} C   constants (see constants.json)
 * @param {object} [field]  arena bounds: {halfWidthX, halfLengthY, ceiling}
 */
export function stepBall(ball, dt, C, field) {
  const R = C.ball.radius;

  // 1) gravity + drag on velocity
  const drag = Math.exp(-C.ball.drag * dt);
  ball.vel[0] *= drag;
  ball.vel[1] *= drag;
  ball.vel[2] = ball.vel[2] * drag + C.gravity_z * dt;

  // 2) speed clamp
  const speed = Math.hypot(ball.vel[0], ball.vel[1], ball.vel[2]);
  if (speed > C.ball.max_speed) {
    const k = C.ball.max_speed / speed;
    ball.vel[0] *= k; ball.vel[1] *= k; ball.vel[2] *= k;
  }

  // 3) integrate position
  ball.pos[0] += ball.vel[0] * dt;
  ball.pos[1] += ball.vel[1] * dt;
  ball.pos[2] += ball.vel[2] * dt;

  // 4) collisions (simple planes for now; corner ramps & goals come later)
  if (field) {
    collideBallArena(ball, C, field, dt);
  }
}

/**
 * Arena collision: floor, ceiling, 2 side walls, 2 back walls (goal openings).
 * Bounce: restitution on the normal axis; tangential velocity is nearly
 * preserved on floor bounces (measured: ×0.982) — the ball rolls.
 */
function collideBallArena(ball, C, field, dt) {
  const R = C.ball.radius;
  const e = C.ball.restitution;
  const tRatio = C.ball.tangential_ratio;

  const bounceAxis = (axis, limit, dir) => {
    const v = ball.vel[axis];
    if (dir * ball.pos[axis] > limit && dir * v > 0) {
      ball.pos[axis] = dir * limit;
      // normal component: bounce with restitution
      ball.vel[axis] = -v * e;
      // tangent components: nearly preserved (rolling)
      const others = [0, 1, 2].filter((i) => i !== axis);
      for (const o of others) ball.vel[o] *= tRatio;
    }
  };

  // floor contact: real bounce above the threshold, rolling contact below.
  // (RL's ball rests at ~93.2uu, not the geometric radius — measured.)
  const REST_H = C.ball.rest_height ?? R;
  const ROLL_VZ = C.ball.roll_vz_threshold ?? 90;
  if (ball.pos[2] < REST_H && ball.vel[2] < 0) {
    ball.pos[2] = REST_H;
    if (ball.vel[2] < -ROLL_VZ) {
      // genuine bounce: restitution + spin-coupled slip impulse
      const q = (2 / 3) * (1 - C.ball.bounce_slip_keep);
      const sx = ball.vel[0] - R * ball.angVel[1];
      const sy = ball.vel[1] + R * ball.angVel[0];
      const dvx = -q * sx;
      const dvy = -q * sy;
      ball.vel[0] += dvx;
      ball.vel[1] += dvy;
      ball.vel[2] = -ball.vel[2] * e;
      ball.angVel[0] += (5 / (2 * R)) * (-dvy);
      ball.angVel[1] += (5 / (2 * R)) * (dvx);
    } else {
      // rolling contact: kill vz, apply rolling drag, converge spin to rolling
      ball.vel[2] = 0;
      const rollDrag = Math.exp(-C.ball.roll_drag * dt);
      ball.vel[0] *= rollDrag;
      ball.vel[1] *= rollDrag;
      const k = Math.min(1, C.ball.roll_spin_coupling * dt * 120); // per-tick blend
      // rolling condition: ω_y = v_x/R, ω_x = -v_y/R
      ball.angVel[1] += k * (ball.vel[0] / R - ball.angVel[1]);
      ball.angVel[0] += k * (-ball.vel[1] / R - ball.angVel[0]);
    }
  }
  if (field.ceiling && ball.pos[2] > field.ceiling - R && ball.vel[2] > 0) {
    ball.pos[2] = field.ceiling - R;
    ball.vel[2] = -ball.vel[2] * e;
    ball.vel[0] *= tRatio;
    ball.vel[1] *= tRatio;
  }

  // side walls at x = ±halfWidthX
  bounceAxis(0, field.halfWidthX - R, -1);
  bounceAxis(0, field.halfWidthX - R, +1);
  // back walls at y = ±halfLengthY — but with a goal opening
  const inGoalMouth =
    Math.abs(ball.pos[0]) < (field.goalHalfWidth || 890) - R &&
    ball.pos[2] < (field.goalHeight || 642) - R;
  if (!inGoalMouth) {
    bounceAxis(1, field.halfLengthY - R, -1);
    bounceAxis(1, field.halfLengthY - R, +1);
  } else {
    // inside the goal: back net at ±(halfLengthY + goalDepth)
    bounceAxis(1, field.halfLengthY + (field.goalDepth || 880) - R, -1);
    bounceAxis(1, field.halfLengthY + (field.goalDepth || 880) - R, +1);
  }
}

/**
 * convenience: ball state from a recorded/captured tick dict
 * (the bridge's "ball" object: {p, v, av, r})
 */
export function ballFromTick(t) {
  return {
    pos: [...t.p],
    vel: [...t.v],
    angVel: [...(t.av || [0, 0, 0])],
  };
}
