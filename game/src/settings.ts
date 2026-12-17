import type { CarPresetId } from "./game/physics/constants";

export type Difficulty = "rookie" | "pro" | "allstar";
export type GameMode = "freeplay" | "1v1" | "2v2";
export type DeadzoneShape = "cross" | "circle";

export interface GameSettings {
  // Camera (exact Rocket League units & defaults)
  cameraFov: number;        // horizontal FOV in degrees (60..110, RL default 110)
  cameraDistance: number;   // Unreal Units (100..400, RL pro default 270)
  cameraHeight: number;     // Unreal Units (40..200, RL default 100)
  cameraAngle: number;      // degrees (-15..0, RL default -3)
  cameraStiffness: number;  // 0..1 (RL default 0.35)
  swivelSpeed: number;      // 1..10 (RL default 6.0)
  transitionSpeed: number;  // 1..2 (RL default 1.5)
  cameraShake: boolean;     // RL pros keep OFF
  // Controls
  deadzoneShape: DeadzoneShape;
  deadzone: number;             // 0..0.5 (RL default 0.08)
  dodgeDeadzone: number;        // 0.1..0.95 (RL default 0.50)
  steeringSensitivity: number;  // 1.0..10.0 (RL default 1.0)
  aerialSensitivity: number;    // 1.0..10.0 (RL default 1.0)
  invertY: boolean;
  kbmMouse: boolean;            // LMB = boost, RMB = jump (optional)
  // Car & Training
  carPreset: CarPresetId;
  showHitboxes: boolean;
  infiniteBoostFreePlay: boolean;
  unlimitedFlips: boolean;
  // Audio
  volume: number; // 0..1
  muted: boolean;
  // Match
  difficulty: Difficulty;
  matchLength: number; // minutes
}

export const DEFAULT_SETTINGS: GameSettings = {
  cameraFov: 110,
  cameraDistance: 270,
  cameraHeight: 100,
  cameraAngle: -3,
  cameraStiffness: 0.35,
  swivelSpeed: 6.0,
  transitionSpeed: 1.5,
  cameraShake: false,
  deadzoneShape: "cross",
  deadzone: 0.08,
  dodgeDeadzone: 0.5,
  steeringSensitivity: 1.0,
  aerialSensitivity: 1.0,
  invertY: false,
  kbmMouse: false,
  carPreset: "octane",
  showHitboxes: false,
  infiniteBoostFreePlay: true,
  unlimitedFlips: false,
  volume: 0.75,
  muted: false,
  difficulty: "pro",
  matchLength: 5,
};

const KEY = "openleague.settings.v4"; // v4: RocketSim WASM + exact RL camera units

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GameSettings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: GameSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode etc. */
  }
}
