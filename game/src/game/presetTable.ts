/* Exact RocketSim hitbox presets, captured from the game runtime, so
 * standalone tools (Model Lab page) can run without the WASM engine.
 * Order matches CAR_PRESETS: octane, dominus, plank, breakout, hybrid, merc. */
import type { PresetInfo } from "./physics/rocketsim";
import type { CarPresetId } from "./physics/constants";

export const PRESET_TABLE: Record<CarPresetId, PresetInfo> = {
  octane: {
    hitboxSize: { x: 120.507, y: 86.699, z: 38.659 },
    hitboxOffset: { x: 13.876, y: 0, z: 20.755 },
    frontRadius: 12.5, frontRest: 38.755, frontOffset: { x: 51.25, y: 25.9, z: 20.75 },
    backRadius: 15, backRest: 37.055, backOffset: { x: -33.75, y: 29.5, z: 20.75 },
  },
  dominus: {
    hitboxSize: { x: 130.427, y: 85.78, z: 33.8 },
    hitboxOffset: { x: 9, y: 0, z: 15.75 },
    frontRadius: 12, frontRest: 33.95, frontOffset: { x: 50.3, y: 31.1, z: 15.75 },
    backRadius: 13.5, backRest: 33.85, backOffset: { x: -34.75, y: 33, z: 15.75 },
  },
  plank: {
    hitboxSize: { x: 131.32, y: 87.17, z: 31.894 },
    hitboxOffset: { x: 9.009, y: 0, z: 12.094 },
    frontRadius: 12.5, frontRest: 31.924, frontOffset: { x: 49.97, y: 27.8, z: 12.09 },
    backRadius: 17, backRest: 27.924, backOffset: { x: -35.43, y: 20.28, z: 12.09 },
  },
  breakout: {
    hitboxSize: { x: 133.992, y: 83.021, z: 32.8 },
    hitboxOffset: { x: 12.5, y: 0, z: 11.75 },
    frontRadius: 13.5, frontRest: 29.7, frontOffset: { x: 51.5, y: 26.67, z: 11.75 },
    backRadius: 15, backRest: 29.666, backOffset: { x: -35.75, y: 35, z: 11.75 },
  },
  hybrid: {
    hitboxSize: { x: 129.519, y: 84.688, z: 36.659 },
    hitboxOffset: { x: 13.876, y: 0, z: 20.755 },
    frontRadius: 12.5, frontRest: 38.755, frontOffset: { x: 51.25, y: 25.9, z: 20.75 },
    backRadius: 15, backRest: 37.055, backOffset: { x: -34, y: 29.5, z: 20.75 },
  },
  merc: {
    hitboxSize: { x: 123.22, y: 79.21, z: 44.159 },
    hitboxOffset: { x: 11.376, y: 0, z: 21.505 },
    frontRadius: 15, frontRest: 39.505, frontOffset: { x: 51.25, y: 25.9, z: 21.5 },
    backRadius: 15, backRest: 39.105, backOffset: { x: -33.75, y: 29.5, z: 21.5 },
  },
};
