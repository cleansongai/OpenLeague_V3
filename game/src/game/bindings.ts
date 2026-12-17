/* OpenLeague — rebindable keyboard & mouse controls.
 * Defaults follow Rocket League's PC layout:
 *   WASD drive, RMB jump/dodge, LMB boost, Shift powerslide + air-roll
 *   modifier (Shift+A/D rolls), Q/E directional air roll, Space ball cam.
 * Bindings map an action id to ordered key codes ("KeyW", "ShiftLeft", ...)
 * or mouse buttons ("Mouse0" left, "Mouse1" middle, "Mouse2" right).
 * Multiple codes per action act as simultaneous bindings (primary first). */

export type ActionId =
  | "throttle"
  | "reverse"
  | "steerLeft"
  | "steerRight"
  | "jump"
  | "boost"
  | "powerslide"
  | "airRollLeft"
  | "airRollRight"
  | "ballCam"
  | "resetBall"
  | "hitboxes";

export type Bindings = Record<ActionId, string[]>;

export const ACTION_LABELS: [ActionId, string][] = [
  ["throttle", "Accelerate / pitch down"],
  ["reverse", "Brake & reverse / pitch up"],
  ["steerLeft", "Steer / yaw left"],
  ["steerRight", "Steer / yaw right"],
  ["jump", "Jump · dodge"],
  ["boost", "Boost"],
  ["powerslide", "Powerslide · air-roll modifier"],
  ["airRollLeft", "Air roll left"],
  ["airRollRight", "Air roll right"],
  ["ballCam", "Toggle ball cam"],
  ["resetBall", "Reset ball (Free Play)"],
  ["hitboxes", "Hitbox overlay"],
];

export const DEFAULT_BINDINGS: Bindings = {
  throttle: ["KeyW", "ArrowUp"],
  reverse: ["KeyS", "ArrowDown"],
  steerLeft: ["KeyA", "ArrowLeft"],
  steerRight: ["KeyD", "ArrowRight"],
  jump: ["Mouse2"],
  boost: ["Mouse0"],
  powerslide: ["ShiftLeft", "ShiftRight"],
  airRollLeft: ["KeyQ", "KeyZ"],
  airRollRight: ["KeyE", "KeyC"],
  ballCam: ["Space", "KeyF"],
  resetBall: ["KeyR"],
  hitboxes: ["KeyH"],
};

const STORAGE_KEY = "openleague.bindings.v1";

let active: Bindings | null = null;

export function loadBindings(): Bindings {
  if (active) return active;
  active = structuredClone(DEFAULT_BINDINGS);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Bindings>;
      for (const [id, codes] of Object.entries(saved)) {
        if (Array.isArray(codes) && id in DEFAULT_BINDINGS) {
          active[id as ActionId] = codes.filter((c) => typeof c === "string");
        }
      }
    }
  } catch {
    /* corrupted storage -> keep defaults */
  }
  return active;
}

export function saveBindings(b: Bindings) {
  active = b;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(b));
  } catch {
    /* private mode etc. */
  }
}

export function resetBindings(): Bindings {
  const b = structuredClone(DEFAULT_BINDINGS);
  saveBindings(b);
  return b;
}

/** True while any code bound to `action` is held. Mouse codes only count when
 * the game canvas owns the pointer (playing or menus — always fine: stray
 * clicks outside the canvas don't reach these handlers). */
export function isDown(
  b: Bindings,
  action: ActionId,
  keys: Set<string>,
  mouseButtons: Set<number>,
): boolean {
  for (const code of b[action]) {
    if (code.startsWith("Mouse")) {
      if (mouseButtons.has(Number(code.slice(5)))) return true;
    } else if (keys.has(code)) return true;
  }
  return false;
}

/** Pretty label for a key/mouse code: "KeyW"->"W", "Mouse2"->"RMB". */
export function prettyCode(code: string): string {
  if (code === "Mouse0") return "LMB";
  if (code === "Mouse1") return "MMB";
  if (code === "Mouse2") return "RMB";
  if (code === "Space") return "SPACE";
  if (code.startsWith("ShiftLeft")) return "L-SHIFT";
  if (code.startsWith("ShiftRight")) return "R-SHIFT";
  if (code.startsWith("ControlLeft")) return "L-CTRL";
  if (code.startsWith("ControlRight")) return "R-CTRL";
  if (code.startsWith("Arrow")) return { Up: "↑", Down: "↓", Left: "←", Right: "→" }[code.slice(5)] ?? code;
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return "NUM" + code.slice(6);
  return code.toUpperCase();
}
