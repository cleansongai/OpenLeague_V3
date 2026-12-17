/* Typed TypeScript interface over the compiled RocketSim + Bullet 3.24 WASM.
 *
 * Coordinate systems:
 *   RocketSim (RS, UU): left-handed screen space matching Unreal / RLBot:
 *     +X = left (from Blue facing Orange), -X = right
 *     +Y = Orange goal (+5120), -Y = Blue goal (-5120)
 *     +Z = up (floor 0, ceiling 2048)
 *   Three.js (metres, right-handed):
 *     +X = +rs.y * UU  (Orange goal)
 *     +Y = +rs.z * UU  (up)
 *     +Z = -rs.x * UU  (driver's right when Blue faces Orange)
 *
 * Orientation conversion (proper det=+1 rotation for Three.js meshes whose
 * local +Z is nose, +Y is roof, -X is driver's right, +X is driver's left):
 *     colX = (-right.y, -right.z, +right.x)
 *     colY = (+up.y,    +up.z,    -up.x)
 *     colZ = (+fwd.y,   +fwd.z,   -fwd.x)
 */
import * as THREE from "three";
import createRocketSim, { type RocketSimWasmModule } from "./rocketsim_wasm.js";
import { UU } from "./constants";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RotMat {
  forward: Vec3;
  right: Vec3;
  up: Vec3;
}

export interface WheelSnap {
  inContact: boolean;
  inWorldContact: boolean;
  suspensionLength: number; // UU
  steerAngle: number;       // rad (positive = right in RL)
  contactPoint: Vec3;       // UU
}

export interface CarSnap {
  id: number;
  team: 0 | 1;
  preset: number;
  isOnGround: boolean;
  hasJumped: boolean;
  hasDoubleJumped: boolean;
  hasFlipped: boolean;
  isFlipping: boolean;
  isJumping: boolean;
  isBoosting: boolean;
  isSupersonic: boolean;
  isAutoFlipping: boolean;
  isDemoed: boolean;
  hasFlipOrJump: boolean;
  hasFlipReset: boolean;
  gotFlipReset: boolean;
  hasWorldContact: boolean;
  pos: Vec3;    // UU
  vel: Vec3;    // UU/s
  angVel: Vec3; // rad/s (Bullet RH)
  rot: RotMat;
  boost: number;
  handbrakeVal: number;
  jumpTime: number;
  flipTime: number;
  airTime: number;
  airTimeSinceJump: number;
  boostingTime: number;
  supersonicTime: number;
  demoRespawnTimer: number;
  autoFlipTimer: number;
  worldContactNormal: Vec3;
  flipRelTorque: Vec3;
  wheels: [WheelSnap, WheelSnap, WheelSnap, WheelSnap];
}

export interface BallSnap {
  pos: Vec3;    // UU
  vel: Vec3;    // UU/s
  angVel: Vec3; // rad/s
  rot: RotMat;
  radius: number;
  mass: number;
}

export interface PadSnap {
  pos: Vec3; // UU
  isBig: boolean;
  isActive: boolean;
  cooldown: number;
}

export interface ArenaSnapshot {
  tick: number;
  ballScoredTeam: -1 | 0 | 1;
  ball: BallSnap;
  cars: CarSnap[];
  pads: PadSnap[];
}

export interface CarControls {
  throttle: number; // -1..1
  steer: number;    // -1 left .. +1 right
  pitch: number;    // -1 nose down (W) .. +1 nose up (S)
  yaw: number;      // -1 left (A) .. +1 right (D)
  roll: number;     // -1 left (Q/Z/LB) .. +1 right (E/C/RB)
  jump: boolean;
  boost: boolean;
  handbrake: boolean;
}

export const NEUTRAL_CONTROLS: CarControls = {
  throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0,
  jump: false, boost: false, handbrake: false,
};

export type SimEvent =
  | { type: "goal"; tick: number; scoringTeam: 0 | 1 }
  | { type: "bump"; tick: number; bumperId: number; victimId: number }
  | { type: "demo"; tick: number; bumperId: number; victimId: number }
  | { type: "ballHit"; tick: number; carId: number; speedDelta: number; ballPos: Vec3; relPos: Vec3; extraSpeed: number; hadExtra: boolean }
  | { type: "ballBounce"; tick: number; speedDelta: number; ballPos: Vec3 }
  | { type: "padPickup"; tick: number; padIndex: number; isBig: boolean; carId: number };

export interface PresetInfo {
  hitboxSize: Vec3;   // UU (x=len, y=width, z=height)
  hitboxOffset: Vec3; // UU
  frontRadius: number;
  frontRest: number;
  frontOffset: Vec3;  // UU (x>0, y>0 right, z>0)
  backRadius: number;
  backRest: number;
  backOffset: Vec3;
}

export interface MeshPartData {
  vertsUU: Float32Array;
  indices: Int32Array;
}

export const MESH_PARTS = {
  FLOOR_RAMP: 0,
  WALL: 1,
  CEIL_RAMP: 2,
  GOAL_BLUE: 3,
  GOAL_ORANGE: 4,
  POSTS: 5,
} as const;

const HEADER_FLOATS = 4;
const BALL_FLOATS = 20;
const CAR_FLOATS = 72;
const PAD_FLOATS = 6;
const EVENT_STRIDE = 12;
const MAX_SNAP_FLOATS = HEADER_FLOATS + BALL_FLOATS + 16 * CAR_FLOATS + 40 * PAD_FLOATS;

let modulePromise: Promise<RocketSimRuntime> | null = null;

export function rsToThree(rx: number, ry: number, rz: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(ry * UU, rz * UU, -rx * UU);
}

export function rsVecToThree(v: Vec3, out: THREE.Vector3): THREE.Vector3 {
  return out.set(v.y * UU, v.z * UU, -v.x * UU);
}

export function rsDirToThree(v: Vec3, out: THREE.Vector3): THREE.Vector3 {
  return out.set(v.y, v.z, -v.x);
}

export function threeToRs(v: THREE.Vector3): Vec3 {
  return { x: -v.z / UU, y: v.x / UU, z: v.y / UU };
}

const _cx = new THREE.Vector3();
const _cy = new THREE.Vector3();
const _cz = new THREE.Vector3();
const _bm = new THREE.Matrix4();

export function rsRotToThreeQuat(rot: RotMat, out: THREE.Quaternion): THREE.Quaternion {
  _cx.set(-rot.right.y, -rot.right.z, rot.right.x);
  _cy.set(rot.up.y, rot.up.z, -rot.up.x);
  _cz.set(rot.forward.y, rot.forward.z, -rot.forward.x);
  _bm.makeBasis(_cx, _cy, _cz);
  return out.setFromRotationMatrix(_bm);
}

function makeWheel(): WheelSnap {
  return { inContact: false, inWorldContact: false, suspensionLength: 0, steerAngle: 0, contactPoint: { x: 0, y: 0, z: 0 } };
}

function makeCar(): CarSnap {
  return {
    id: 0, team: 0, preset: 0,
    isOnGround: true, hasJumped: false, hasDoubleJumped: false, hasFlipped: false,
    isFlipping: false, isJumping: false, isBoosting: false, isSupersonic: false,
    isAutoFlipping: false, isDemoed: false, hasFlipOrJump: true, hasFlipReset: false,
    gotFlipReset: false, hasWorldContact: false,
    pos: { x: 0, y: 0, z: 17 }, vel: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 },
    rot: { forward: { x: 1, y: 0, z: 0 }, right: { x: 0, y: 1, z: 0 }, up: { x: 0, y: 0, z: 1 } },
    boost: 100 / 3, handbrakeVal: 0, jumpTime: 0, flipTime: 0, airTime: 0,
    airTimeSinceJump: 0, boostingTime: 0, supersonicTime: 0, demoRespawnTimer: 0, autoFlipTimer: 0,
    worldContactNormal: { x: 0, y: 0, z: 1 }, flipRelTorque: { x: 0, y: 0, z: 0 },
    wheels: [makeWheel(), makeWheel(), makeWheel(), makeWheel()],
  };
}

export class RocketSimRuntime {
  readonly mod: RocketSimWasmModule;
  readonly presets: PresetInfo[] = [];
  readonly colTris: number;
  readonly colVerts: number;
  readonly initMs: number;
  private scratch16: number;
  private scratch24: number;

  constructor(mod: RocketSimWasmModule, initMs: number) {
    this.mod = mod;
    this.initMs = initMs;
    this.colTris = mod._rsim_get_col_tri_count();
    this.colVerts = mod._rsim_get_col_vert_count();
    this.scratch16 = mod._malloc(16 * 4);
    this.scratch24 = mod._malloc(24 * 4);
    for (let i = 0; i < 6; i++) {
      mod._rsim_get_preset_info(i, this.scratch16);
      const b = this.scratch16 >> 2;
      const f = mod.HEAPF32;
      this.presets.push({
        hitboxSize: { x: f[b], y: f[b + 1], z: f[b + 2] },
        hitboxOffset: { x: f[b + 3], y: f[b + 4], z: f[b + 5] },
        frontRadius: f[b + 6],
        frontRest: f[b + 7],
        frontOffset: { x: f[b + 8], y: f[b + 9], z: f[b + 10] },
        backRadius: f[b + 11],
        backRest: f[b + 12],
        backOffset: { x: f[b + 13], y: f[b + 14], z: f[b + 15] },
      });
    }
  }

  getMeshPart(part: number): MeshPartData {
    const vc = this.mod._rsim_get_mesh_vert_count(part);
    const ic = this.mod._rsim_get_mesh_index_count(part);
    const vp = this.mod._rsim_get_mesh_verts_ptr(part);
    const ip = this.mod._rsim_get_mesh_indices_ptr(part);
    return {
      vertsUU: new Float32Array(this.mod.HEAPF32.buffer, vp, vc * 3).slice(),
      indices: new Int32Array(this.mod.HEAP32.buffer, ip, ic).slice(),
    };
  }

  createArena(tickRate = 120): RocketSimArena {
    return new RocketSimArena(this, tickRate, this.scratch16, this.scratch24);
  }
}

export class RocketSimArena {
  private rt: RocketSimRuntime;
  private mod: RocketSimWasmModule;
  private handle: number;
  private snapPtr: number;
  private rayPtr: number;
  private carPtr: number;
  private disposed = false;

  readonly snapshot: ArenaSnapshot = {
    tick: 0,
    ballScoredTeam: -1,
    ball: {
      pos: { x: 0, y: 0, z: 93.15 }, vel: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 },
      rot: { forward: { x: 1, y: 0, z: 0 }, right: { x: 0, y: 1, z: 0 }, up: { x: 0, y: 0, z: 1 } },
      radius: 91.25, mass: 30,
    },
    cars: [],
    pads: [],
  };

  constructor(rt: RocketSimRuntime, tickRate: number, rayPtr: number, carPtr: number) {
    this.rt = rt;
    this.mod = rt.mod;
    this.handle = this.mod._rsim_create_arena(tickRate);
    this.snapPtr = this.mod._malloc(MAX_SNAP_FLOATS * 4);
    this.rayPtr = rayPtr;
    this.carPtr = carPtr;
    this.syncSnapshot();
  }

  get runtime(): RocketSimRuntime { return this.rt; }

  setInfiniteBoost(enabled: boolean) { this.mod._rsim_set_infinite_boost(this.handle, enabled ? 1 : 0); }
  setUnlimitedFlips(enabled: boolean) { this.mod._rsim_set_unlimited_flips(this.handle, enabled ? 1 : 0); }

  addCar(team: 0 | 1, preset: number, dodgeDeadzone = 0.5): number {
    return this.mod._rsim_add_car(this.handle, team, preset, dodgeDeadzone);
  }
  removeCar(carId: number) { this.mod._rsim_remove_car(this.handle, carId); }
  clearCars() { this.mod._rsim_clear_cars(this.handle); }
  setCarDeadzone(carId: number, deadzone: number) { this.mod._rsim_set_car_deadzone(this.handle, carId, deadzone); }

  setControls(carId: number, c: CarControls) {
    this.mod._rsim_set_controls(
      this.handle, carId,
      c.throttle, c.steer, c.pitch, c.yaw, c.roll,
      c.jump ? 1 : 0, c.boost ? 1 : 0, c.handbrake ? 1 : 0,
    );
  }

  resetKickoff(seed = -1) {
    this.mod._rsim_reset_kickoff(this.handle, seed);
    this.syncSnapshot();
  }

  resetPads() {
    this.mod._rsim_reset_pads(this.handle);
    this.syncSnapshot();
  }

  setBallState(pos: Vec3, vel: Vec3 = { x: 0, y: 0, z: 0 }, angVel: Vec3 = { x: 0, y: 0, z: 0 }) {
    this.mod._rsim_set_ball_state(this.handle, pos.x, pos.y, pos.z, vel.x, vel.y, vel.z, angVel.x, angVel.y, angVel.z);
    this.syncSnapshot();
  }

  setCarPose(
    carId: number,
    pos: Vec3,
    yaw: number,
    pitch = 0,
    roll = 0,
    vel: Vec3 = { x: 0, y: 0, z: 0 },
    boost = 100 / 3,
    isOnGround = true,
  ) {
    this.mod._rsim_set_car_pose(
      this.handle, carId,
      pos.x, pos.y, pos.z, yaw, pitch, roll, vel.x, vel.y, vel.z,
      boost, isOnGround ? 1 : 0,
    );
    this.syncSnapshot();
  }

  setCarStateFull(carId: number, st: {
    pos: Vec3; vel: Vec3; angVel: Vec3; rot: RotMat; boost: number;
    isOnGround: boolean; hasJumped?: boolean; hasDoubleJumped?: boolean; hasFlipped?: boolean; isDemoed?: boolean;
  }) {
    const f = this.mod.HEAPF32;
    const b = this.carPtr >> 2;
    f[b] = st.pos.x; f[b + 1] = st.pos.y; f[b + 2] = st.pos.z;
    f[b + 3] = st.vel.x; f[b + 4] = st.vel.y; f[b + 5] = st.vel.z;
    f[b + 6] = st.angVel.x; f[b + 7] = st.angVel.y; f[b + 8] = st.angVel.z;
    f[b + 9] = st.rot.forward.x; f[b + 10] = st.rot.forward.y; f[b + 11] = st.rot.forward.z;
    f[b + 12] = st.rot.right.x; f[b + 13] = st.rot.right.y; f[b + 14] = st.rot.right.z;
    f[b + 15] = st.rot.up.x; f[b + 16] = st.rot.up.y; f[b + 17] = st.rot.up.z;
    f[b + 18] = st.boost;
    f[b + 19] = st.isOnGround ? 1 : 0;
    f[b + 20] = st.hasJumped ? 1 : 0;
    f[b + 21] = st.hasDoubleJumped ? 1 : 0;
    f[b + 22] = st.hasFlipped ? 1 : 0;
    f[b + 23] = st.isDemoed ? 1 : 0;
    this.mod._rsim_set_car_state_full(this.handle, carId, this.carPtr);
    this.syncSnapshot();
  }

  step(ticks = 1): SimEvent[] {
    this.mod._rsim_step(this.handle, ticks);
    this.syncSnapshot();
    const count = this.mod._rsim_get_event_count(this.handle);
    if (count === 0) return [];
    const ptr = this.mod._rsim_get_events_ptr(this.handle);
    const f = this.mod.HEAPF32;
    const events: SimEvent[] = [];
    for (let i = 0; i < count; i++) {
      const b = (ptr >> 2) + i * EVENT_STRIDE;
      const type = f[b] | 0;
      const tick = f[b + 1] | 0;
      if (type === 1) events.push({ type: "goal", tick, scoringTeam: (f[b + 2] | 0) as 0 | 1 });
      else if (type === 2) events.push({ type: "bump", tick, bumperId: f[b + 2] | 0, victimId: f[b + 3] | 0 });
      else if (type === 3) events.push({ type: "demo", tick, bumperId: f[b + 2] | 0, victimId: f[b + 3] | 0 });
      else if (type === 4) {
        events.push({
          type: "ballHit", tick, carId: f[b + 2] | 0, speedDelta: f[b + 3],
          ballPos: { x: f[b + 4], y: f[b + 5], z: f[b + 6] },
          relPos: { x: f[b + 7], y: f[b + 8], z: f[b + 9] },
          extraSpeed: f[b + 10], hadExtra: f[b + 11] > 0.5,
        });
      } else if (type === 5) {
        events.push({ type: "ballBounce", tick, speedDelta: f[b + 2], ballPos: { x: f[b + 3], y: f[b + 4], z: f[b + 5] } });
      } else if (type === 6) {
        events.push({ type: "padPickup", tick, padIndex: f[b + 2] | 0, isBig: f[b + 3] > 0.5, carId: f[b + 4] | 0 });
      }
    }
    return events;
  }

  syncSnapshot() {
    this.mod._rsim_write_snapshot(this.handle, this.snapPtr);
    const f = this.mod.HEAPF32;
    let o = this.snapPtr >> 2;
    const s = this.snapshot;
    s.tick = f[o++] | 0;
    const carCount = f[o++] | 0;
    const padCount = f[o++] | 0;
    s.ballScoredTeam = (f[o++] | 0) as -1 | 0 | 1;

    const bl = s.ball;
    bl.pos.x = f[o++]; bl.pos.y = f[o++]; bl.pos.z = f[o++];
    bl.vel.x = f[o++]; bl.vel.y = f[o++]; bl.vel.z = f[o++];
    bl.angVel.x = f[o++]; bl.angVel.y = f[o++]; bl.angVel.z = f[o++];
    bl.rot.forward.x = f[o++]; bl.rot.forward.y = f[o++]; bl.rot.forward.z = f[o++];
    bl.rot.right.x = f[o++]; bl.rot.right.y = f[o++]; bl.rot.right.z = f[o++];
    bl.rot.up.x = f[o++]; bl.rot.up.y = f[o++]; bl.rot.up.z = f[o++];
    bl.radius = f[o++]; bl.mass = f[o++];

    while (s.cars.length < carCount) s.cars.push(makeCar());
    if (s.cars.length > carCount) s.cars.length = carCount;
    for (let i = 0; i < carCount; i++) {
      const base = o;
      const c = s.cars[i];
      c.id = f[o++] | 0;
      c.team = (f[o++] | 0) as 0 | 1;
      c.preset = f[o++] | 0;
      const flags = f[o++] | 0;
      c.isOnGround = (flags & 1) !== 0;
      c.hasJumped = (flags & 2) !== 0;
      c.hasDoubleJumped = (flags & 4) !== 0;
      c.hasFlipped = (flags & 8) !== 0;
      c.isFlipping = (flags & 16) !== 0;
      c.isJumping = (flags & 32) !== 0;
      c.isBoosting = (flags & 64) !== 0;
      c.isSupersonic = (flags & 128) !== 0;
      c.isAutoFlipping = (flags & 256) !== 0;
      c.isDemoed = (flags & 512) !== 0;
      c.hasFlipOrJump = (flags & 1024) !== 0;
      c.hasFlipReset = (flags & 2048) !== 0;
      c.gotFlipReset = (flags & 4096) !== 0;
      c.hasWorldContact = (flags & 8192) !== 0;

      c.pos.x = f[o++]; c.pos.y = f[o++]; c.pos.z = f[o++];
      c.vel.x = f[o++]; c.vel.y = f[o++]; c.vel.z = f[o++];
      c.angVel.x = f[o++]; c.angVel.y = f[o++]; c.angVel.z = f[o++];
      c.rot.forward.x = f[o++]; c.rot.forward.y = f[o++]; c.rot.forward.z = f[o++];
      c.rot.right.x = f[o++]; c.rot.right.y = f[o++]; c.rot.right.z = f[o++];
      c.rot.up.x = f[o++]; c.rot.up.y = f[o++]; c.rot.up.z = f[o++];

      c.boost = f[o++];
      c.handbrakeVal = f[o++];
      c.jumpTime = f[o++];
      c.flipTime = f[o++];
      c.airTime = f[o++];
      c.airTimeSinceJump = f[o++];
      c.boostingTime = f[o++];
      c.supersonicTime = f[o++];
      c.demoRespawnTimer = f[o++];
      c.autoFlipTimer = f[o++];

      c.worldContactNormal.x = f[o++]; c.worldContactNormal.y = f[o++]; c.worldContactNormal.z = f[o++];
      c.flipRelTorque.x = f[o++]; c.flipRelTorque.y = f[o++]; c.flipRelTorque.z = f[o++];

      for (let w = 0; w < 4; w++) {
        const ws = c.wheels[w];
        ws.inContact = f[o++] > 0.5;
        ws.inWorldContact = f[o++] > 0.5;
        ws.suspensionLength = f[o++];
        ws.steerAngle = f[o++];
        ws.contactPoint.x = f[o++]; ws.contactPoint.y = f[o++]; ws.contactPoint.z = f[o++];
      }
      o = base + CAR_FLOATS;
    }

    while (s.pads.length < padCount) s.pads.push({ pos: { x: 0, y: 0, z: 70 }, isBig: false, isActive: true, cooldown: 0 });
    if (s.pads.length > padCount) s.pads.length = padCount;
    for (let i = 0; i < padCount; i++) {
      const p = s.pads[i];
      p.pos.x = f[o++]; p.pos.y = f[o++]; p.pos.z = f[o++];
      p.isBig = f[o++] > 0.5;
      p.isActive = f[o++] > 0.5;
      p.cooldown = f[o++];
    }
    void PAD_FLOATS;
  }

  raycastWorld(origin: Vec3, dir: Vec3, maxDist: number): { fraction: number; point: Vec3; normal: Vec3 } | null {
    const hit = this.mod._rsim_raycast_world(
      this.handle, origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, maxDist, this.rayPtr,
    );
    if (!hit) return null;
    const f = this.mod.HEAPF32;
    const b = this.rayPtr >> 2;
    return {
      fraction: f[b],
      point: { x: f[b + 1], y: f[b + 2], z: f[b + 3] },
      normal: { x: f[b + 4], y: f[b + 5], z: f[b + 6] },
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.mod._free(this.snapPtr);
    this.mod._rsim_destroy_arena(this.handle);
  }
}

export function loadRocketSim(): Promise<RocketSimRuntime> {
  if (!modulePromise) {
    modulePromise = (async () => {
      const t0 = performance.now();
      const mod = await createRocketSim();
      mod._rsim_init();
      return new RocketSimRuntime(mod, performance.now() - t0);
    })();
  }
  return modulePromise;
}
