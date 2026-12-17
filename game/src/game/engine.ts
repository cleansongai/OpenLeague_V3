/* OpenLeague engine — powered by RocketSim (v2.2.1 + PR #86 replay parity)
 * and Bullet Physics 3.24 compiled to WebAssembly at a fixed 120 Hz tick rate.
 *
 * All simulation runs natively in RocketSim Unreal Units (uu); Three.js renders
 * at 1 engine unit = 1 metre (UU = 0.01) using the exact same Bullet BVH mesh
 * and exact 6 official hitbox + 4-wheel raycast suspension geometries.
 */
import * as THREE from "three";
import { AudioSys } from "./audio";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { loadBindings, isDown } from "./bindings";
import { BALL, buildArena, buildCollisionShell, ballTexture, glowSprite } from "./world";
import {
  ARENA_UU, BALL_UU, CAR_UU, TICK, TICK_RATE, UU, presetIndex,
} from "./physics/constants";
import {
  loadRocketSim,
  rsDirToThree,
  rsRotToThreeQuat,
  rsToThree,
  rsVecToThree,
  NEUTRAL_CONTROLS,
  type ArenaSnapshot,
  type CarControls,
  type CarSnap,
  type PresetInfo,
  type RocketSimArena,
  type RocketSimRuntime,
  type Vec3,
} from "./physics/rocketsim";
import { botControls, makeBotMemory, BOT_PROFILES, NEXTO_LOOKUP_TABLE, type BotMemory } from "./bot";
import type { GameMode, GameSettings, Difficulty } from "../settings";

export type Phase = "attract" | "countdown" | "playing" | "goal" | "over";
export type FlipState = "ground" | "ready" | "reset" | "flipping" | "none";

export type EngineEvent =
  | { type: "countdown"; value: number }
  | { type: "go" }
  | { type: "goal"; team: "blue" | "orange"; scorer: string }
  | { type: "phase"; phase: Phase }
  | { type: "overtime" }
  | { type: "matchEnd"; won: boolean; draw: boolean; blue: number; orange: number; stats: MatchStats }
  | { type: "toast"; text: string }
  | { type: "ballcam"; on: boolean }
  | { type: "hitboxes"; on: boolean }
  | { type: "ready"; tris: number; initMs: number }
  | { type: "autoPause" };

export interface MatchStats {
  goals: number;
  touches: number;
  topSpeed: number; // km/h
  saves: number;
  demos: number;
}

export interface HudState {
  boost: number;
  speedKmh: number;
  speedUu: number;
  blue: number;
  orange: number;
  timeLeft: number;
  phase: Phase;
  ballCam: boolean;
  mode: GameMode;
  overtime: boolean;
  zeroSecond: boolean;
  supersonic: boolean;
  flipState: FlipState;
  wheelsOnGround: number;
  ballSpeedKmh: number;
  ballHeightUu: number;
  carHeightUu: number;
  tick: number;
  ready: boolean;
  hitboxes: boolean;
}

interface WheelVisual {
  steer: THREE.Group | null;
  hub: THREE.Group;
  spin: THREE.Group;
  radiusUU: number;
  conn: Vec3; // RS local (x fwd, y signed right, z up)
  restLenUU: number;
}

interface CarVisual {
  id: number;
  team: 0 | 1;
  slot: number;
  isPlayer: boolean;
  name: string;
  preset: number;
  root: THREE.Group;
  wheels: WheelVisual[];
  nozzles: THREE.Mesh[];
  underglow: THREE.Mesh;
  debugGroup: THREE.Group;
  hitboxWire: THREE.LineSegments;
  wheelRays: THREE.Line[];
  wheelDots: THREE.Mesh[];
  bot: BotMemory | null;
  touchCooldown: number;
  prevOnGround: boolean;
  prevJumping: boolean;
  prevFlipped: boolean;
  prevDoubleJumped: boolean;
  prevSupersonic: boolean;
  prevVelZ: number;
}

interface PadVisual {
  mesh: THREE.Mesh;
  ring: THREE.Mesh | null;
  mat: THREE.MeshStandardMaterial;
}

interface Particle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  grav: number;
  drag: number;
  r: number;
  g: number;
  b: number;
}

const TEAM_COLORS = [0x2f7cf6, 0xf26d21];
const TEAM_GLOW = ["#3b82f6", "#fb923c"];
const BOT_NAMES: Record<Difficulty, [string, string]> = {
  rookie: ["RUSTY_WRENCH", "GRAVEYARD_GHOST"],
  pro: ["GEARHEAD", "SIDEWINDER"],
  allstar: ["APEXVECTOR", "REDSHIFT_9"],
};

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function len3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

/**
 * Compute horizontal forward unit vector in RocketSim space (x, y),
 * falling back smoothly to up-vector when the nose points straight up/down.
 */
function flatForwardRS(c: CarSnap): { x: number; y: number } {
  let fx = c.rot.forward.x;
  let fy = c.rot.forward.y;
  if (fx * fx + fy * fy < 1e-4) {
    const sign = c.rot.forward.z > 0 ? -1 : 1;
    fx = c.rot.up.x * sign;
    fy = c.rot.up.y * sign;
  }
  const l = Math.hypot(fx, fy);
  return l > 1e-6 ? { x: fx / l, y: fy / l } : { x: 0, y: 1 };
}

export class GameEngine {
  readonly hud: HudState = {
    boost: 33, speedKmh: 0, speedUu: 0, blue: 0, orange: 0, timeLeft: 300,
    phase: "attract", ballCam: true, mode: "1v1", overtime: false, zeroSecond: false,
    supersonic: false, flipState: "ground", wheelsOnGround: 4, ballSpeedKmh: 0,
    ballHeightUu: 93, carHeightUu: 17, tick: 0, ready: false, hitboxes: false,
  };

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private audio: AudioSys;
  private settingsRef: { current: GameSettings };
  private onEvent: (e: EngineEvent) => void;
  private canvas: HTMLCanvasElement;

  private rt: RocketSimRuntime | null = null;
  private arena: RocketSimArena | null = null;
  private arenaShell: THREE.Group | null = null;
  private cars = new Map<number, CarVisual>();
  private externalControls = new Map<number, CarControls>();
  private manualStep = false;
  private pads: PadVisual[] = [];

  private ballMesh!: THREE.Mesh;
  private ballRingOuter!: THREE.Mesh;
  private ballRingInner!: THREE.Mesh;
  private ballDropLine!: THREE.Line;
  private ballVelArrow!: THREE.Line;

  private keys = new Set<string>();
  private mouseButtons = new Set<number>();
  private jumpLatched = false;
  private boostLatched = false;
  private prevPadButtons = new Set<number>();
  private padRearView = false;

  private clock = 300;
  private phase: Phase = "attract";
  private overtime = false;
  private zeroSecond = false;
  private countdownT = 0;
  private countdownLast = -1;
  private goalT = 0;
  private slowmo = 0;
  private timeScale = 1;
  private scoreBlue = 0;
  private scoreOrange = 0;
  private mode: GameMode = "1v1";
  private pendingStart: GameMode | null = null;
  private ballCam = true;
  private hitboxes = false;
  private time = 0;
  private shake = 0;

  // Camera state (in Three.js metres)
  private camPos = new THREE.Vector3(0, 12, 34);
  private camLook = new THREE.Vector3();
  private camBlend = 1; // 1 = ball cam, 0 = car cam
  private carCamYaw = 0; // RocketSim atan2(x, y) horizontal heading
  private ballCamYaw = 0;
  private camReady = false;
  private aspect = 16 / 9;

  private stats: MatchStats = { goals: 0, touches: 0, topSpeed: 0, saves: 0, demos: 0 };
  private lastTouchName = "OWN GOAL";
  private lastTouchTeam: 0 | 1 | -1 = -1;
  private lastTouchIsPlayer = false;
  private lastHitSoundT = -1;
  private boostFlameT = 0;
  private attractGoal = false;
  private lastWon = false;
  private confettiT = 0;
  private lastPresetApplied = 0;
  private lastDeadzoneApplied = 0.5;
  private lastInfBoostApplied = false;
  private lastUnlimFlipsApplied = false;
  private kickoffSeed = 0;

  private particles: Particle[] = [];
  private points!: THREE.Points;
  private shockwaves: { mesh: THREE.Mesh; t: number }[] = [];

  private raf = 0;
  private lastTs = 0;
  private accumulator = 0;
  private paused = false;
  private lockRetry: number | null = null;
  private disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    settingsRef: { current: GameSettings },
    audio: AudioSys,
    onEvent: (e: EngineEvent) => void,
  ) {
    this.canvas = canvas;
    this.settingsRef = settingsRef;
    this.audio = audio;
    this.onEvent = onEvent;
    this.hitboxes = settingsRef.current.showHitboxes;
    this.hud.hitboxes = this.hitboxes;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.camera = new THREE.PerspectiveCamera(78, 16 / 9, 0.1, 800);

    // Lights
    this.scene.add(new THREE.HemisphereLight("#9bd6ff", "#070b12", 0.95));
    const key = new THREE.DirectionalLight("#fff6e8", 2.2);
    key.position.set(42, 64, 24);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    sc.left = -65; sc.right = 65; sc.top = 55; sc.bottom = -55; sc.near = 10; sc.far = 170;
    sc.updateProjectionMatrix();
    key.shadow.bias = -0.0005;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight("#67e8f9", 0.75);
    rim.position.set(-40, 28, -36);
    this.scene.add(rim);
    this.scene.fog = new THREE.Fog("#070c14", 150, 420);

    buildArena(this.scene);
    this.createBall();
    this.createParticles();

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("resize", this.onResize);
    window.addEventListener("blur", this.onBlur);
    canvas.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    canvas.addEventListener("contextmenu", this.onContextMenu);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    document.addEventListener("pointerlockerror", this.onPointerLockError);
    this.onResize();

    this.bootPhysics();
    this.lastTs = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  private setupEnvironment() {
    // Procedural studio environment -> real reflections on paint, glass and the ball.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = envRT.texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();
  }

  private async bootPhysics() {
    this.setupEnvironment();
    const rt = await loadRocketSim();
    if (this.disposed) return;
    this.rt = rt;
    this.arena = rt.createArena(TICK_RATE);
    this.arenaShell = buildCollisionShell(this.scene, rt);
    this.createPadsFromSnapshot();
    this.hud.ready = true;
    this.installGlobalBridge();
    this.emit({ type: "ready", tris: rt.colTris, initMs: rt.initMs });

    if (this.pendingStart) {
      const m = this.pendingStart;
      this.pendingStart = null;
      this.startMatch(m);
    } else {
      this.setupAttract();
    }
  }

  /* ================= public API ================= */

  startMatch(mode: GameMode) {
    this.mode = mode;
    if (!this.arena) {
      this.pendingStart = mode;
      return;
    }
    this.scoreBlue = 0;
    this.scoreOrange = 0;
    this.overtime = false;
    this.zeroSecond = false;
    this.timeScale = 1;
    this.slowmo = 0;
    this.clock = this.settingsRef.current.matchLength * 60;
    this.stats = { goals: 0, touches: 0, topSpeed: 0, saves: 0, demos: 0 };
    this.attractGoal = false;
    this.applyMutators();
    this.spawnTeams(mode, false);
    this.resetKickoff(mode === "freeplay");
    if (mode === "freeplay") {
      this.phase = "playing";
      this.emit({ type: "phase", phase: "playing" });
      this.syncPointerLock();
    } else {
      this.startCountdown();
    }
  }

  toAttract() {
    this.phase = "attract";
    this.overtime = false;
    this.zeroSecond = false;
    this.timeScale = 1;
    this.slowmo = 0;
    this.attractGoal = false;
    if (this.arena) {
      this.arena.setInfiniteBoost(false);
      this.arena.setUnlimitedFlips(false);
      this.spawnTeams("2v2", true);
      this.resetKickoff(false);
    }
    this.emit({ type: "phase", phase: "attract" });
  }

  setPaused(p: boolean) {
    this.paused = p;
    if (p) this.audio.updateDrive(0, false, true);
    this.syncPointerLock();
  }

  /* ---------- pointer lock: cursor is captured while driving ---------- */
  /* Playing/countdown/goal capture the cursor so stray clicks can't leave the
   * window; Esc releases it (browser-handled) and we pause on that exit so the
   * menus are always reachable with the cursor visible. */

  private syncPointerLock() {
    const want = (this.phase === "playing" || this.phase === "countdown" || this.phase === "goal") && !this.paused;
    this.setCursorHidden(want);
    if (want) this.acquirePointerLock();
    else if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Hide the OS cursor while driving even when pointer lock is unavailable
   * (embedded/sandboxed frames refuse the lock) so the mouse never distracts. */
  private setCursorHidden(hide: boolean) {
    for (const el of [document.body, this.canvas] as HTMLElement[]) {
      if (hide) el.style.setProperty("cursor", "none", "important");
      else el.style.removeProperty("cursor");
    }
  }

  private acquirePointerLock() {
    if (document.pointerLockElement === this.canvas) return;
    const el = this.canvas as HTMLCanvasElement & {
      requestPointerLock?: (opts?: { unadjustedMovement?: boolean }) => Promise<void> | void;
    };
    try {
      const p = el.requestPointerLock?.({ unadjustedMovement: true });
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          // raw-input mode unsupported: retry plain, and re-arm after Esc cooldown
          try { el.requestPointerLock?.(); } catch { /* needs a click first */ }
          this.scheduleLockRetry();
        });
      }
    } catch {
      try { el.requestPointerLock?.(); } catch { /* ignore */ }
      this.scheduleLockRetry();
    }
  }

  /** Browsers refuse re-locking for ~1.25s after Esc releases it; retry once. */
  private scheduleLockRetry() {
    if (this.lockRetry !== null) return;
    this.lockRetry = window.setTimeout(() => {
      this.lockRetry = null;
      if ((this.phase === "playing" || this.phase === "countdown") && !this.paused) this.acquirePointerLock();
    }, 1400);
  }

  private onPointerLockChange = () => {
    // Esc while locked: the browser exits the lock (often without delivering
    // the Esc keydown) — treat that as pause.
    if (!document.pointerLockElement && (this.phase === "playing" || this.phase === "countdown") && !this.paused) {
      this.setPaused(true);
      this.emit({ type: "autoPause" });
    }
  };

  private onPointerLockError = () => {
    this.scheduleLockRetry();
  };

  toggleBallCam() {
    this.ballCam = !this.ballCam;
    this.hud.ballCam = this.ballCam;
    this.emit({ type: "ballcam", on: this.ballCam });
  }

  toggleHitboxes() {
    this.hitboxes = !this.hitboxes;
    this.hud.hitboxes = this.hitboxes;
    this.settingsRef.current = { ...this.settingsRef.current, showHitboxes: this.hitboxes };
    this.emit({ type: "hitboxes", on: this.hitboxes });
  }

  resetBall() {
    if (!this.arena) return;
    if (this.phase !== "playing" && this.phase !== "countdown") return;
    if (this.mode === "freeplay") {
      this.arena.setBallState({ x: 0, y: 0, z: BALL_UU.REST_Z });
      this.arena.resetPads();
      this.emit({ type: "toast", text: "BALL RESET TO CENTER" });
    }
  }

  /** Expose a clean RLBot/RLGym/Nexto-compatible deterministic control API. */
  private installGlobalBridge() {
    const win = window as unknown as Record<string, unknown>;
    win.OpenLeague = {
      engine: "RocketSim 2.2.1 + PR #86 (Bullet Physics 3.24 WASM)",
      tickRate: TICK_RATE,
      collisionTris: this.rt?.colTris ?? 0,
      collisionVerts: this.rt?.colVerts ?? 0,
      presets: this.rt?.presets ?? [],
      nextoActions: NEXTO_LOOKUP_TABLE,
      getSnapshot: (): ArenaSnapshot | null => (this.arena ? structuredClone(this.arena.snapshot) : null),
      setControls: (carId: number, controls: CarControls) => { this.externalControls.set(carId, { ...controls }); },
      setActionIndex: (carId: number, idx: number) => {
        const act = NEXTO_LOOKUP_TABLE[clamp(idx | 0, 0, NEXTO_LOOKUP_TABLE.length - 1)];
        this.externalControls.set(carId, { ...act });
      },
      clearControls: (carId?: number) => {
        if (carId === undefined) this.externalControls.clear();
        else this.externalControls.delete(carId);
      },
      setManualStep: (enabled: boolean) => { this.manualStep = enabled; },
      step: (ticks = 1) => {
        if (!this.arena) return [];
        const all = [];
        for (let i = 0; i < ticks; i++) all.push(...this.stepSingleTick());
        return all;
      },
      setBallState: (pos: Vec3, vel?: Vec3, angVel?: Vec3) => this.arena?.setBallState(pos, vel, angVel),
      setCarState: (carId: number, st: Parameters<RocketSimArena["setCarStateFull"]>[1]) =>
        this.arena?.setCarStateFull(carId, st),
      resetKickoff: (seed = -1) => this.arena?.resetKickoff(seed),
    };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.lockRetry !== null) { clearTimeout(this.lockRetry); this.lockRetry = null; }
    if (document.pointerLockElement) document.exitPointerLock();
    this.setCursorHidden(false);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("blur", this.onBlur);
    this.canvas.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("mouseup", this.onMouseUp);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    document.removeEventListener("pointerlockerror", this.onPointerLockError);
    if (this.arena) {
      this.arena.dispose();
      this.arena = null;
    }
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    this.renderer.dispose();
  }

  /* ================= scene & entity setup ================= */

  private emit(e: EngineEvent) { this.onEvent(e); }

  private applyMutators() {
    if (!this.arena) return;
    const s = this.settingsRef.current;
    const inf = this.mode === "freeplay" && s.infiniteBoostFreePlay;
    const ulf = this.mode === "freeplay" && s.unlimitedFlips;
    this.arena.setInfiniteBoost(inf);
    this.arena.setUnlimitedFlips(ulf);
    this.lastInfBoostApplied = inf;
    this.lastUnlimFlipsApplied = ulf;
  }

  private startCountdown() {
    this.phase = "countdown";
    this.countdownT = 2.999;
    this.countdownLast = -1;
    this.emit({ type: "phase", phase: "countdown" });
    this.syncPointerLock();
  }

  private createBall() {
    const geo = new THREE.SphereGeometry(BALL.R, 28, 20);
    const mat = new THREE.MeshPhysicalMaterial({
      map: ballTexture(), roughness: 0.3, metalness: 0.12, clearcoat: 1.0, clearcoatRoughness: 0.25,
      emissive: "#ffffff", emissiveIntensity: 0.08,
    });
    this.ballMesh = new THREE.Mesh(geo, mat);
    this.ballMesh.castShadow = true;
    this.ballMesh.position.set(0, BALL_UU.REST_Z * UU, 0);
    this.scene.add(this.ballMesh);

    // Classic Rocket League floor target indicator directly underneath the ball
    const outerGeo = new THREE.RingGeometry(BALL.R * 0.88, BALL.R * 1.0, 40);
    this.ballRingOuter = new THREE.Mesh(
      outerGeo,
      new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.ballRingOuter.rotation.x = -Math.PI / 2;
    this.ballRingOuter.position.y = 0.025;
    this.scene.add(this.ballRingOuter);

    const innerGeo = new THREE.CircleGeometry(BALL.R * 0.82, 32);
    this.ballRingInner = new THREE.Mesh(
      innerGeo,
      new THREE.MeshBasicMaterial({ color: "#e2e8f0", transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.ballRingInner.rotation.x = -Math.PI / 2;
    this.ballRingInner.position.y = 0.02;
    this.scene.add(this.ballRingInner);

    // Debug-only drop line & velocity vector
    const dropGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.ballDropLine = new THREE.Line(dropGeo, new THREE.LineBasicMaterial({ color: "#fde047", transparent: true, opacity: 0.65 }));
    this.ballDropLine.visible = false;
    this.scene.add(this.ballDropLine);

    const velGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.ballVelArrow = new THREE.Line(velGeo, new THREE.LineBasicMaterial({ color: "#22d3ee" }));
    this.ballVelArrow.visible = false;
    this.scene.add(this.ballVelArrow);
  }

  private createPadsFromSnapshot() {
    if (!this.arena) return;
    for (const p of this.arena.snapshot.pads) {
      const mat = new THREE.MeshStandardMaterial({
        color: "#3a2c07", emissive: "#ffb020", emissiveIntensity: p.isBig ? 2.0 : 1.35,
        roughness: 0.35, metalness: 0.3, transparent: true, opacity: 1,
      });
      const r = (p.isBig ? 160 : 112) * UU;
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.72, r * 0.88, p.isBig ? 0.24 : 0.12, 16), mat);
      rsVecToThree(p.pos, mesh.position);
      mesh.position.y = p.isBig ? 0.12 : 0.06;
      this.scene.add(mesh);

      let ring: THREE.Mesh | null = null;
      if (p.isBig) {
        // Floating flat sphere orb for instant full-boost readability
        ring = new THREE.Mesh(
          new THREE.SphereGeometry(0.46, 14, 12),
          new THREE.MeshStandardMaterial({
            color: "#fef08a", emissive: "#f59e0b", emissiveIntensity: 1.8, transparent: true, opacity: 0.92,
          }),
        );
        ring.position.set(mesh.position.x, 0.72, mesh.position.z);
        this.scene.add(ring);
      }
      this.pads.push({ mesh, ring, mat });
    }
  }

  private createParticles() {
    const max = 480;
    const positions = new Float32Array(max * 3).fill(-999);
    const colors = new Float32Array(max * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.36, map: glowSprite("#ffffff", "rgba(255,200,120,0.55)"),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.particles = Array.from({ length: max }, () => ({
      pos: new THREE.Vector3(0, -999, 0), vel: new THREE.Vector3(),
      life: 0, maxLife: 1, grav: 6.5, drag: 1.5, r: 1, g: 1, b: 1,
    }));
  }

  private allocParticle(): Particle | null {
    for (const p of this.particles) if (p.life <= 0) return p;
    return null;
  }

  private spawnBurst(pos: THREE.Vector3, count: number, color: THREE.Color, spread: number, up: number, grav = 6.5) {
    let n = 0;
    for (const p of this.particles) {
      if (p.life > 0) continue;
      p.pos.copy(pos).add(_v1.set((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.35));
      p.vel.set((Math.random() - 0.5) * spread, Math.random() * up, (Math.random() - 0.5) * spread);
      p.maxLife = 0.55 + Math.random() * 0.7;
      p.life = p.maxLife;
      p.grav = grav; p.drag = 1.4;
      const sh = 0.6 + Math.random() * 0.65;
      p.r = color.r * sh + (Math.random() < 0.2 ? 0.8 : 0);
      p.g = color.g * sh + (Math.random() < 0.2 ? 0.65 : 0);
      p.b = color.b * sh + (Math.random() < 0.2 ? 0.35 : 0);
      if (++n >= count) break;
    }
  }

  private spawnShockwave(pos: THREE.Vector3, color: string) {
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.09, 10, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    mesh.rotation.x = Math.PI / 2;
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.shockwaves.push({ mesh, t: 0 });
  }

  /**
   * Minimalist primitive car aligned 1:1 with the official RocketSim hitbox
   * and 4 real suspension wheels. Car-local Three.js axes: +Z nose, +Y roof,
   * -X driver's right, +X driver's left. Origin = RocketSim car origin (axle/COM).
   */
  private buildCarVisual(team: 0 | 1, preset: PresetInfo) {
    const color = TEAM_COLORS[team];
    const root = new THREE.Group();

    const len = preset.hitboxSize.x * UU;
    const wid = preset.hitboxSize.y * UU;
    const hgt = preset.hitboxSize.z * UU;
    const ox = -preset.hitboxOffset.y * UU;
    const oy = preset.hitboxOffset.z * UU;
    const oz = preset.hitboxOffset.x * UU;

    // ---- materials: glossy team paint, carbon aero, smoked canopy ----
    const teamColor = new THREE.Color(color);
    const teamGlow = new THREE.Color(TEAM_GLOW[team]);
    const paint = new THREE.MeshPhysicalMaterial({ color: teamColor, roughness: 0.34, metalness: 0.12, clearcoat: 1.0, clearcoatRoughness: 0.18, emissive: teamColor.clone().multiplyScalar(0.22) });
    const paintDark = new THREE.MeshStandardMaterial({ color: teamColor.clone().multiplyScalar(0.25), roughness: 0.5, metalness: 0.45 });
    const carbon = new THREE.MeshStandardMaterial({ color: "#0b0f16", roughness: 0.55, metalness: 0.35 });
    const glass = new THREE.MeshPhysicalMaterial({ color: "#101c30", roughness: 0.12, metalness: 0.05, clearcoat: 1.0 });
    const headMat = new THREE.MeshStandardMaterial({ color: "#f8fafc", emissive: "#e0f2fe", emissiveIntensity: 2.0 });
    const tailMat = new THREE.MeshStandardMaterial({ color: "#450a0a", emissive: "#ef4444", emissiveIntensity: 2.0 });
    const neonMat = new THREE.MeshBasicMaterial({ color: teamGlow });

    const addBox = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      root.add(m);
      return m;
    };

    // ---- main body: sports-car side silhouette extruded across the width ----
    // Profile points are (z, y) in hitbox fractions, so the envelope matches the
    // exact hitbox (nose/tail/sides) while the shape stays sleek. +z = nose.
    const bodyDepth = wid * 0.84;
    const bevel = wid * 0.05;
    const bodyShape = new THREE.Shape();
    const P: [number, number][] = [
      [0.500, -0.30],  // nose tip
      [0.480, -0.04],  // nose top
      [0.330, 0.02],   // hood
      [0.140, 0.06],   // windshield base (beltline)
      [0.020, 0.10],   // beltline front
      [-0.220, 0.10],  // beltline rear
      [-0.360, 0.06],  // rear deck
      [-0.460, 0.02],  // trunk lip
      [-0.500, -0.05], // tail top
      [-0.500, -0.36], // tail bottom
      [-0.400, -0.42], // diffuser kick
      [0.400, -0.42],  // underbody front
    ];
    P.forEach(([pz, py], i) => {
      const sx = oz + pz * len;
      const sy = oy + py * hgt;
      if (i === 0) bodyShape.moveTo(sx, sy); else bodyShape.lineTo(sx, sy);
    });
    bodyShape.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: bodyDepth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.7, bevelSegments: 3, steps: 1, curveSegments: 6,
    });
    bodyGeo.rotateY(-Math.PI / 2); // profile x -> world z, extrusion -> world x
    bodyGeo.translate(ox + bodyDepth / 2, 0, 0); // center the extrusion on the hitbox
    const body = new THREE.Mesh(bodyGeo, paint);
    body.castShadow = true;
    root.add(body);

    // ---- canopy: smoked glass greenhouse ----
    const canopyDepth = wid * 0.6;
    const canopyShape = new THREE.Shape();
    const CP: [number, number][] = [
      [0.160, 0.04],
      [0.020, 0.34],   // windshield top
      [-0.200, 0.34],  // roof
      [-0.330, 0.05],  // rear glass base
      [-0.330, -0.02],
      [0.160, -0.02],
    ];
    CP.forEach(([pz, py], i) => {
      const sx = oz + pz * len;
      const sy = oy + py * hgt;
      if (i === 0) canopyShape.moveTo(sx, sy); else canopyShape.lineTo(sx, sy);
    });
    canopyShape.closePath();
    const canopyGeo = new THREE.ExtrudeGeometry(canopyShape, {
      depth: canopyDepth, bevelEnabled: true, bevelThickness: bevel * 0.6, bevelSize: bevel * 0.4, bevelSegments: 2, steps: 1,
    });
    canopyGeo.rotateY(-Math.PI / 2);
    canopyGeo.translate(ox + canopyDepth / 2, 0, 0);
    const canopy = new THREE.Mesh(canopyGeo, glass);
    canopy.castShadow = true;
    root.add(canopy);
    // side mirrors on stalks
    addBox(wid * 0.07, hgt * 0.022, len * 0.025, carbon, ox - wid * 0.34, oy + hgt * 0.12, oz + len * 0.07);
    addBox(wid * 0.07, hgt * 0.022, len * 0.025, carbon, ox + wid * 0.34, oy + hgt * 0.12, oz + len * 0.07);

    // ---- aero: front splitter, rear diffuser, side skirts, wing ----
    addBox(wid * 0.92, hgt * 0.05, len * 0.14, carbon, ox, oy - hgt * 0.44, oz + len * 0.43);
    addBox(wid * 0.88, hgt * 0.06, len * 0.10, carbon, ox, oy - hgt * 0.40, oz - len * 0.45);
    addBox(wid * 0.05, hgt * 0.10, len * 0.5, carbon, ox - wid * 0.43, oy - hgt * 0.34, oz);
    addBox(wid * 0.05, hgt * 0.10, len * 0.5, carbon, ox + wid * 0.43, oy - hgt * 0.34, oz);
    addBox(wid * 0.9, hgt * 0.055, len * 0.10, paint, ox, oy + hgt * 0.30, oz - len * 0.44);
    addBox(wid * 0.05, hgt * 0.16, len * 0.03, carbon, ox - wid * 0.28, oy + hgt * 0.22, oz - len * 0.44);
    addBox(wid * 0.05, hgt * 0.16, len * 0.03, carbon, ox + wid * 0.28, oy + hgt * 0.22, oz - len * 0.44);
    addBox(wid * 0.02, hgt * 0.11, len * 0.11, carbon, ox - wid * 0.45, oy + hgt * 0.29, oz - len * 0.44);
    addBox(wid * 0.02, hgt * 0.11, len * 0.11, carbon, ox + wid * 0.45, oy + hgt * 0.29, oz - len * 0.44);
    // hood vents
    addBox(wid * 0.16, hgt * 0.012, len * 0.08, carbon, ox - wid * 0.12, oy + hgt * 0.045, oz + len * 0.26);
    addBox(wid * 0.16, hgt * 0.012, len * 0.08, carbon, ox + wid * 0.12, oy + hgt * 0.045, oz + len * 0.26);

    // ---- lights ----
    addBox(wid * 0.24, hgt * 0.05, 0.025, headMat, ox - wid * 0.24, oy - hgt * 0.02, oz + len * 0.49);
    addBox(wid * 0.24, hgt * 0.05, 0.025, headMat, ox + wid * 0.24, oy - hgt * 0.02, oz + len * 0.49);
    // front canards
    addBox(wid * 0.03, hgt * 0.015, len * 0.06, carbon, ox - wid * 0.41, oy - hgt * 0.20, oz + len * 0.38);
    addBox(wid * 0.03, hgt * 0.015, len * 0.06, carbon, ox + wid * 0.41, oy - hgt * 0.20, oz + len * 0.38);
    addBox(wid * 0.85, hgt * 0.06, 0.03, tailMat, ox, oy - hgt * 0.06, oz - len * 0.495);

    // ---- roof racing stripe (team glow, reads instantly from the chase cam) ----
    addBox(wid * 0.3, hgt * 0.02, len * 0.32, neonMat, ox, oy + hgt * 0.35, oz - len * 0.06);

    // ---- neon side trim (team color) ----
    addBox(wid * 0.015, hgt * 0.018, len * 0.52, neonMat, ox - wid * 0.445, oy - hgt * 0.08, oz + len * 0.02);
    addBox(wid * 0.015, hgt * 0.018, len * 0.52, neonMat, ox + wid * 0.445, oy - hgt * 0.08, oz + len * 0.02);

    // ---- boost nozzles (two exhausts, emissive cores animate while boosting) ----
    const nozzles: THREE.Mesh[] = [];
    for (const sx of [-0.22, 0.22]) {
      const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.098, 0.1, 12, 1, true), carbon);
      housing.rotation.x = Math.PI / 2;
      housing.position.set(ox + wid * sx, oy - hgt * 0.20, oz - len * 0.51);
      root.add(housing);
      const core = new THREE.Mesh(
        new THREE.CircleGeometry(0.06, 12),
        new THREE.MeshStandardMaterial({ color: "#1a0d02", emissive: "#f97316", emissiveIntensity: 0.3 }),
      );
      core.position.set(ox + wid * sx, oy - hgt * 0.20, oz - len * 0.515);
      core.rotation.y = Math.PI;
      root.add(core);
      nozzles.push(core);
    }

    // Subtle underglow disc
    const underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(wid * 1.4, len * 1.25),
      new THREE.MeshBasicMaterial({
        map: glowSprite(TEAM_GLOW[team], "rgba(0,0,0,0)"),
        transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.set(ox, -0.14, oz);
    root.add(underglow);

    // 4 real suspension wheels (FR=0, FL=1, RR=2, RL=3 — RocketSim order)
    const tireMat = new THREE.MeshStandardMaterial({ color: "#0c0e12", roughness: 0.95, metalness: 0.05 });
    const rimMat = new THREE.MeshStandardMaterial({ color: "#d8e0ea", roughness: 0.3, metalness: 0.5 });
    const capMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.3, metalness: 0.6, emissive: teamColor.clone().multiplyScalar(0.25) });
    const discMat = new THREE.MeshStandardMaterial({ color: "#9aa3b2", roughness: 0.35, metalness: 0.75 });
    const wellMat = new THREE.MeshStandardMaterial({ color: "#05070b", roughness: 1.0 });
    const wheels: WheelVisual[] = [];
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const left = i % 2 === 1;
      const off = front ? preset.frontOffset : preset.backOffset;
      const conn: Vec3 = { x: off.x, y: left ? -off.y : off.y, z: off.z };
      const radiusUU = front ? preset.frontRadius : preset.backRadius;
      const restLenUU = (front ? preset.frontRest : preset.backRest) - 12.0; // MAX_SUSPENSION_TRAVEL
      const rM = radiusUU * UU;

      const hub = new THREE.Group();
      const steer = front ? new THREE.Group() : null;
      const spin = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(rM, rM, rM * 0.9, 24), tireMat);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.56, rM * 0.56, rM * 0.94, 12), rimMat);
      rim.rotation.z = Math.PI / 2;
      spin.add(tire, rim);
      for (let sp = 0; sp < 5; sp++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(rM * 0.08, rM * 1.0, rM * 0.1), rimMat);
        spoke.rotation.x = (sp * Math.PI * 2) / 5;
        spin.add(spoke);
      }
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.2, rM * 0.2, rM * 0.96, 10), capMat);
      cap.rotation.z = Math.PI / 2;
      spin.add(cap);
      if (steer) { steer.add(spin); hub.add(steer); }
      else hub.add(spin);
      hub.position.set(-conn.y * UU, (conn.z - restLenUU) * UU, conn.x * UU);
      root.add(hub);

      // fender arch hugging the wheel
      const fender = new THREE.Mesh(new THREE.TorusGeometry(rM * 1.18, wid * 0.045, 6, 12, Math.PI), paintDark);
      fender.rotation.y = Math.PI / 2;
      fender.position.copy(hub.position);
      root.add(fender);

      // dark wheel well so you never see through the body
      const well = new THREE.Mesh(new THREE.BoxGeometry(rM * 1.1, rM * 1.9, rM * 2.0), wellMat);
      well.position.set(hub.position.x - Math.sign(hub.position.x || 1) * rM * 0.45, hub.position.y + rM * 0.15, hub.position.z);
      root.add(well);

      // brake disc (spins with the wheel) + team caliper (stays with the hub)
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.44, rM * 0.44, rM * 0.05, 16), discMat);
      disc.rotation.z = Math.PI / 2;
      spin.add(disc);
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(rM * 0.09, rM * 0.3, rM * 0.16), capMat);
      caliper.position.set(0, rM * 0.28, -rM * 0.26);
      hub.add(caliper);

      wheels.push({ steer, hub, spin, radiusUU, conn, restLenUU });
    }

    // Exact hitbox & 4-wheel raycast debug overlay (toggle with H)
    const debugGroup = new THREE.Group();
    const hbEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(wid, hgt, len));
    const hitboxWire = new THREE.LineSegments(hbEdges, new THREE.LineBasicMaterial({ color: "#22d3ee" }));
    hitboxWire.position.set(ox, oy, oz);
    debugGroup.add(hitboxWire);

    const wheelRays: THREE.Line[] = [];
    const wheelDots: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const rGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(rGeo, new THREE.LineBasicMaterial({ color: "#22c55e" }));
      debugGroup.add(line);
      wheelRays.push(line);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), new THREE.MeshBasicMaterial({ color: "#4ade80" }));
      dot.visible = false;
      debugGroup.add(dot);
      wheelDots.push(dot);
    }
    debugGroup.visible = this.hitboxes;
    root.add(debugGroup);

    this.scene.add(root);
    return { root, wheels, nozzles, underglow, debugGroup, hitboxWire, wheelRays, wheelDots };
  }

  private clearCarVisuals() {
    for (const c of this.cars.values()) this.scene.remove(c.root);
    this.cars.clear();
  }

  private setupAttract() {
    this.phase = "attract";
    this.spawnTeams("2v2", true);
    this.resetKickoff(false);
  }

  private spawnTeams(mode: GameMode, attract: boolean) {
    if (!this.arena || !this.rt) return;
    this.arena.clearCars();
    this.clearCarVisuals();
    const s = this.settingsRef.current;
    const diff = s.difficulty;
    const playerPreset = presetIndex(s.carPreset);
    this.lastPresetApplied = playerPreset;
    this.lastDeadzoneApplied = s.dodgeDeadzone;

    type Def = { team: 0 | 1; name: string; isPlayer: boolean; slot: number; preset: number };
    const defs: Def[] = [];
    if (attract) {
      defs.push({ team: 0, name: BOT_NAMES[diff][0], isPlayer: false, slot: 0, preset: 0 });
      defs.push({ team: 0, name: "SIDEWINDER", isPlayer: false, slot: 1, preset: 1 });
      defs.push({ team: 1, name: BOT_NAMES[diff][1], isPlayer: false, slot: 0, preset: 0 });
      defs.push({ team: 1, name: "HOTROD", isPlayer: false, slot: 1, preset: 2 });
    } else if (mode === "freeplay") {
      defs.push({ team: 0, name: "YOU", isPlayer: true, slot: 0, preset: playerPreset });
    } else if (mode === "1v1") {
      defs.push({ team: 0, name: "YOU", isPlayer: true, slot: 0, preset: playerPreset });
      defs.push({ team: 1, name: BOT_NAMES[diff][0], isPlayer: false, slot: 0, preset: 0 });
    } else {
      defs.push({ team: 0, name: "YOU", isPlayer: true, slot: 0, preset: playerPreset });
      defs.push({ team: 0, name: "SIDEWINDER", isPlayer: false, slot: 1, preset: 1 });
      defs.push({ team: 1, name: BOT_NAMES[diff][0], isPlayer: false, slot: 0, preset: 0 });
      defs.push({ team: 1, name: "HOTROD", isPlayer: false, slot: 1, preset: 0 });
    }

    for (const d of defs) {
      const id = this.arena.addCar(d.team, d.preset, s.dodgeDeadzone);
      const built = this.buildCarVisual(d.team, this.rt.presets[d.preset]);
      this.cars.set(id, {
        id, team: d.team, slot: d.slot, isPlayer: d.isPlayer, name: d.name, preset: d.preset,
        ...built,
        bot: d.isPlayer ? null : makeBotMemory(),
        touchCooldown: 0,
        prevOnGround: true, prevJumping: false, prevFlipped: false, prevDoubleJumped: false,
        prevSupersonic: false, prevVelZ: 0,
      });
    }
  }

  private resetKickoff(freeplayCenter: boolean) {
    if (!this.arena) return;
    this.arena.resetKickoff(this.kickoffSeed++);
    if (freeplayCenter) {
      // Place player straight down the middle facing Orange (+Y) like RL Free Play
      const player = this.findPlayer();
      if (player) {
        this.arena.setCarPose(
          player.id,
          { x: 0, y: -1536, z: CAR_UU.REST_Z },
          Math.PI / 2, 0, 0,
          { x: 0, y: 0, z: 0 },
          100, true,
        );
      }
      this.arena.setBallState({ x: 0, y: 0, z: BALL_UU.REST_Z });
    }
    this.lastTouchName = "OWN GOAL";
    this.lastTouchTeam = -1;
    this.lastTouchIsPlayer = false;
    this.zeroSecond = false;
    this.camReady = false;
    for (const c of this.cars.values()) {
      c.prevOnGround = true;
      c.prevJumping = false;
      c.prevFlipped = false;
      c.prevDoubleJumped = false;
      c.prevSupersonic = false;
      c.prevVelZ = 0;
      if (c.bot) c.bot = makeBotMemory();
    }
    this.syncMeshes(0);
  }

  private findPlayer(): CarVisual | undefined {
    for (const c of this.cars.values()) if (c.isPlayer) return c;
    return undefined;
  }

  private findPlayerSnap(): CarSnap | undefined {
    const pv = this.findPlayer();
    if (!pv || !this.arena) return undefined;
    return this.arena.snapshot.cars.find((c) => c.id === pv.id);
  }

  /** Rocket League / BakkesMod-style Free Play ball controls (keys 1–7). */
  private freePlaySetup(n: number) {
    if (!this.arena || this.mode !== "freeplay" || this.phase !== "playing") return;
    const snap = this.findPlayerSnap();
    if (!snap) return;
    const f = flatForwardRS(snap);
    const r = { x: -f.y, y: f.x }; // RS screen right = (-fy, fx)
    const labels = ["", "DRIBBLE (ON ROOF)", "POP UP", "PASS TO CAR", "DEFEND SHOT", "WALL-TO-AIR", "CEILING DROP", "RESET KICKOFF"];
    if (n === 1) {
      this.arena.setBallState(
        { x: snap.pos.x + f.x * 16, y: snap.pos.y + f.y * 16, z: snap.pos.z + 150 },
        { x: snap.vel.x, y: snap.vel.y, z: snap.vel.z + 40 },
      );
    } else if (n === 2) {
      this.arena.setBallState(
        { x: snap.pos.x + f.x * 260, y: snap.pos.y + f.y * 260, z: BALL_UU.REST_Z + 10 },
        { x: snap.vel.x * 0.4 + f.x * 180, y: snap.vel.y * 0.4 + f.y * 180, z: 720 },
      );
    } else if (n === 3) {
      // Pass from 1100 uu to the side toward the car's line
      const px = clamp(snap.pos.x + r.x * 1100 + f.x * 900, -ARENA_UU.HALF_X + 350, ARENA_UU.HALF_X - 350);
      const py = clamp(snap.pos.y + r.y * 1100 + f.y * 900, -ARENA_UU.HALF_Y + 350, ARENA_UU.HALF_Y - 350);
      const tx = snap.pos.x + f.x * 750;
      const ty = snap.pos.y + f.y * 750;
      const dx = tx - px, dy = ty - py, dl = Math.hypot(dx, dy) || 1;
      this.arena.setBallState({ x: px, y: py, z: 220 }, { x: (dx / dl) * 1450, y: (dy / dl) * 1450, z: 420 });
    } else if (n === 4) {
      // Shot toward Blue goal (-Y = -5120)
      const bx = (Math.random() - 0.5) * 1400;
      const by = 400;
      const gx = (Math.random() - 0.5) * 1100;
      const gy = -ARENA_UU.HALF_Y - 200;
      const tFlight = 2.0;
      this.arena.setBallState(
        { x: bx, y: by, z: 240 },
        { x: (gx - bx) / tFlight, y: (gy - by) / tFlight, z: 540 },
      );
    } else if (n === 5) {
      // Wall-to-air dribble setup on nearest side wall
      const side = snap.pos.x >= 0 ? 1 : -1;
      const by = clamp(snap.pos.y + 600, -3000, 2600);
      this.arena.setBallState(
        { x: side * (ARENA_UU.HALF_X - 380), y: by, z: 260 },
        { x: side * 850, y: 650, z: 220 },
      );
    } else if (n === 6) {
      this.arena.setBallState({ x: snap.pos.x * 0.4, y: clamp(snap.pos.y + 400, -3000, 3000), z: 1680 });
    } else if (n === 7) {
      this.resetKickoff(true);
    } else return;
    this.emit({ type: "toast", text: `SETUP: ${labels[n]}` });
  }

  /* ================= input ================= */

  private onKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "ControlLeft", "ControlRight"].includes(code)) {
      e.preventDefault();
    }
    if (e.repeat) return;
    this.keys.add(code);
    const B = loadBindings();
    const inGame = this.phase === "playing" || this.phase === "countdown";
    if (inGame && B.jump.includes(code)) this.jumpLatched = true;
    if (inGame && B.boost.includes(code)) this.boostLatched = true;
    if (B.ballCam.includes(code)) this.toggleBallCam();
    if (B.hitboxes.includes(code)) this.toggleHitboxes();
    if (B.resetBall.includes(code)) this.resetBall();
    if (code.startsWith("Digit") && this.mode === "freeplay") {
      this.freePlaySetup(Number(code.slice(5)));
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent) => {
    if (this.phase !== "playing" && this.phase !== "countdown") return;
    if (!this.paused) this.acquirePointerLock(); // clicking the field re-captures the cursor
    this.mouseButtons.add(e.button);
    const B = loadBindings();
    const code = "Mouse" + e.button;
    if (B.jump.includes(code)) this.jumpLatched = true;
    if (B.boost.includes(code)) this.boostLatched = true;
    if (B.ballCam.includes(code)) this.toggleBallCam();
    if (B.hitboxes.includes(code)) this.toggleHitboxes();
    if (B.resetBall.includes(code)) this.resetBall();
  };

  private onMouseUp = (e: MouseEvent) => {
    this.mouseButtons.delete(e.button);
  };

  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private onResize = () => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.aspect = Math.max(0.5, w / Math.max(1, h));
    this.applyFov();
  };

  private onBlur = () => {
    this.keys.clear();
    this.mouseButtons.clear();
    if (this.phase === "playing" || this.phase === "countdown") this.emit({ type: "autoPause" });
  };

  private applyFov() {
    // Rocket League FOV setting is HORIZONTAL FOV (at 16:9 / current aspect)
    const hRad = (clamp(this.settingsRef.current.cameraFov, 60, 120) * Math.PI) / 180;
    const vRad = 2 * Math.atan(Math.tan(hRad / 2) / this.aspect);
    this.camera.fov = clamp((vRad * 180) / Math.PI, 40, 115);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  private pollGamepadEdges() {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.connected);
    if (!pad) {
      this.padRearView = false;
      this.prevPadButtons.clear();
      return;
    }
    const pressed = (i: number) => !!pad.buttons[i]?.pressed;
    const edge = (i: number) => pressed(i) && !this.prevPadButtons.has(i);
    if (edge(0)) this.jumpLatched = true;
    if (edge(1)) this.boostLatched = true;
    if (edge(3)) this.toggleBallCam();
    if (edge(8)) this.resetBall();
    if (this.mode === "freeplay") {
      if (edge(12)) this.freePlaySetup(1); // D-pad up: dribble
      if (edge(15)) this.freePlaySetup(2); // D-pad right: pop
      if (edge(13)) this.freePlaySetup(3); // D-pad down: pass
      if (edge(14)) this.freePlaySetup(5); // D-pad left: wall-to-air
    }
    this.padRearView = pressed(11); // RS click
    this.prevPadButtons = new Set(pad.buttons.map((b, i) => (b.pressed ? i : -1)).filter((i) => i >= 0));
  }

  private readPlayerControls(): CarControls {
    const k = this.keys;
    const s = this.settingsRef.current;
    const B = loadBindings();
    let throttle = (isDown(B, "throttle", k, this.mouseButtons) ? 1 : 0) - (isDown(B, "reverse", k, this.mouseButtons) ? 1 : 0);
    let steer = (isDown(B, "steerRight", k, this.mouseButtons) ? 1 : 0) - (isDown(B, "steerLeft", k, this.mouseButtons) ? 1 : 0);
    // RocketSim: pitch = -1 is nose down (W / forward flip), pitch = +1 is nose up (S / back flip)
    let pitch = s.invertY ? throttle : -throttle;
    let yaw = steer;
    let roll = (isDown(B, "airRollRight", k, this.mouseButtons) ? 1 : 0) - (isDown(B, "airRollLeft", k, this.mouseButtons) ? 1 : 0);
    let handbrake = isDown(B, "powerslide", k, this.mouseButtons);
    // Free air roll modifier on the powerslide key (converts yaw into roll,
    // leaves ground steer intact) — Shift+A/D = air roll, exactly like RL
    if (handbrake && roll === 0 && yaw !== 0) {
      roll = yaw;
      yaw = 0;
    }
    let jump = isDown(B, "jump", k, this.mouseButtons) || this.jumpLatched;
    let boost = isDown(B, "boost", k, this.mouseButtons) || this.boostLatched;

    const pad = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.connected);
    if (pad) {
      const rx = pad.axes[0] ?? 0;
      const ry = pad.axes[1] ?? 0; // -1 = stick up, +1 = stick down
      const dz = clamp(s.deadzone, 0, 0.5);
      let sx = 0, sy = 0;
      if (s.deadzoneShape === "circle") {
        const mag = Math.hypot(rx, ry);
        if (mag > dz) {
          const sc = Math.min(1, (mag - dz) / (1 - dz)) / mag;
          sx = rx * sc;
          sy = ry * sc;
        }
      } else {
        const cross = (v: number) => (Math.abs(v) <= dz ? 0 : Math.sign(v) * Math.min(1, (Math.abs(v) - dz) / (1 - dz)));
        sx = cross(rx);
        sy = cross(ry);
      }

      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      const pressed = (i: number) => !!pad.buttons[i]?.pressed;

      if (rt > 0.01 || lt > 0.01) throttle = clamp(rt - lt, -1, 1);
      if (sx !== 0 || sy !== 0) {
        steer = clamp(sx * s.steeringSensitivity, -1, 1);
        yaw = clamp(sx * s.aerialSensitivity, -1, 1);
        // stick up (sy < 0) -> pitch < 0 (nose down / forward flip)
        pitch = clamp((s.invertY ? -sy : sy) * s.aerialSensitivity, -1, 1);
      }
      if (pressed(2)) { // X: powerslide + free air roll
        handbrake = true;
        if (sx !== 0) {
          roll = clamp(sx * s.aerialSensitivity, -1, 1);
          yaw = 0;
        }
      }
      if (pressed(4)) roll = -1; // LB: air roll left
      if (pressed(5)) roll = 1;  // RB: air roll right
      if (pressed(0)) jump = true;
      if (pressed(1)) boost = true;
    }

    // Clear latches after feeding one guaranteed tick
    this.jumpLatched = false;
    this.boostLatched = false;

    return { throttle, steer, pitch, yaw, roll, jump, boost, handbrake };
  }

  /* ================= fixed 120 Hz step ================= */

  private stepSingleTick() {
    const arena = this.arena!;
    const snap = arena.snapshot;
    const frozen = this.phase === "countdown";
    const diff = this.settingsRef.current.difficulty;
    const prof = BOT_PROFILES[diff];
    const teamCounts = [0, 0];
    for (const c of this.cars.values()) teamCounts[c.team]++;

    for (const cs of snap.cars) {
      const cv = this.cars.get(cs.id);
      if (!cv) continue;
      let ctrl: CarControls;
      const ext = this.externalControls.get(cs.id);
      if (frozen) { ctrl = NEUTRAL_CONTROLS; this.jumpLatched = false; this.boostLatched = false; }
      else if (ext) ctrl = ext;
      else if (cv.isPlayer) ctrl = this.readPlayerControls();
      else ctrl = botControls(cv.bot!, cs, snap.ball, snap.pads, cv.slot, teamCounts[cs.team], prof, TICK, this.time);
      arena.setControls(cs.id, ctrl);
      cv.touchCooldown = Math.max(0, cv.touchCooldown - TICK);
    }

    // Track pre-tick ball vx/vy for save detection
    const preBallVelY = snap.ball.vel.y;
    const events = arena.step(1);

    // Per-car audio transitions & stats
    for (const cs of arena.snapshot.cars) {
      const cv = this.cars.get(cs.id);
      if (!cv) continue;
      if (cv.isPlayer && !cs.isDemoed) {
        const spdUu = len3(cs.vel);
        this.stats.topSpeed = Math.max(this.stats.topSpeed, spdUu * 0.036);
        if (cs.isJumping && !cv.prevJumping) this.audio.jump();
        if (cs.hasFlipped && !cv.prevFlipped) this.audio.flip();
        if (cs.hasDoubleJumped && !cv.prevDoubleJumped) this.audio.jump();
        if (cs.isSupersonic && !cv.prevSupersonic) this.audio.supersonic();
        if (cs.isOnGround && !cv.prevOnGround && cv.prevVelZ < -320) this.audio.land();
      }
      cv.prevOnGround = cs.isOnGround;
      cv.prevJumping = cs.isJumping;
      cv.prevFlipped = cs.hasFlipped;
      cv.prevDoubleJumped = cs.hasDoubleJumped;
      cv.prevSupersonic = cs.isSupersonic;
      cv.prevVelZ = cs.vel.z;
    }

    for (const ev of events) {
      if (ev.type === "ballHit") {
        const cv = this.cars.get(ev.carId);
        if (cv) {
          this.lastTouchName = cv.name;
          this.lastTouchTeam = cv.team;
          this.lastTouchIsPlayer = cv.isPlayer;
          if (cv.isPlayer && cv.touchCooldown <= 0) {
            this.stats.touches++;
            cv.touchCooldown = 0.5;
            const ownDirY = cv.team === 0 ? -1 : 1; // Blue defends -Y
            if (preBallVelY * ownDirY > 700 && Math.abs(ev.ballPos.y - ownDirY * ARENA_UU.HALF_Y) < 1800 && ev.speedDelta > 450) {
              this.stats.saves++;
            }
          }
        }
        if (ev.speedDelta > 140 && this.time - this.lastHitSoundT > 0.055) {
          this.lastHitSoundT = this.time;
          this.audio.ballHit(clamp(ev.speedDelta / 2200, 0.08, 1));
          if (this.settingsRef.current.cameraShake) this.shake = Math.max(this.shake, clamp(ev.speedDelta / 4500, 0, 0.45));
          rsVecToThree(ev.ballPos, _v1);
          _v1.add(rsVecToThree(ev.relPos, _v2));
          this.spawnBurst(_v1, clamp(Math.round(ev.speedDelta / 120), 4, 24), new THREE.Color(ev.hadExtra ? "#fde68a" : "#bae6fd"), 5, 4, 6.5);
        }
      } else if (ev.type === "ballBounce") {
        this.audio.wallBounce(clamp(ev.speedDelta / 2200, 0.05, 0.9));
      } else if (ev.type === "padPickup") {
        const pad = arena.snapshot.pads[ev.padIndex];
        const pv = this.findPlayer();
        if (pad) {
          rsVecToThree(pad.pos, _v1);
          _v1.y = 0.4;
          this.spawnBurst(_v1, ev.isBig ? 18 : 7, new THREE.Color("#fbbf24"), 3.5, 3.5, 5);
          if (pv) {
            const pickedByPlayer = ev.carId === pv.id || (ev.carId === 0 && (() => {
              const ps = this.findPlayerSnap();
              return !!ps && Math.hypot(ps.pos.x - pad.pos.x, ps.pos.y - pad.pos.y) < 320;
            })());
            if (pickedByPlayer) this.audio.padPickup(ev.isBig);
          }
        }
      } else if (ev.type === "demo") {
        const bumper = this.cars.get(ev.bumperId);
        const victim = this.cars.get(ev.victimId);
        const vs = arena.snapshot.cars.find((c) => c.id === ev.victimId);
        if (vs) {
          rsVecToThree(vs.pos, _v1);
          this.spawnBurst(_v1, 80, new THREE.Color("#fb923c"), 10, 8, 6.5);
          this.spawnShockwave(_v1.clone(), "#f97316");
        }
        this.audio.wallBounce(1);
        if (bumper?.isPlayer) {
          this.stats.demos++;
          this.emit({ type: "toast", text: "DEMOLITION!" });
        } else if (victim?.isPlayer) {
          this.emit({ type: "toast", text: "DEMOLISHED — BACK IN 3" });
        }
      } else if (ev.type === "bump") {
        this.audio.wallBounce(0.45);
      } else if (ev.type === "goal") {
        if (this.phase === "playing" || this.phase === "attract") {
          this.onGoal(ev.scoringTeam === 0 ? "blue" : "orange");
        }
      }
    }

    return events;
  }

  private onGoal(scoringTeam: "blue" | "orange") {
    const pos = this.ballMesh.position;
    if (this.phase === "attract") {
      this.attractGoal = true;
      this.phase = "goal";
      this.goalT = 0;
      this.slowmo = 0.8;
      this.timeScale = 0.3;
      this.spawnBurst(pos, 100, new THREE.Color("#fbbf24"), 12, 9, 6.5);
      this.spawnShockwave(_v1.set(pos.x, Math.max(0.4, pos.y), pos.z), "#fbbf24");
      this.audio.goal();
      return;
    }
    if (scoringTeam === "blue") this.scoreBlue++;
    else this.scoreOrange++;

    const teamIdx: 0 | 1 = scoringTeam === "blue" ? 0 : 1;
    const isOwnGoal = this.lastTouchTeam !== -1 && this.lastTouchTeam !== teamIdx;
    const scorer = isOwnGoal ? `${this.lastTouchName} (OWN)` : this.lastTouchName;
    if (this.lastTouchIsPlayer && scoringTeam === "blue") this.stats.goals++;

    this.phase = "goal";
    this.goalT = 0;
    this.slowmo = this.mode === "freeplay" ? 0.55 : 1.25;
    this.timeScale = 0.22;
    const hex = scoringTeam === "blue" ? "#38bdf8" : "#fb923c";
    this.spawnBurst(pos, 140, new THREE.Color(hex), 14, 10, 6.5);
    this.spawnBurst(pos, 45, new THREE.Color("#ffffff"), 8, 7, 5);
    this.spawnShockwave(_v1.set(pos.x, Math.max(0.4, pos.y), pos.z), hex);
    if (this.settingsRef.current.cameraShake) this.shake = 0.7;
    this.audio.goal();
    this.emit({ type: "goal", team: scoringTeam, scorer });
    this.emit({ type: "phase", phase: "goal" });
  }

  /* ================= frame loop ================= */

  private syncLiveSettings() {
    const s = this.settingsRef.current;
    this.hitboxes = s.showHitboxes;
    if (this.arena) {
      const inf = this.mode === "freeplay" && s.infiniteBoostFreePlay;
      const ulf = this.mode === "freeplay" && s.unlimitedFlips;
      if (inf !== this.lastInfBoostApplied || ulf !== this.lastUnlimFlipsApplied) this.applyMutators();

      const pv = this.findPlayer();
      if (pv && Math.abs(s.dodgeDeadzone - this.lastDeadzoneApplied) > 1e-4) {
        this.arena.setCarDeadzone(pv.id, s.dodgeDeadzone);
        this.lastDeadzoneApplied = s.dodgeDeadzone;
      }
      const wantPreset = presetIndex(s.carPreset);
      if (pv && this.rt && wantPreset !== this.lastPresetApplied && (this.phase === "playing" || this.phase === "countdown")) {
        // Hot-swap player's hitbox preset in place
        const prev = this.findPlayerSnap();
        this.arena.removeCar(pv.id);
        this.scene.remove(pv.root);
        this.cars.delete(pv.id);
        const newId = this.arena.addCar(0, wantPreset, s.dodgeDeadzone);
        const built = this.buildCarVisual(0, this.rt.presets[wantPreset]);
        this.cars.set(newId, { ...pv, id: newId, preset: wantPreset, ...built });
        if (prev) {
          this.arena.setCarStateFull(newId, {
            pos: prev.pos, vel: prev.vel, angVel: prev.angVel, rot: prev.rot,
            boost: prev.boost, isOnGround: prev.isOnGround,
            hasJumped: prev.hasJumped, hasDoubleJumped: prev.hasDoubleJumped, hasFlipped: prev.hasFlipped,
          });
        }
        this.lastPresetApplied = wantPreset;
      }
    }
    this.applyFov();
  }

  private loop = (ts: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;

    this.syncLiveSettings();
    // safety: never keep the cursor captured/hidden in menus, end screen or pause
    if (this.paused || this.phase === "over" || this.phase === "attract") {
      if (document.pointerLockElement) document.exitPointerLock();
      if (document.body.style.cursor === "none") this.setCursorHidden(false);
    }
    if (!this.arena || this.paused) {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.time += dt;
    this.pollGamepadEdges();

    if (this.slowmo > 0) {
      this.slowmo -= dt;
      if (this.slowmo <= 0) this.timeScale = 1;
    }
    const sdt = dt * this.timeScale;

    if (this.phase === "countdown") {
      this.countdownT -= dt;
      const n = Math.ceil(this.countdownT);
      if (n !== this.countdownLast && n >= 0) {
        this.countdownLast = n;
        if (n > 0) { this.emit({ type: "countdown", value: n }); this.audio.countBeep(false); }
        else { this.emit({ type: "go" }); this.audio.countBeep(true); }
      }
      if (this.countdownT <= -0.55) {
        this.phase = "playing";
        this.emit({ type: "phase", phase: "playing" });
        this.audio.kickoff();
      }
    } else if (this.phase === "playing" && this.mode !== "freeplay") {
      if (!this.overtime) {
        this.clock = Math.max(0, this.clock - sdt);
        if (this.clock === 0) {
          const ballZ = this.arena.snapshot.ball.pos.z;
          if (ballZ > 96) {
            if (!this.zeroSecond) {
              this.zeroSecond = true;
              this.emit({ type: "toast", text: "0:00 — KEEP IT UP!" });
            }
          } else {
            this.zeroSecond = false;
            if (this.scoreBlue === this.scoreOrange) {
              this.overtime = true;
              this.audio.overtime();
              this.emit({ type: "overtime" });
              this.resetKickoff(false);
              this.startCountdown();
            } else {
              this.endMatch();
            }
          }
        }
      }
    } else if (this.phase === "goal") {
      this.goalT += dt;
      const hold = this.mode === "freeplay" ? 1.55 : this.attractGoal ? 2.1 : 3.5;
      if (this.goalT > hold) {
        if (this.attractGoal) {
          this.attractGoal = false;
          this.phase = "attract";
          this.timeScale = 1;
          this.resetKickoff(false);
          return;
        }
        const clockDone =
          this.mode !== "freeplay" &&
          ((this.clock <= 0 && !this.overtime && this.scoreBlue !== this.scoreOrange) ||
            (this.overtime && this.scoreBlue !== this.scoreOrange));
        const intoOt = this.mode !== "freeplay" && this.clock <= 0 && !this.overtime && this.scoreBlue === this.scoreOrange;
        if (clockDone) this.endMatch();
        else if (intoOt) {
          this.overtime = true;
          this.audio.overtime();
          this.emit({ type: "overtime" });
          this.resetKickoff(false);
          this.startCountdown();
        } else if (this.mode === "freeplay") {
          this.timeScale = 1;
          this.resetKickoff(true);
          this.phase = "playing";
        } else {
          this.timeScale = 1;
          this.resetKickoff(false);
          this.startCountdown();
        }
      }
    } else if (this.phase === "over") {
      this.confettiT += dt;
      if (this.lastWon && this.confettiT < 4.5 && Math.random() < 0.55) {
        const col = new THREE.Color().setHSL(Math.random(), 0.85, 0.62);
        this.spawnBurst(_v1.set((Math.random() - 0.5) * 40, 8 + Math.random() * 4, (Math.random() - 0.5) * 30), 2, col, 2.5, 1.2, 2.5);
      }
    }

    if (!this.manualStep) {
      this.accumulator += sdt;
      let steps = 0;
      while (this.accumulator >= TICK && steps < 12) {
        this.stepSingleTick();
        this.accumulator -= TICK;
        steps++;
      }
      if (steps === 12) this.accumulator = 0;
    }

    this.emitCarEffects(sdt);
    this.updateParticles(sdt);
    this.updateShockwaves(dt);
    this.syncMeshes(sdt);
    this.updateCamera(dt);
    this.updateHud();

    const ps = this.findPlayerSnap();
    const spdNorm = ps ? clamp(len3(ps.vel) / CAR_UU.MAX_SPEED, 0, 1) : 0;
    this.audio.updateDrive(spdNorm, !!ps?.isBoosting, this.phase === "attract" || this.phase === "over" || !!ps?.isDemoed);
    this.audio.setCrowdLevel(this.phase === "goal" ? 0.09 : this.phase === "attract" ? 0.02 : 0.045);

    this.renderer.render(this.scene, this.camera);
  };

  private endMatch() {
    this.phase = "over";
    this.confettiT = 0;
    const won = this.scoreBlue > this.scoreOrange;
    const draw = this.scoreBlue === this.scoreOrange;
    this.lastWon = won;
    this.audio.matchEnd(won);
    this.emit({ type: "phase", phase: "over" });
    this.emit({ type: "matchEnd", won, draw, blue: this.scoreBlue, orange: this.scoreOrange, stats: { ...this.stats } });
  }

  private emitCarEffects(sdt: number) {
    if (!this.arena) return;
    this.boostFlameT += sdt;
    const emitCount = this.boostFlameT > 0.016 ? 2 : 0;
    this.boostFlameT %= 0.016;

    for (const cs of this.arena.snapshot.cars) {
      if (cs.isDemoed) continue;
      if (cs.isBoosting && emitCount > 0) {
        rsVecToThree(cs.pos, _v1);
        rsDirToThree(cs.rot.forward, _v2).negate();
        rsVecToThree(cs.vel, _v3);
        for (let i = 0; i < emitCount; i++) {
          const p = this.allocParticle();
          if (!p) break;
          p.pos.copy(_v1).addScaledVector(_v2, 0.56);
          p.pos.x += (Math.random() - 0.5) * 0.22;
          p.pos.y += (Math.random() - 0.5) * 0.14;
          p.pos.z += (Math.random() - 0.5) * 0.22;
          p.vel.copy(_v2).multiplyScalar(5 + Math.random() * 2.5).addScaledVector(_v3, 0.3);
          p.maxLife = 0.28 + Math.random() * 0.18;
          p.life = p.maxLife;
          p.grav = -0.8; p.drag = 2.6;
          p.r = 1.0; p.g = 0.55 + Math.random() * 0.3; p.b = 0.08;
        }
      }
      if (cs.handbrakeVal > 0.35 && cs.isOnGround && len3(cs.vel) > 650 && Math.random() < 0.45) {
        const p = this.allocParticle();
        if (p) {
          rsVecToThree(cs.pos, p.pos);
          p.pos.x += (Math.random() - 0.5) * 0.7;
          p.pos.z += (Math.random() - 0.5) * 0.7;
          p.vel.set((Math.random() - 0.5) * 1.0, 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 1.0);
          p.maxLife = 0.48; p.life = p.maxLife; p.grav = 0.5; p.drag = 2.2;
          p.r = 0.75; p.g = 0.78; p.b = 0.84;
        }
      }
    }
  }

  private updateParticles(dt: number) {
    const posAttr = this.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colAttr = this.points.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.life > 0) {
        p.life -= dt;
        p.vel.y -= p.grav * dt;
        p.vel.multiplyScalar(Math.exp(-p.drag * dt));
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < 0.04) { p.pos.y = 0.04; p.vel.y = Math.abs(p.vel.y) * 0.35; }
        const fade = Math.max(0, p.life / p.maxLife);
        posAttr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
        colAttr.setXYZ(i, p.r * fade, p.g * fade, p.b * fade);
      } else {
        posAttr.setXYZ(i, 0, -999, 0);
      }
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  private updateShockwaves(dt: number) {
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.t += dt * 0.95;
      const s = 0.8 + sw.t * 10;
      sw.mesh.scale.set(s, s, s);
      (sw.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.95 - sw.t);
      if (sw.t >= 1) {
        this.scene.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        (sw.mesh.material as THREE.Material).dispose();
        this.shockwaves.splice(i, 1);
      }
    }
  }

  private syncMeshes(dt: number) {
    if (!this.arena) return;
    const snap = this.arena.snapshot;
    const showDbg = this.hitboxes;

    for (const cs of snap.cars) {
      const cv = this.cars.get(cs.id);
      if (!cv) continue;
      cv.root.visible = !cs.isDemoed;
      if (cs.isDemoed) continue;

      rsVecToThree(cs.pos, cv.root.position);
      rsRotToThreeQuat(cs.rot, cv.root.quaternion);

      const fwdSpeedUU = cs.vel.x * cs.rot.forward.x + cs.vel.y * cs.rot.forward.y + cs.vel.z * cs.rot.forward.z;
      for (let i = 0; i < 4; i++) {
        const wv = cv.wheels[i];
        const ws = cs.wheels[i];
        const localX = -wv.conn.y * UU;
        const localZ = wv.conn.x * UU;
        const localY = (wv.conn.z - ws.suspensionLength) * UU;
        wv.hub.position.set(localX, localY, localZ);
        if (wv.steer) wv.steer.rotation.y = -ws.steerAngle;
        if (dt > 0) wv.spin.rotation.x += (fwdSpeedUU * dt) / wv.radiusUU;
      }

      const nInt = cs.isBoosting ? 1.8 + Math.random() * 1.4 : 0.22;
      for (const nz of cv.nozzles) (nz.material as THREE.MeshStandardMaterial).emissiveIntensity = nInt;
      (cv.underglow.material as THREE.MeshBasicMaterial).opacity = cs.isSupersonic ? 0.85 : cs.isBoosting ? 0.65 : 0.35;

      // Exact hitbox & 4-wheel raycast debug overlay
      cv.debugGroup.visible = showDbg;
      if (showDbg) {
        const wireMat = cv.hitboxWire.material as THREE.LineBasicMaterial;
        wireMat.color.set(
          cs.hasFlipReset ? "#10b981" :
          cs.isOnGround ? "#38bdf8" :
          cs.isFlipping ? "#f59e0b" :
          cs.hasFlipOrJump ? "#22d3ee" : "#64748b",
        );
        for (let i = 0; i < 4; i++) {
          const wv = cv.wheels[i];
          const ws = cs.wheels[i];
          const lx = -wv.conn.y * UU;
          const lz = wv.conn.x * UU;
          const topY = wv.conn.z * UU;
          const botY = (wv.conn.z - (ws.suspensionLength + wv.radiusUU)) * UU;
          const attr = cv.wheelRays[i].geometry.getAttribute("position") as THREE.BufferAttribute;
          attr.setXYZ(0, lx, topY, lz);
          attr.setXYZ(1, lx, botY, lz);
          attr.needsUpdate = true;
          const lMat = cv.wheelRays[i].material as THREE.LineBasicMaterial;
          lMat.color.set(ws.inContact ? (ws.inWorldContact ? "#22c55e" : "#e879f9") : "#fb923c");
          cv.wheelDots[i].visible = ws.inContact;
          if (ws.inContact) {
            cv.wheelDots[i].position.set(lx, botY, lz);
            (cv.wheelDots[i].material as THREE.MeshBasicMaterial).color.set(ws.inWorldContact ? "#4ade80" : "#f0abfc");
          }
        }
      }
    }

    // Ball exact pose & rotation matrix from Bullet
    const b = snap.ball;
    rsVecToThree(b.pos, this.ballMesh.position);
    rsRotToThreeQuat(b.rot, this.ballMesh.quaternion);

    // Ball floor indicator ring
    const bx = this.ballMesh.position.x;
    const bz = this.ballMesh.position.z;
    this.ballRingOuter.position.set(bx, 0.025, bz);
    this.ballRingInner.position.set(bx, 0.02, bz);
    const heightNorm = clamp((b.pos.z - BALL_UU.REST_Z) / 1700, 0, 1);
    const innerScale = clamp(1 - heightNorm * 0.85, 0.14, 1);
    this.ballRingInner.scale.set(innerScale, innerScale, 1);
    (this.ballRingOuter.material as THREE.MeshBasicMaterial).opacity = clamp(0.8 - heightNorm * 0.35, 0.35, 0.85);

    // Debug drop line & velocity arrow
    this.ballDropLine.visible = showDbg;
    this.ballVelArrow.visible = showDbg;
    if (showDbg) {
      const da = this.ballDropLine.geometry.getAttribute("position") as THREE.BufferAttribute;
      da.setXYZ(0, bx, this.ballMesh.position.y, bz);
      da.setXYZ(1, bx, 0.03, bz);
      da.needsUpdate = true;
      const va = this.ballVelArrow.geometry.getAttribute("position") as THREE.BufferAttribute;
      rsVecToThree(b.vel, _v1);
      va.setXYZ(0, bx, this.ballMesh.position.y, bz);
      va.setXYZ(1, bx + _v1.x * 0.22, this.ballMesh.position.y + _v1.y * 0.22, bz + _v1.z * 0.22);
      va.needsUpdate = true;
    }

    // Boost pads from RocketSim
    for (let i = 0; i < this.pads.length && i < snap.pads.length; i++) {
      const pv = this.pads[i];
      const ps = snap.pads[i];
      pv.mat.emissiveIntensity = ps.isActive ? (ps.isBig ? 2.0 : 1.35) : 0.06;
      pv.mat.opacity = ps.isActive ? 1 : 0.28;
      if (pv.ring) {
        pv.ring.visible = ps.isActive;
        if (ps.isActive) pv.ring.position.y = 0.72 + Math.sin(this.time * 3.2 + i) * 0.1;
      }
    }
  }

  private updateCamera(dt: number) {
    const s = this.settingsRef.current;
    const ps = this.findPlayerSnap();
    this.shake = Math.max(0, this.shake - dt * 1.1);

    if (this.phase === "attract" || this.phase === "over" || !ps || !this.arena) {
      const az = this.time * 0.16 + 1.1;
      const radius = 34;
      const height = 11.5 + Math.sin(this.time * 0.24) * 2.5;
      _v1.set(Math.sin(az) * radius, height, Math.cos(az) * radius);
      this.camPos.lerp(_v1, 1 - Math.exp(-2.2 * dt));
      _v2.copy(this.ballMesh.position).multiplyScalar(0.55);
      _v2.y = Math.max(1.2, _v2.y);
      this.camLook.lerp(_v2, 1 - Math.exp(-3.0 * dt));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camReady = false;
      return;
    }

    const ball = this.arena.snapshot.ball;
    const f = flatForwardRS(ps);
    const vHoriz = Math.hypot(ps.vel.x, ps.vel.y);
    const vFwdDot = ps.vel.x * f.x + ps.vel.y * f.y;

    // Car cam follows horizontal velocity when moving forward (classic RL),
    // smoothly falling back to stable nose heading when slow or reversing.
    let carDirX = f.x, carDirY = f.y;
    if (vHoriz > 120 && vFwdDot > -80) {
      const blend = clamp((vHoriz - 120) / 300, 0, 1);
      const vx = ps.vel.x / vHoriz, vy = ps.vel.y / vHoriz;
      carDirX = f.x * (1 - blend) + vx * blend;
      carDirY = f.y * (1 - blend) + vy * blend;
      const l = Math.hypot(carDirX, carDirY) || 1;
      carDirX /= l; carDirY /= l;
    }
    const wantCarYaw = Math.atan2(carDirX, carDirY);

    // Ball cam follows horizontal car -> ball line (falls back smoothly when directly overhead)
    const toBx = ball.pos.x - ps.pos.x;
    const toBy = ball.pos.y - ps.pos.y;
    const toBz = ball.pos.z - ps.pos.z;
    const hDist = Math.hypot(toBx, toBy);
    let wantBallYaw = this.ballCamYaw;
    if (hDist > 60) wantBallYaw = Math.atan2(toBx, toBy);
    else if (!this.camReady) wantBallYaw = wantCarYaw;

    const wrap = (a: number) => {
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      return a;
    };

    const snap = !this.camReady;
    if (snap) {
      this.carCamYaw = wantCarYaw;
      this.ballCamYaw = wantBallYaw;
      this.camBlend = this.ballCam ? 1 : 0;
      this.camReady = true;
    } else {
      const carRate = 7.0 + s.cameraStiffness * 6.0;
      this.carCamYaw = wrap(this.carCamYaw + wrap(wantCarYaw - this.carCamYaw) * (1 - Math.exp(-carRate * dt)));
      this.ballCamYaw = wrap(this.ballCamYaw + wrap(wantBallYaw - this.ballCamYaw) * (1 - Math.exp(-22 * dt)));
      const transRate = 7.5 * clamp(s.transitionSpeed, 0.5, 3.0);
      this.camBlend += ((this.ballCam ? 1 : 0) - this.camBlend) * (1 - Math.exp(-transRate * dt));
    }

    const rearView = this.keys.has("KeyV") || this.padRearView;
    const activeYaw = rearView
      ? wrap(this.carCamYaw + Math.PI)
      : wrap(this.carCamYaw + wrap(this.ballCamYaw - this.carCamYaw) * this.camBlend);
    const dirX = Math.sin(activeYaw);
    const dirY = Math.cos(activeYaw);

    const speedNorm = clamp(len3(ps.vel) / CAR_UU.MAX_SPEED, 0, 1);
    const stiffness = clamp(s.cameraStiffness, 0, 1);
    const distUU = s.cameraDistance + (1 - stiffness) * 95 * speedNorm;
    const angleRad = (s.cameraAngle * Math.PI) / 180;

    // Overhead dip in ball cam so the player still sees the ball directly above
    const elev = Math.atan2(toBz, Math.max(80, hDist));
    const ballDipUU = this.camBlend * clamp((elev - 0.18) * 140, 0, Math.max(0, s.cameraHeight - 28));
    const heightUU = s.cameraHeight - ballDipUU;

    // Ideal camera origin in RocketSim UU, checked via exact Bullet static raycast
    const pivot: Vec3 = { x: ps.pos.x, y: ps.pos.y, z: ps.pos.z + 32 };
    let idealRS: Vec3 = {
      x: ps.pos.x - dirX * distUU,
      y: ps.pos.y - dirY * distUU,
      z: Math.max(22, ps.pos.z + heightUU - Math.sin(angleRad) * distUU * 0.25),
    };
    const rayDx = idealRS.x - pivot.x, rayDy = idealRS.y - pivot.y, rayDz = idealRS.z - pivot.z;
    const rayLen = Math.hypot(rayDx, rayDy, rayDz);
    if (rayLen > 1) {
      const hit = this.arena.raycastWorld(pivot, { x: rayDx / rayLen, y: rayDy / rayLen, z: rayDz / rayLen }, rayLen);
      if (hit) {
        const pull = Math.max(30, hit.fraction * rayLen - 32);
        idealRS = {
          x: pivot.x + (rayDx / rayLen) * pull,
          y: pivot.y + (rayDy / rayLen) * pull,
          z: Math.max(18, pivot.z + (rayDz / rayLen) * pull),
        };
      }
    }

    rsToThree(idealRS.x, idealRS.y, idealRS.z, _v1);
    if (snap || rearView) this.camPos.copy(_v1);
    else this.camPos.lerp(_v1, 1 - Math.exp(-(12 + 22 * stiffness) * dt));

    // Look targets: car cam looks forward with downward angle; ball cam looks at ball
    const carLookRS: Vec3 = {
      x: ps.pos.x + dirX * 500,
      y: ps.pos.y + dirY * 500,
      z: ps.pos.z + heightUU * 0.65 + Math.tan(angleRad) * 500,
    };
    const bLook = rearView
      ? carLookRS
      : {
          x: carLookRS.x * (1 - this.camBlend) + ball.pos.x * this.camBlend,
          y: carLookRS.y * (1 - this.camBlend) + ball.pos.y * this.camBlend,
          z: carLookRS.z * (1 - this.camBlend) + ball.pos.z * this.camBlend,
        };
    rsToThree(bLook.x, bLook.y, bLook.z, _v2);
    if (snap || rearView) this.camLook.copy(_v2);
    else this.camLook.lerp(_v2, 1 - Math.exp(-24 * dt));

    if (this.shake > 0.001 && s.cameraShake) {
      const sh = this.shake * this.shake * 0.14;
      this.camera.position.set(
        this.camPos.x + (Math.random() - 0.5) * sh,
        this.camPos.y + (Math.random() - 0.5) * sh,
        this.camPos.z + (Math.random() - 0.5) * sh,
      );
    } else {
      this.camera.position.copy(this.camPos);
    }
    this.camera.lookAt(this.camLook);
    this.camera.updateProjectionMatrix();
  }

  private updateHud() {
    const h = this.hud;
    const snap = this.arena?.snapshot;
    const ps = this.findPlayerSnap();
    if (ps) {
      const spdUu = len3(ps.vel);
      h.boost = ps.boost;
      h.speedUu = spdUu;
      h.speedKmh = spdUu * 0.036;
      h.supersonic = ps.isSupersonic;
      h.carHeightUu = ps.pos.z;
      h.wheelsOnGround = ps.wheels.reduce((acc, w) => acc + (w.inContact ? 1 : 0), 0);
      h.flipState = ps.isOnGround
        ? "ground"
        : ps.hasFlipReset
          ? "reset"
          : ps.isFlipping
            ? "flipping"
            : ps.hasFlipOrJump
              ? "ready"
              : "none";
    }
    if (snap) {
      h.tick = snap.tick;
      h.ballSpeedKmh = len3(snap.ball.vel) * 0.036;
      h.ballHeightUu = snap.ball.pos.z;
    }
    h.blue = this.scoreBlue;
    h.orange = this.scoreOrange;
    h.timeLeft = this.clock;
    h.phase = this.phase;
    h.ballCam = this.ballCam;
    h.mode = this.mode;
    h.overtime = this.overtime;
    h.zeroSecond = this.zeroSecond;
    h.hitboxes = this.hitboxes;
    void this.arenaShell;
  }
}
