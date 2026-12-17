/* Built-in AI driver operating in native RocketSim coordinates (UU):
 *   +X = left (from Blue), -X = right, +Y = Orange goal (+5120), +Z = up.
 * Produces standard 8-field RocketSim CarControls — identical physics to a human
 * or an external Nexto / RLGym agent.
 *
 * Also exports Nexto's exact 90-action LookupAction table (Rolv-Arild/Necto)
 * so external agents and verification tests can drive discrete actions directly.
 */
import type { BallSnap, CarControls, CarSnap, PadSnap } from "./physics/rocketsim";
import { ARENA_UU, BALL_UU, GRAVITY_UU } from "./physics/constants";
import type { Difficulty } from "../settings";

export interface BotProfile {
  decisionInterval: number; // seconds between replans (Nexto = 8/120 ≈ 0.0667s)
  aimErr: number;           // radians
  useBoost: boolean;
  useFlip: boolean;
  useAerial: boolean;
  leadMax: number;          // seconds
  topSpeed: number;         // UU/s
}

export const BOT_PROFILES: Record<Difficulty, BotProfile> = {
  rookie:  { decisionInterval: 0.25, aimErr: 0.22, useBoost: false, useFlip: false, useAerial: false, leadMax: 0.15, topSpeed: 1350 },
  pro:     { decisionInterval: 0.10, aimErr: 0.08, useBoost: true,  useFlip: true,  useAerial: true,  leadMax: 0.65, topSpeed: 2250 },
  allstar: { decisionInterval: 0.05, aimErr: 0.015, useBoost: true, useFlip: true,  useAerial: true,  leadMax: 1.25, topSpeed: 2300 },
};

export interface BotMemory {
  think: number;
  tx: number;
  ty: number;
  tz: number;
  wantPad: boolean;
  flipStage: 0 | 1 | 2;
  flipTimer: number;
  flipPitch: number;
  flipYaw: number;
  jumpHold: number;
  aerialing: boolean;
}

export function makeBotMemory(): BotMemory {
  return {
    think: Math.random() * 0.1,
    tx: 0, ty: 0, tz: 93,
    wantPad: false,
    flipStage: 0, flipTimer: 0, flipPitch: -1, flipYaw: 0,
    jumpHold: 0, aerialing: false,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrap(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// Fast ballistic + bounce ball prediction in UU (for bot intercept timing)
function predictBall(ball: BallSnap, t: number): { x: number; y: number; z: number } {
  const steps = Math.max(1, Math.min(20, Math.ceil(t / 0.06)));
  const dt = t / steps;
  let x = ball.pos.x, y = ball.pos.y, z = ball.pos.z;
  let vx = ball.vel.x, vy = ball.vel.y, vz = ball.vel.z;
  const R = BALL_UU.REST_Z;
  const hx = ARENA_UU.HALF_X - R;
  const hy = ARENA_UU.HALF_Y - R;
  for (let i = 0; i < steps; i++) {
    vz -= GRAVITY_UU * dt;
    const drag = Math.exp(-0.03 * dt);
    vx *= drag; vy *= drag; vz *= drag;
    x += vx * dt; y += vy * dt; z += vz * dt;
    if (z < R) { z = R; vz = Math.abs(vz) * 0.6; }
    if (x > hx) { x = hx; vx = -Math.abs(vx) * 0.6; }
    else if (x < -hx) { x = -hx; vx = Math.abs(vx) * 0.6; }
    if (Math.abs(x) > 892) {
      if (y > hy) { y = hy; vy = -Math.abs(vy) * 0.6; }
      else if (y < -hy) { y = -hy; vy = Math.abs(vy) * 0.6; }
    }
  }
  return { x, y, z };
}

/**
 * Compute RocketSim CarControls for a bot.
 * Recall in RocketSim:
 *   +Y = Orange goal (team 0 Blue attacks +Y, team 1 Orange attacks -Y)
 *   rot.forward = local nose, rot.right = screen right (-X when facing +Y), rot.up = roof
 *   steer/yaw > 0 turns toward rot.right; pitch < 0 noses down (forward flip)
 */
export function botControls(
  mem: BotMemory,
  car: CarSnap,
  ball: BallSnap,
  pads: PadSnap[],
  slot: number,
  teamSize: number,
  prof: BotProfile,
  dt: number,
  time: number,
): CarControls {
  const out: CarControls = {
    throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0,
    jump: false, boost: false, handbrake: false,
  };
  if (car.isDemoed) return out;

  const attackY = car.team === 0 ? 1 : -1; // Blue attacks +Y, Orange attacks -Y
  const enemyGoalY = attackY * ARENA_UU.HALF_Y;
  const ownGoalY = -enemyGoalY;

  const fwd = car.rot.forward;
  const right = car.rot.right;
  const up = car.rot.up;
  const speed = Math.hypot(car.vel.x, car.vel.y, car.vel.z);
  const fwdSpeed = car.vel.x * fwd.x + car.vel.y * fwd.y + car.vel.z * fwd.z;

  // Continue an in-progress flip sequence (jump -> 1 tick -> release -> dodge)
  if (mem.flipStage === 1) {
    mem.flipTimer -= dt;
    out.throttle = 1;
    out.boost = prof.useBoost && mem.flipPitch < 0 && car.boost > 0 && speed < 2280;
    if (mem.flipTimer <= 0 && !car.isOnGround) {
      mem.flipStage = 2;
      mem.flipTimer = 0.04;
    } else if (car.isOnGround && mem.flipTimer < -0.2) {
      mem.flipStage = 0;
    } else {
      return out;
    }
  }
  if (mem.flipStage === 2) {
    out.throttle = 1;
    out.pitch = mem.flipPitch;
    out.yaw = mem.flipYaw;
    out.jump = true;
    mem.flipTimer -= dt;
    if (mem.flipTimer <= 0 || car.hasFlipped || car.isOnGround) mem.flipStage = 0;
    return out;
  }

  // Flip recovery when airborne (and not actively flipping)
  if (!car.isOnGround) {
    if (car.isAutoFlipping || car.isFlipping) {
      out.throttle = 1;
      out.boost = prof.useBoost && fwd.y * attackY > 0.7 && car.pos.z < 500 && car.boost > 20;
      return out;
    }
    // Upside-down on floor: press jump to trigger auto-flip
    if (car.hasWorldContact && up.z < -0.85 && car.pos.z < 120) {
      out.jump = true;
      return out;
    }
    // Air recovery: point nose toward horizontal velocity and roll upright
    const vLen = Math.hypot(car.vel.x, car.vel.y);
    const desX = vLen > 200 ? car.vel.x / vLen : (ball.pos.x - car.pos.x);
    const desY = vLen > 200 ? car.vel.y / vLen : (ball.pos.y - car.pos.y);
    const dLen = Math.hypot(desX, desY) || 1;
    const tx = desX / dLen, ty = desY / dLen;
    // Slight downward pitch if high, level when near ground
    const tz = mem.aerialing ? clamp((ball.pos.z - car.pos.z) / 500, -0.3, 0.7) : -0.1;
    const localF = tx * fwd.x + ty * fwd.y + tz * fwd.z;
    const localR = tx * right.x + ty * right.y + tz * right.z;
    const localU = tx * up.x + ty * up.y + tz * up.z;
    // Pitch: pitch > 0 noses UP (toward +up)
    out.pitch = clamp(Math.atan2(localU, Math.max(0.1, localF)) * 3.0, -1, 1);
    // Yaw: yaw > 0 turns toward +right
    out.yaw = clamp(Math.atan2(localR, Math.max(0.1, localF)) * 3.0, -1, 1);
    // Roll upright: bring world +Z (0,0,1) onto car +up
    const rollErr = Math.atan2(right.z, up.z); // >0 means right side is higher -> roll right (+1)
    out.roll = clamp(rollErr * 4.0, -1, 1);
    out.throttle = 1;
    if (mem.aerialing) {
      out.boost = prof.useBoost && localF > 0.75 && car.boost > 0 && car.pos.z < ball.pos.z + 120;
      if (car.pos.z > ball.pos.z + 250 || Math.hypot(ball.pos.x - car.pos.x, ball.pos.y - car.pos.y) > 2600) {
        mem.aerialing = false;
      }
    }
    if (mem.jumpHold > 0) {
      mem.jumpHold -= dt;
      out.jump = true;
    }
    return out;
  }

  mem.aerialing = false;
  mem.jumpHold = 0;

  // Stuck on roof/side near ground
  if (up.z < 0.2 && car.pos.z > 400) {
    // Driving high on a wall: jump off cleanly toward the field
    out.jump = true;
    out.throttle = 1;
    return out;
  }

  // Replan target
  mem.think -= dt;
  const distBall = Math.hypot(ball.pos.x - car.pos.x, ball.pos.y - car.pos.y);
  const isKickoff = Math.hypot(ball.pos.x, ball.pos.y) < 30 && Math.hypot(ball.vel.x, ball.vel.y) < 30;

  if (mem.think <= 0 || isKickoff) {
    mem.think = prof.decisionInterval * (0.85 + Math.random() * 0.3);
    mem.wantPad = false;

    const estSpeed = Math.max(1100, Math.min(prof.topSpeed, speed + 400));
    const tLead = isKickoff ? 0 : clamp((distBall / estSpeed) * 0.72, 0, prof.leadMax);
    const pred = predictBall(ball, tLead);

    // Vector from predicted ball to enemy goal center
    const gx = 0 - pred.x;
    const gy = enemyGoalY - pred.y;
    const gl = Math.hypot(gx, gy) || 1;
    const gnx = gx / gl, gny = gy / gl;

    // Are we on the attacking side of the ball (between ball and own goal)?
    const carToBallX = pred.x - car.pos.x;
    const carToBallY = pred.y - car.pos.y;
    const onSide = carToBallX * gnx + carToBallY * gny > -80;

    if (isKickoff) {
      // Straight through the center of the ball (slightly offset toward own goal)
      mem.tx = pred.x - gnx * 40;
      mem.ty = pred.y - gny * 40;
      mem.tz = pred.z;
    } else if (onSide) {
      // Offset behind ball proportionally to lateral alignment so the car curves into the shot
      const align = clamp((carToBallX * gnx + carToBallY * gny) / (Math.hypot(carToBallX, carToBallY) || 1), -1, 1);
      const offset = (1 - align) * 420 + 60;
      mem.tx = pred.x - gnx * offset;
      mem.ty = pred.y - gny * offset;
      mem.tz = pred.z;
    } else {
      // Shadow / swing wide back toward own goal
      const sideSign = car.pos.x >= pred.x ? 1 : -1;
      mem.tx = clamp(pred.x + sideSign * 650, -ARENA_UU.HALF_X + 450, ARENA_UU.HALF_X - 450);
      mem.ty = clamp(pred.y - attackY * 550, -ARENA_UU.HALF_Y + 450, ARENA_UU.HALF_Y - 450);
      mem.tz = 93;
    }

    // 2v2 second man rotates to midfield/back-post shadow unless ball is close
    if (teamSize > 1 && slot > 0 && !isKickoff && distBall > 1400) {
      const targetY = clamp(pred.y * 0.45 + ownGoalY * 0.45, -ARENA_UU.HALF_Y + 700, ARENA_UU.HALF_Y - 700);
      mem.tx = clamp(pred.x * 0.35 + (pred.x > 0 ? -700 : 700), -2600, 2600);
      mem.ty = targetY;
      mem.tz = 93;
      // Grab a nearby big pad when rotating and low on boost
      if (car.boost < 40) {
        let bestD = 1200;
        for (const p of pads) {
          if (!p.isBig || !p.isActive) continue;
          const d = Math.hypot(p.pos.x - car.pos.x, p.pos.y - car.pos.y);
          if (d < bestD) { bestD = d; mem.tx = p.pos.x; mem.ty = p.pos.y; mem.wantPad = true; }
        }
      }
    }

    // Keep ground target away from sharp corner jams
    mem.tx = clamp(mem.tx, -ARENA_UU.HALF_X + 260, ARENA_UU.HALF_X - 260);
    mem.ty = clamp(mem.ty, -ARENA_UU.HALF_Y + 260, ARENA_UU.HALF_Y - 260);
  }

  // Steer toward target in car's local tangent plane (right = +steer!)
  const dx = mem.tx - car.pos.x;
  const dy = mem.ty - car.pos.y;
  const dist = Math.hypot(dx, dy) || 1;
  const localF = (dx * fwd.x + dy * fwd.y) / dist;
  const localR = (dx * right.x + dy * right.y) / dist;
  const wobble = isKickoff ? 0 : Math.sin(time * 2.1 + car.id * 3.1) * prof.aimErr;
  const angle = wrap(Math.atan2(localR, localF) + wobble);

  // Reverse only if directly behind at low speed
  if (Math.abs(angle) > 2.4 && fwdSpeed < 400 && dist < 800) {
    out.throttle = -1;
    out.steer = angle > 0 ? -1 : 1;
  } else {
    out.throttle = fwdSpeed > prof.topSpeed ? 0 : 1;
    out.steer = clamp(angle * 3.8, -1, 1);
    out.handbrake = Math.abs(angle) > 1.35 && fwdSpeed > 700;
  }

  out.boost =
    prof.useBoost &&
    Math.abs(angle) < 0.22 &&
    dist > 450 &&
    car.boost > 0 &&
    fwdSpeed < Math.min(2290, prof.topSpeed) &&
    !out.handbrake &&
    (isKickoff || distBall > 600 || mem.wantPad);

  // Dodge into the ball on close aligned strikes
  if (prof.useFlip && !mem.wantPad && distBall < 480 && ball.pos.z < 220 && Math.abs(angle) < 0.35 && fwdSpeed > 650) {
    out.jump = true;
    mem.flipStage = 1;
    mem.flipTimer = 0.08;
    mem.flipPitch = -1;
    mem.flipYaw = clamp(angle * 2.0, -0.8, 0.8);
    return out;
  }

  // Kickoff / long-run speed flip when straight and fast
  if (prof.useFlip && Math.abs(angle) < 0.08 && dist > 1800 && fwdSpeed > 1100 && fwdSpeed < 1900 && car.boost < 15) {
    out.jump = true;
    mem.flipStage = 1;
    mem.flipTimer = 0.09;
    mem.flipPitch = -1;
    mem.flipYaw = 0;
    return out;
  }

  // Jump / low aerial when ball is bouncing overhead and close
  if (prof.useAerial && !mem.wantPad && distBall < 560 && ball.pos.z > 200 && ball.pos.z < 520 && Math.abs(angle) < 0.4) {
    out.jump = true;
    mem.jumpHold = 0.18;
    mem.aerialing = ball.pos.z > 320;
  }

  return out;
}

/**
 * Nexto's exact 90-action discrete lookup table (Rolv-Arild/Necto LookupAction).
 * Order: [throttle, steer, pitch, yaw, roll, jump, boost, handbrake].
 */
export const NEXTO_LOOKUP_TABLE: readonly CarControls[] = (() => {
  const bins = [-1, 0, 1];
  const actions: CarControls[] = [];
  // Ground (throttle, steer, boost, handbrake)
  for (const throttle of bins) {
    for (const steer of bins) {
      for (const boost of [0, 1]) {
        for (const handbrake of [0, 1]) {
          if (boost === 1 && throttle !== 1) continue;
          actions.push({
            throttle: throttle || boost,
            steer, pitch: 0, yaw: steer, roll: 0,
            jump: false, boost: boost === 1, handbrake: handbrake === 1,
          });
        }
      }
    }
  }
  // Aerial (pitch, yaw, roll, jump, boost)
  for (const pitch of bins) {
    for (const yaw of bins) {
      for (const roll of bins) {
        for (const jump of [0, 1]) {
          for (const boost of [0, 1]) {
            if (jump === 1 && yaw !== 0) continue; // only need roll for sideflip
            if (pitch === 0 && roll === 0 && jump === 0) continue; // duplicate with ground
            const handbrake = jump === 1 && (pitch !== 0 || yaw !== 0 || roll !== 0);
            actions.push({
              throttle: boost,
              steer: yaw, pitch, yaw, roll,
              jump: jump === 1, boost: boost === 1, handbrake,
            });
          }
        }
      }
    }
  }
  return actions;
})();
