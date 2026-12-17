/* OpenLeague SIDESWIPE - the 2D side-view mode (mobile-first, touch ready).
 * Self-contained: its own 2D physics loop, canvas renderer and controls.
 * Arcade rules, car-soccer on a 2D plane: drive, jump, flip, boost, score. */
import { useEffect, useRef, useState } from "react";

interface SideswipeProps {
  onExit: () => void;
  difficulty?: "rookie" | "pro" | "allstar";
}

/* ---------------- world (meters) ---------------- */
const A = { halfW: 15, halfH: 6.5, goalH: 3.2, goalDepth: 1.4, post: 0.18 };
const BALL_R = 0.42;
const CAR = { w: 1.5, h: 0.62, wheel: 0.16 };
const GRAV = -22;
const MATCH_TIME = 120;

interface Ball { x: number; y: number; vx: number; vy: number }
interface Car {
  x: number; y: number; vx: number; vy: number;
  facing: 1 | -1; onGround: boolean; canJump: boolean; canFlip: boolean;
  flipT: number; tilt: number; boosting: boolean; team: 0 | 1; jumpHeld: boolean;
}
interface Spark { x: number; y: number; vx: number; vy: number; life: number; color: string }
interface GS {
  ball: Ball;
  cars: Car[];
  score: [number, number];
  time: number;
  phase: "kickoff" | "play" | "goal" | "over";
  phaseT: number;
  shake: number;
  sparks: Spark[];
  winner: 0 | 1 | null;
  overtime: boolean;
}

interface Input { left: boolean; right: boolean; jump: boolean; boost: boolean }

function makeCar(team: 0 | 1, x: number, facing: 1 | -1): Car {
  return { x, y: -A.halfH + CAR.h / 2 + CAR.wheel, vx: 0, vy: 0, facing, onGround: true, canJump: true, canFlip: false, flipT: 0, tilt: 0, boosting: false, team, jumpHeld: false };
}

function newGame(): GS {
  return {
    ball: { x: 0, y: 2.5, vx: 0, vy: 0 },
    cars: [makeCar(0, -7, 1), makeCar(1, 7, -1)],
    score: [0, 0],
    time: MATCH_TIME,
    phase: "kickoff",
    phaseT: 1.4,
    shake: 0,
    sparks: [],
    winner: null,
    overtime: false,
  };
}

function kickoff(g: GS) {
  g.ball = { x: 0, y: 2.5, vx: 0, vy: 0 };
  g.cars[0] = makeCar(0, -7, 1);
  g.cars[1] = makeCar(1, 7, -1);
  g.phase = "kickoff";
  g.phaseT = 1.4;
}

/* ---------------- physics ---------------- */
function step(g: GS, dt: number, input: Input, diff: number) {
  if (g.phase === "over") return;
  if (g.phase === "kickoff" || g.phase === "goal") {
    g.phaseT -= dt;
    if (g.phaseT <= 0) {
      if (g.phase === "goal") kickoff(g);
      g.phase = "play";
    }
    // cars settle on the ground during the countdown
    for (const c of g.cars) { c.vy += GRAV * dt; c.y += c.vy * dt; }
    return;
  }

  /* ---- match clock ---- */
  g.time -= dt;
  if (g.time <= 0) {
    if (g.score[0] !== g.score[1]) {
      g.winner = g.score[0] > g.score[1] ? 0 : 1;
      g.phase = "over";
      return;
    }
    g.overtime = true;
    g.time = 0;
  }

  /* ---- cars ---- */
  for (let i = 0; i < 2; i++) {
    const c = g.cars[i];
    const player = i === 0;
    let left = false, right = false, jump = false, boost = false;
    if (player) {
      left = input.left; right = input.right; jump = input.jump; boost = input.boost;
    } else {
      // bot: chase the ball with difficulty-scaled reaction
      const err = diff * 1.4;
      const target = g.ball.x + Math.sin(g.phaseT * 3 + g.time * 0.7) * err;
      left = target < c.x - 0.4;
      right = target > c.x + 0.4;
      const near = Math.abs(g.ball.x - c.x) < 3.2;
      jump = near && g.ball.y > c.y + 0.9;
      boost = near && Math.abs(g.ball.x - c.x) < 6 && diff > 0.3;
    }

    const accel = (boost ? 46 : 30) * dt;
    const maxSp = boost ? 24 : 15;
    if (left) c.vx -= accel;
    if (right) c.vx += accel;
    if (c.onGround) c.vx *= Math.pow(0.90, dt * 60);
    else c.vx *= Math.pow(0.995, dt * 60);
    c.vx = Math.max(-maxSp, Math.min(maxSp, c.vx));
    c.boosting = boost && Math.abs(c.vx) > 1;

    if (jump && !c.jumpHeld) {
      if (c.onGround) {
        c.vy = 9.5;
        c.onGround = false;
        c.canJump = false;
        c.canFlip = true;
      } else if (c.canFlip) {
        const dir = (right ? 1 : left ? -1 : c.facing);
        c.vx += dir * 10;
        c.vy = 5.2;
        c.canFlip = false;
        c.flipT = 0.32;
        c.tilt = dir * 6.2;
      }
    }
    c.jumpHeld = jump;

    c.vy += GRAV * dt;
    c.x += c.vx * dt;
    c.y += c.vy * dt;

    // walls (cars stay inside)
    const lim = A.halfW - CAR.w / 2 - 0.05;
    if (c.x < -lim) { c.x = -lim; c.vx = Math.max(0, c.vx); }
    if (c.x > lim) { c.x = lim; c.vx = Math.min(0, c.vx); }

    // ground
    const gy = -A.halfH + CAR.h / 2 + CAR.wheel;
    if (c.y <= gy) {
      c.y = gy;
      if (c.vy < 0) c.vy = 0;
      c.onGround = true;
      c.canJump = true;
      c.canFlip = false;
      c.tilt *= Math.pow(0.8, dt * 60);
    } else {
      c.onGround = false;
    }
    if (c.y > A.halfH - CAR.h) { c.y = A.halfH - CAR.h; c.vy = Math.min(0, c.vy); }
    if (c.flipT > 0) { c.flipT -= dt; c.tilt *= Math.pow(0.86, dt * 60); }
    if (Math.abs(c.vx) > 0.5) c.facing = c.vx > 0 ? 1 : -1;
  }

  /* ---- ball ---- */
  const b = g.ball;
  b.vy += GRAV * dt;
  b.vx *= Math.pow(0.999, dt * 60);
  b.x += b.vx * dt;
  b.y += b.vy * dt;

  // floor & ceiling
  if (b.y - BALL_R < -A.halfH) { b.y = -A.halfH + BALL_R; if (b.vy < 0) b.vy = -b.vy * 0.72; b.vx *= 0.99; }
  if (b.y + BALL_R > A.halfH) { b.y = A.halfH - BALL_R; if (b.vy > 0) b.vy = -b.vy * 0.72; }

  // side walls above the goal mouth (and the posts)
  const goalTop = -A.halfH + A.goalH;
  for (const side of [-1, 1] as const) {
    const wallX = side * A.halfW;
    if (side * b.x + BALL_R > A.halfW && b.y > goalTop - BALL_R * 0.2) {
      b.x = wallX - side * BALL_R;
      if (side * b.vx > 0) b.vx = -b.vx * 0.72;
    }
    // post tip
    const px = wallX, py = goalTop;
    const dx = b.x - px, dy = b.y - py;
    const d = Math.hypot(dx, dy);
    if (d < BALL_R + A.post) {
      const nx = dx / (d || 1), ny = dy / (d || 1);
      b.x = px + nx * (BALL_R + A.post);
      b.y = py + ny * (BALL_R + A.post);
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { b.vx -= 1.72 * vn * nx; b.vy -= 1.72 * vn * ny; }
    }
  }

  /* ---- car <-> ball ---- */
  for (const c of g.cars) {
    const hw = CAR.w / 2, hh = CAR.h / 2 + 0.12;
    const cx = Math.max(c.x - hw, Math.min(c.x + hw, b.x));
    const cy = Math.max(c.y - hh, Math.min(c.y + hh, b.y));
    let dx = b.x - cx, dy = b.y - cy;
    let d = Math.hypot(dx, dy);
    if (d < BALL_R) {
      if (d < 1e-4) { dx = 0; dy = 1; d = 1; }
      const nx = dx / d, ny = dy / d;
      b.x = cx + nx * BALL_R;
      b.y = cy + ny * BALL_R;
      const rel = (b.vx - c.vx) * nx + (b.vy - c.vy) * ny;
      if (rel < 0) {
        const j = -1.6 * rel;
        b.vx += j * nx;
        b.vy += j * ny;
        const kick = Math.min(14, Math.hypot(c.vx, c.vy) * 0.55);
        b.vx += nx * kick;
        b.vy += ny * kick;
        g.shake = Math.min(0.35, Math.abs(rel) * 0.02);
        for (let s = 0; s < 6; s++) {
          g.sparks.push({ x: b.x, y: b.y, vx: nx * 4 + (Math.random() - 0.5) * 6, vy: ny * 4 + (Math.random() - 0.5) * 6, life: 0.3, color: c.team === 0 ? "#7cc4ff" : "#ffab5e" });
        }
      }
    }
  }

  /* ---- goals ---- */
  const inGoalX = Math.abs(b.x) > A.halfW - BALL_R * 0.4;
  if (inGoalX && b.y < goalTop - BALL_R * 0.5 && Math.abs(b.x) < A.halfW + A.goalDepth) {
    const scorer: 0 | 1 = b.x < 0 ? 1 : 0; // ball in the LEFT goal -> ORANGE scores
    g.score[scorer]++;
    g.phase = "goal";
    g.phaseT = 1.6;
    g.shake = 0.6;
    if (g.overtime) { g.winner = scorer; g.phase = "over"; }
    for (let s = 0; s < 26; s++) {
      g.sparks.push({ x: b.x, y: b.y, vx: (Math.random() - 0.5) * 16, vy: (Math.random() - 0.5) * 16, life: 0.8, color: scorer === 0 ? "#ffab5e" : "#7cc4ff" });
    }
  }

  /* ---- fx ---- */
  g.shake *= Math.pow(0.88, dt * 60);
  for (const s of g.sparks) { s.x += s.vx * dt; s.y += s.vy * dt; s.vy += GRAV * 0.4 * dt; s.life -= dt; }
  g.sparks = g.sparks.filter((s) => s.life > 0);
}

/* ---------------- rendering ---------------- */
function draw(ctx: CanvasRenderingContext2D, g: GS, w: number, h: number) {
  const scale = Math.min(w / (2 * (A.halfW + A.goalDepth + 1.5)), h / (2 * (A.halfH + 1.2)));
  const cx = w / 2, cy = h / 2;
  const X = (x: number) => cx + x * scale;
  const Y = (y: number) => cy - y * scale;
  const S = (v: number) => v * scale;

  ctx.clearRect(0, 0, w, h);
  // backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#050a14");
  bg.addColorStop(0.55, "#0a1526");
  bg.addColorStop(1, "#0d1a2e");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  const shx = (Math.random() - 0.5) * g.shake * 14;
  const shy = (Math.random() - 0.5) * g.shake * 14;
  ctx.translate(shx, shy);

  // field floor
  const floorY = Y(-A.halfH);
  const fg = ctx.createLinearGradient(0, floorY, 0, h);
  fg.addColorStop(0, "rgba(34,211,238,0.10)");
  fg.addColorStop(1, "rgba(34,211,238,0)");
  ctx.fillStyle = fg;
  ctx.fillRect(X(-A.halfW - A.goalDepth), floorY, S(2 * (A.halfW + A.goalDepth)), h - floorY);

  // arena frame
  ctx.strokeStyle = "rgba(160,200,235,0.5)";
  ctx.lineWidth = Math.max(2, S(0.08));
  ctx.beginPath();
  ctx.moveTo(X(-A.halfW), Y(-A.halfH));
  ctx.lineTo(X(-A.halfW), Y(A.halfH));
  ctx.lineTo(X(A.halfW), Y(A.halfH));
  ctx.lineTo(X(A.halfW), Y(-A.halfH));
  ctx.stroke();

  // center line + circle
  ctx.strokeStyle = "rgba(160,200,235,0.18)";
  ctx.lineWidth = Math.max(1, S(0.05));
  ctx.beginPath(); ctx.moveTo(X(0), Y(-A.halfH)); ctx.lineTo(X(0), Y(A.halfH)); ctx.stroke();
  ctx.beginPath(); ctx.arc(X(0), Y(0), S(3), 0, Math.PI * 2); ctx.stroke();

  // goals (recesses in the walls)
  const goalTopY = Y(-A.halfH + A.goalH);
  for (const side of [-1, 1] as const) {
    const team = side < 0 ? "#3b82f6" : "#fb923c";
    const grad = ctx.createLinearGradient(X(side * A.halfW), 0, X(side * (A.halfW + A.goalDepth)), 0);
    grad.addColorStop(0, team + "55");
    grad.addColorStop(1, team + "11");
    ctx.fillStyle = grad;
    ctx.fillRect(Math.min(X(side * A.halfW), X(side * (A.halfW + A.goalDepth))), goalTopY, S(A.goalDepth), floorY - goalTopY);
    ctx.strokeStyle = team;
    ctx.lineWidth = Math.max(2, S(0.09));
    ctx.strokeRect(Math.min(X(side * A.halfW), X(side * (A.halfW + A.goalDepth))), goalTopY, S(A.goalDepth), floorY - goalTopY);
    // net lines
    ctx.strokeStyle = team + "33";
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const x = X(side * (A.halfW + (A.goalDepth * i) / 6));
      ctx.beginPath(); ctx.moveTo(x, goalTopY); ctx.lineTo(x, floorY); ctx.stroke();
    }
  }

  // ball shadow
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(X(g.ball.x), floorY, S(BALL_R * 0.9), S(BALL_R * 0.28), 0, 0, Math.PI * 2);
  ctx.fill();

  // ball
  const br = S(BALL_R);
  const bgrad = ctx.createRadialGradient(X(g.ball.x) - br * 0.35, Y(g.ball.y) - br * 0.35, br * 0.2, X(g.ball.x), Y(g.ball.y), br);
  bgrad.addColorStop(0, "#ffffff");
  bgrad.addColorStop(0.7, "#dbe4ef");
  bgrad.addColorStop(1, "#8fa3bb");
  ctx.fillStyle = bgrad;
  ctx.beginPath(); ctx.arc(X(g.ball.x), Y(g.ball.y), br, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(20,30,45,0.75)";
  for (const [dxx, dyy, rr] of [[0.3, 0.1, 0.24], [-0.35, 0.25, 0.2], [0.05, -0.4, 0.18], [-0.1, 0.5, 0.16]] as const) {
    ctx.beginPath(); ctx.arc(X(g.ball.x) + dxx * br, Y(g.ball.y) - dyy * br, rr * br, 0, Math.PI * 2); ctx.fill();
  }

  // cars
  for (const c of g.cars) {
    const cw = S(CAR.w), ch = S(CAR.h);
    const color = c.team === 0 ? "#3b82f6" : "#fb923c";
    const dark = c.team === 0 ? "#1d4ed8" : "#c2410c";
    ctx.save();
    ctx.translate(X(c.x), Y(c.y));
    ctx.rotate(-c.tilt * 0.12);
    // shadow
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath(); ctx.ellipse(0, ch * 0.9 + S(CAR.wheel), cw * 0.6, ch * 0.25, 0, 0, Math.PI * 2); ctx.fill();
    // wheels
    ctx.fillStyle = "#0b0e13";
    for (const wx of [-cw * 0.32, cw * 0.32]) {
      ctx.beginPath(); ctx.arc(wx, ch * 0.55 + S(CAR.wheel) * 0.6, S(CAR.wheel), 0, Math.PI * 2); ctx.fill();
    }
    // body
    const cgrad = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2);
    cgrad.addColorStop(0, color);
    cgrad.addColorStop(1, dark);
    ctx.fillStyle = cgrad;
    const r = ch * 0.35;
    ctx.beginPath();
    ctx.roundRect(-cw / 2, -ch / 2, cw, ch, r);
    ctx.fill();
    // cabin
    ctx.fillStyle = "rgba(10,18,30,0.85)";
    ctx.beginPath();
    ctx.roundRect(-cw * 0.18 + c.facing * cw * 0.06, -ch * 0.72, cw * 0.46, ch * 0.5, r * 0.6);
    ctx.fill();
    // headlight
    ctx.fillStyle = "#e8f4ff";
    ctx.beginPath(); ctx.arc(c.facing * cw * 0.42, -ch * 0.05, Math.max(1.5, ch * 0.12), 0, Math.PI * 2); ctx.fill();
    // boost flame
    if (c.boosting) {
      ctx.fillStyle = "rgba(253,186,116,0.9)";
      ctx.beginPath();
      ctx.moveTo(-c.facing * cw * 0.5, 0);
      ctx.lineTo(-c.facing * (cw * 0.5 + S(0.5) * (0.7 + Math.random() * 0.5)), ch * 0.12);
      ctx.lineTo(-c.facing * cw * 0.5, ch * 0.24);
      ctx.fill();
    }
    ctx.restore();
  }

  // sparks
  for (const s of g.sparks) {
    ctx.globalAlpha = Math.max(0, s.life * 2);
    ctx.fillStyle = s.color;
    const r2 = Math.max(1.5, S(0.09));
    ctx.fillRect(X(s.x) - r2 / 2, Y(s.y) - r2 / 2, r2, r2);
  }
  ctx.globalAlpha = 1;

  ctx.restore();

  /* ---- HUD ---- */
  ctx.textAlign = "center";
  ctx.font = `700 ${Math.max(16, S(0.9))}px Rajdhani, sans-serif`;
  ctx.fillStyle = "#7cc4ff";
  ctx.fillText(String(g.score[0]), cx - S(2.2), Math.max(30, S(3.2)));
  ctx.fillStyle = "#ffab5e";
  ctx.fillText(String(g.score[1]), cx + S(2.2), Math.max(30, S(3.2)));
  ctx.fillStyle = "#ffffff";
  const tsec = g.overtime ? 0 : Math.max(0, Math.ceil(g.time));
  ctx.fillText(g.overtime ? "OT" : `${Math.floor(tsec / 60)}:${String(tsec % 60).padStart(2, "0")}`, cx, Math.max(30, S(3.2)));

  if (g.phase === "kickoff") {
    ctx.font = `900 ${Math.max(40, S(3.4))}px Orbitron, sans-serif`;
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fillText(String(Math.ceil(g.phaseT)), cx, cy + S(2));
  } else if (g.phase === "goal") {
    ctx.font = `900 ${Math.max(40, S(3.2))}px Orbitron, sans-serif`;
    ctx.fillStyle = "#ffd54a";
    ctx.fillText("GOAL!", cx, cy + S(2));
  }
}

/* ---------------- component ---------------- */
export default function Sideswipe({ onExit, difficulty = "pro" }: SideswipeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<GS>(newGame());
  const inputRef = useRef<Input>({ left: false, right: false, jump: false, boost: false });
  const [result, setResult] = useState<{ winner: 0 | 1; score: [number, number] } | null>(null);
  const [isTouch] = useState(() => (typeof navigator !== "undefined" ? navigator.maxTouchPoints > 0 : false));

  const restart = () => {
    gameRef.current = newGame();
    setResult(null);
  };

  useEffect(() => {
    const diff = difficulty === "rookie" ? 0.25 : difficulty === "allstar" ? 0.85 : 0.5;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const STEP = 1 / 120;

    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      acc += dt;
      while (acc >= STEP) {
        step(gameRef.current, STEP, inputRef.current, diff);
        acc -= STEP;
      }
      const g = gameRef.current;
      if (g.phase === "over" && g.winner !== null) {
        const w = g.winner;
        const sc: [number, number] = [g.score[0], g.score[1]];
        setResult((prev) => prev ?? { winner: w, score: sc });
      }
      draw(ctx, g, canvas.clientWidth, canvas.clientHeight);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const keyMap: Record<string, keyof Input> = {
      ArrowLeft: "left", KeyA: "left",
      ArrowRight: "right", KeyD: "right",
      Space: "jump", ArrowUp: "jump", KeyW: "jump",
      ShiftLeft: "boost", ShiftRight: "boost",
    };
    const kd = (e: KeyboardEvent) => {
      const k = keyMap[e.code];
      if (k) { inputRef.current[k] = true; e.preventDefault(); }
    };
    const ku = (e: KeyboardEvent) => {
      const k = keyMap[e.code];
      if (k) { inputRef.current[k] = false; e.preventDefault(); }
    };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
    };
  }, [difficulty]);

  const hold = (k: keyof Input) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); inputRef.current[k] = true; },
    onPointerUp: () => { inputRef.current[k] = false; },
    onPointerLeave: () => { inputRef.current[k] = false; },
    onPointerCancel: () => { inputRef.current[k] = false; },
  });

  const btn = "select-none touch-none flex items-center justify-center rounded-full border font-display font-black text-[11px] tracking-wider active:scale-95 transition-transform";

  return (
    <div className="absolute inset-0 z-30 bg-[#05070c]">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* top-left exit */}
      <button
        onClick={onExit}
        className="absolute top-4 left-4 z-10 ol-cut-sm px-3 py-1.5 bg-black/50 border border-white/15 text-white/70 hover:text-white font-tech text-[9px] tracking-[0.25em] backdrop-blur-sm"
      >
        ESC · MENU
      </button>

      {/* mobile touch controls */}
      {isTouch && !result && (
        <>
          <div className="absolute bottom-6 left-5 flex gap-3">
            <button className={`${btn} w-16 h-16 bg-white/10 border-white/25 text-white/85`} {...hold("left")}>◀</button>
            <button className={`${btn} w-16 h-16 bg-white/10 border-white/25 text-white/85`} {...hold("right")}>▶</button>
          </div>
          <div className="absolute bottom-6 right-5 flex gap-3">
            <button className={`${btn} w-16 h-16 bg-amber-400/25 border-amber-300/50 text-amber-100`} {...hold("boost")}>BOOST</button>
            <button className={`${btn} w-20 h-20 bg-cyan-400/25 border-cyan-300/60 text-cyan-50`} {...hold("jump")}>JUMP</button>
          </div>
        </>
      )}

      {/* result overlay */}
      {result && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
          <div className="ol-plate ol-cut p-8 text-center">
            <div className={`font-display font-black text-3xl tracking-wide ${result.winner === 0 ? "text-sky-300" : "text-orange-300"}`}>
              {result.winner === 0 ? "BLUE WINS" : "ORANGE WINS"}
            </div>
            <div className="mt-2 font-tech text-lg text-white/80 tabular-nums">
              <span className="text-sky-400">{result.score[0]}</span>
              <span className="text-white/35 mx-2">—</span>
              <span className="text-orange-400">{result.score[1]}</span>
            </div>
            <div className="mt-6 flex items-center justify-center gap-3">
              <button onClick={restart} className="ol-cut-sm px-5 py-2.5 bg-gradient-to-r from-amber-400 to-yellow-300 text-[#241300] font-display text-[11px] font-black tracking-[0.2em] hover:brightness-110">
                REMATCH
              </button>
              <button onClick={onExit} className="ol-cut-sm px-5 py-2.5 bg-white/5 border border-white/15 text-white/70 hover:text-white font-display text-[11px] font-bold tracking-[0.2em]">
                MENU
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
