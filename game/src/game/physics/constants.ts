/* Rocket League / RocketSim shared constants.
 *
 * All simulation runs inside RocketSim (v2.2.1 + PR #86 + Bullet 3.24) WASM at
 * 120 Hz in Unreal Units (1 uu = 1 cm). Three.js renders at 1 engine unit =
 * 1 metre (UU = 0.01).
 */

export const UU = 0.01;
const u = (v: number) => v * UU;

export const TICK_RATE = 120;
export const TICK = 1 / TICK_RATE;
export const GRAVITY_UU = 650;

export const ARENA_UU = {
  HALF_X: 4096,
  HALF_Y: 5120,
  CEILING_Z: 2048,
  CHAMFER_SUM: 8064,
  R_CORNER: 864,
  RF_SIDE: 256,
  RF_BACK: 160,
  R_CEIL: 512,
};

export const ARENA = {
  HALF_LENGTH: u(ARENA_UU.HALF_Y), // engine X (goal-to-goal)
  HALF_WIDTH: u(ARENA_UU.HALF_X),  // engine Z (side-to-side)
  CEILING: u(ARENA_UU.CEILING_Z),  // engine Y
  CHAMFER_SUM: u(ARENA_UU.CHAMFER_SUM),
  RAMP_RADIUS: u(ARENA_UU.RF_SIDE),
};

export const GOAL_UU = {
  HALF_X: 892.755,
  HEIGHT: 642.775,
  DEPTH: 880,
  SCORE_BASE_Y: 5124.25,
};

export const GOAL_DIMS = {
  HALF_W: u(GOAL_UU.HALF_X),
  HEIGHT: u(GOAL_UU.HEIGHT),
  DEPTH: u(GOAL_UU.DEPTH),
};

export const BALL_UU = {
  R: 91.25,
  REST_Z: 93.15,
  MAX_SPEED: 6000,
  MAX_ANG_SPEED: 6,
};

export const BALL_DIMS = {
  R: u(BALL_UU.R),
  ARENA_R: u(BALL_UU.REST_Z),
  MAX_SPEED: u(BALL_UU.MAX_SPEED),
  RESTITUTION: 0.6,
};

export const CAR_UU = {
  REST_Z: 17.0,
  MAX_SPEED: 2300,
  SUPERSONIC: 2200,
  NO_BOOST_MAX: 1410,
  BOOST_SPAWN: 100 / 3,
  BOOST_MAX: 100,
};

export const CAR_PRESETS = [
  { id: "octane", label: "OCTANE", index: 0 },
  { id: "dominus", label: "DOMINUS", index: 1 },
  { id: "plank", label: "PLANK", index: 2 },
  { id: "breakout", label: "BREAKOUT", index: 3 },
  { id: "hybrid", label: "HYBRID", index: 4 },
  { id: "merc", label: "MERC", index: 5 },
] as const;

export type CarPresetId = (typeof CAR_PRESETS)[number]["id"];

export function presetIndex(id: CarPresetId | string): number {
  return CAR_PRESETS.find((p) => p.id === id)?.index ?? 0;
}
