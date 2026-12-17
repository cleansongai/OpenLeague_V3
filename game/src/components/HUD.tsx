import { useEffect, useRef, useState } from "react";
import { Flame, Volume2, VolumeX, Crosshair, Pause, Gauge, Wind, Box } from "lucide-react";
import type { GameEngine } from "../game/engine";

interface HUDProps {
  engineRef: React.RefObject<GameEngine | null>;
  mode: string;
  difficultyLabel: string;
  ballCam: boolean;
  hitboxes: boolean;
  muted: boolean;
  showScoreboard: boolean;
  blueLabel: string;
  orangeLabel: string;
  onToggleMute: () => void;
  onToggleBallCam: () => void;
  onToggleHitboxes: () => void;
  onPause: () => void;
  /** Touch device: drop keyboard hints and corner gauges (buttons replace them). */
  compact?: boolean;
}

const GAUGE_R = 52;
const GAUGE_C = 2 * Math.PI * GAUGE_R;

export default function HUD({
  engineRef, mode, difficultyLabel, ballCam, hitboxes, muted, showScoreboard,
  blueLabel, orangeLabel, onToggleMute, onToggleBallCam, onToggleHitboxes, onPause, compact = false,
}: HUDProps) {
  const boostArcRef = useRef<SVGCircleElement>(null);
  const boostNumRef = useRef<HTMLDivElement>(null);
  const boostWrapRef = useRef<HTMLDivElement>(null);
  const speedRef = useRef<HTMLDivElement>(null);
  const speedUuRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLDivElement>(null);
  const otRef = useRef<HTMLDivElement>(null);
  const supRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<HTMLDivElement>(null);
  const flipTextRef = useRef<HTMLSpanElement>(null);
  const debugRef = useRef<HTMLDivElement>(null);
  const [snap, setSnap] = useState({ blue: 0, orange: 0, overtime: false, zeroSecond: false, freeplay: mode === "FREE PLAY" });
  const prev = useRef({ blue: 0, orange: 0 });
  const [bluePop, setBluePop] = useState(0);
  const [orangePop, setOrangePop] = useState(0);

  // 60fps direct DOM sync (zero React re-renders)
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const eng = engineRef.current;
      if (!eng) return;
      const h = eng.hud;
      const boost = Math.round(h.boost);
      if (boostArcRef.current) {
        boostArcRef.current.style.strokeDashoffset = String(GAUGE_C * (1 - boost / 100));
        boostArcRef.current.style.stroke = boost >= 99 ? "#fde047" : boost <= 20 ? "#f97316" : "#fbbf24";
      }
      if (boostNumRef.current) {
        boostNumRef.current.textContent = String(boost);
        boostNumRef.current.style.color = boost >= 99 ? "#fde047" : boost <= 20 ? "#fb923c" : "#fef3c7";
      }
      if (boostWrapRef.current) boostWrapRef.current.classList.toggle("animate-pulse-full", boost >= 99);
      if (speedRef.current) speedRef.current.textContent = `${Math.round(h.speedKmh)}`;
      if (speedUuRef.current) speedUuRef.current.textContent = `${Math.round(h.speedUu)} UU/S`;
      if (clockRef.current) {
        const t = Math.max(0, h.timeLeft);
        const mm = Math.floor(t / 60);
        const ss = Math.floor(t % 60);
        clockRef.current.textContent = h.mode === "freeplay" ? "--:--" : h.overtime ? "+OT" : `${mm}:${ss.toString().padStart(2, "0")}`;
        clockRef.current.style.color = h.overtime || h.zeroSecond ? "#fda4af" : t <= 10 && h.mode !== "freeplay" ? "#fca5a5" : "#f8fafc";
      }
      if (otRef.current) {
        otRef.current.style.opacity = h.overtime || h.zeroSecond ? "1" : "0";
      }
      if (supRef.current) supRef.current.style.opacity = h.supersonic ? "1" : "0";
      if (flipRef.current && flipTextRef.current) {
        const st = h.flipState;
        const show = st === "reset" || st === "ready" || st === "none";
        flipRef.current.style.opacity = show ? "1" : "0";
        if (st === "reset") {
          flipRef.current.style.borderColor = "rgba(16,185,129,0.7)";
          flipRef.current.style.background = "rgba(16,185,129,0.18)";
          flipTextRef.current.style.color = "#6ee7b7";
          flipTextRef.current.textContent = "FLIP RESET · ∞";
        } else if (st === "ready") {
          flipRef.current.style.borderColor = "rgba(34,211,238,0.45)";
          flipRef.current.style.background = "rgba(34,211,238,0.12)";
          flipTextRef.current.style.color = "#67e8f9";
          flipTextRef.current.textContent = "FLIP READY";
        } else if (st === "none") {
          flipRef.current.style.borderColor = "rgba(148,163,184,0.25)";
          flipRef.current.style.background = "rgba(15,23,42,0.5)";
          flipTextRef.current.style.color = "#94a3b8";
          flipTextRef.current.textContent = "NO FLIP";
        }
      }
      if (debugRef.current) {
        debugRef.current.style.display = h.hitboxes ? "block" : "none";
        if (h.hitboxes) {
          debugRef.current.textContent =
            `TICK ${h.tick} · 120HZ · WHEELS ${h.wheelsOnGround}/4 · Z ${Math.round(h.carHeightUu)}uu · BALL ${Math.round(h.ballSpeedKmh)}km/h Z ${Math.round(h.ballHeightUu)}uu`;
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engineRef]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const h = eng.hud;
      if (h.blue !== prev.current.blue) { prev.current.blue = h.blue; setBluePop((v) => v + 1); }
      if (h.orange !== prev.current.orange) { prev.current.orange = h.orange; setOrangePop((v) => v + 1); }
      setSnap((s) => {
        const next = { blue: h.blue, orange: h.orange, overtime: h.overtime, zeroSecond: h.zeroSecond, freeplay: h.mode === "freeplay" };
        return s.blue === next.blue && s.orange === next.orange && s.overtime === next.overtime && s.zeroSecond === next.zeroSecond && s.freeplay === next.freeplay ? s : next;
      });
    }, 120);
    return () => window.clearInterval(id);
  }, [engineRef]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 font-tech">
      {/* ===== top-center score bug ===== */}
      <div className={`absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center ${compact ? "scale-[0.82] origin-top" : ""}`}>
        <div className="flex items-stretch ol-cut-sm overflow-hidden border border-white/15 shadow-[0_10px_40px_rgba(0,0,0,0.55)] backdrop-blur-md">
          <div className="flex items-center gap-2 bg-gradient-to-b from-sky-500/85 to-blue-700/85 pl-3 pr-4 py-1.5 min-w-[92px] justify-end">
            <span className="font-display text-[10px] md:text-[11px] font-bold tracking-[0.14em] text-white/95 truncate max-w-[110px]">{blueLabel}</span>
          </div>
          <div className="flex items-center gap-3 bg-[#070b12]/92 px-4 py-1.5">
            <span key={bluePop} className="animate-score-pop font-display text-2xl md:text-3xl font-black text-sky-300 inline-block min-w-[30px] text-center">{snap.blue}</span>
            <div className="flex flex-col items-center leading-none">
              <div ref={clockRef} className="text-base md:text-xl font-semibold text-slate-50 tabular-nums">5:00</div>
              <div className="text-[7px] tracking-[0.3em] text-white/35 mt-0.5">{snap.freeplay ? "FREE PLAY · 120HZ" : `${mode} · ${difficultyLabel}`}</div>
            </div>
            <span key={orangePop} className="animate-score-pop font-display text-2xl md:text-3xl font-black text-orange-400 inline-block min-w-[30px] text-center">{snap.orange}</span>
          </div>
          <div className="flex items-center gap-2 bg-gradient-to-b from-orange-500/85 to-orange-800/85 pl-4 pr-3 py-1.5 min-w-[92px]">
            <span className="font-display text-[10px] md:text-[11px] font-bold tracking-[0.14em] text-white/95 truncate max-w-[110px]">{orangeLabel}</span>
          </div>
        </div>
        <div ref={otRef} style={{ opacity: 0 }} className="mt-1.5 px-3 py-0.5 bg-rose-500/90 border border-rose-300/50 ol-cut-sm transition-opacity duration-200">
          <span className="font-display text-[10px] font-black tracking-[0.3em] text-white animate-blink-soft">
            {snap.overtime ? "OVERTIME · GOLDEN GOAL" : "0:00 · KEEP IT UP"}
          </span>
        </div>
        <div ref={debugRef} style={{ display: "none" }} className="mt-1.5 px-3 py-1 bg-black/70 border border-emerald-400/35 text-[9.5px] tracking-[0.16em] text-emerald-200 ol-cut-sm tabular-nums" />
      </div>

      {/* ===== top-right utility buttons ===== */}
      <div className="absolute top-3 right-3 md:top-4 md:right-4 flex gap-2 pointer-events-auto">
        <button onClick={onToggleHitboxes} title="Hitboxes & Wheel Rays (H)" className={`p-2 border backdrop-blur-md transition-all ${hitboxes ? "bg-emerald-400/20 border-emerald-300/50 text-emerald-200" : "bg-black/40 border-white/15 text-white/60 hover:text-white"} ol-cut-sm`}>
          <Box size={17} />
        </button>
        <button onClick={onToggleBallCam} title="Ball Cam (SPACE / F)" className={`p-2 border backdrop-blur-md transition-all ${ballCam ? "bg-cyan-400/20 border-cyan-300/50 text-cyan-200" : "bg-black/40 border-white/15 text-white/60 hover:text-white"} ol-cut-sm`}>
          <Crosshair size={17} />
        </button>
        <button onClick={onToggleMute} title="Mute" className="p-2 bg-black/40 border border-white/15 text-white/60 hover:text-white backdrop-blur-md transition-all ol-cut-sm">
          {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
        <button onClick={onPause} title="Pause (Esc)" className="p-2 bg-black/40 border border-white/15 text-white/60 hover:text-white backdrop-blur-md transition-all ol-cut-sm">
          <Pause size={17} />
        </button>
      </div>

      {/* ===== top-left: supersonic & flip indicator ===== */}
      <div className="absolute top-4 left-4 flex flex-col gap-1.5">
        <div ref={supRef} style={{ opacity: 0 }} className="flex items-center gap-2 px-3 py-1.5 bg-amber-400/15 border border-amber-300/40 ol-cut-sm backdrop-blur-md transition-opacity duration-150">
          <Wind size={15} className="text-amber-300 animate-sup-flash" />
          <span className="font-display text-[10px] font-black tracking-[0.34em] text-amber-300 animate-sup-flash">SUPERSONIC</span>
        </div>
        <div ref={flipRef} style={{ opacity: 0 }} className="px-3 py-1 border ol-cut-sm backdrop-blur-md transition-opacity duration-100">
          <span ref={flipTextRef} className="font-display text-[9.5px] font-black tracking-[0.26em]">FLIP READY</span>
        </div>
      </div>

      {/* ===== bottom-left: speed (desktop only - touch buttons live here) ===== */}
      {!compact && <div className="absolute bottom-6 left-5 md:bottom-8 md:left-8 flex flex-col items-start">
        <div className="flex items-center gap-2 text-white/40">
          <Gauge size={13} />
          <span className="text-[9px] tracking-[0.35em]">SPEED</span>
        </div>
        <div className="flex items-baseline gap-1.5 -mt-0.5">
          <div ref={speedRef} className="font-display text-4xl md:text-5xl font-black text-slate-100 tabular-nums drop-shadow-[0_2px_12px_rgba(0,0,0,0.7)]">0</div>
          <span className="text-[10px] tracking-[0.25em] text-white/45">KM/H</span>
        </div>
        <div ref={speedUuRef} className="text-[9px] tracking-[0.22em] text-cyan-200/45 tabular-nums -mt-0.5">0 UU/S</div>
      </div>}

      {/* ===== bottom-right: boost gauge (desktop only) ===== */}
      {!compact && <div className="absolute bottom-4 right-4 md:bottom-6 md:right-7 flex flex-col items-center">
        <div ref={boostWrapRef} className="relative w-[132px] h-[132px] md:w-[148px] md:h-[148px] rounded-full">
          <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
            <circle cx="70" cy="70" r={GAUGE_R} fill="rgba(7,10,17,0.82)" stroke="rgba(255,255,255,0.09)" strokeWidth="11" />
            <circle
              ref={boostArcRef}
              cx="70" cy="70" r={GAUGE_R} fill="none"
              stroke="#fbbf24" strokeWidth="11" strokeLinecap="round"
              strokeDasharray={GAUGE_C}
              strokeDashoffset={GAUGE_C * 0.67}
              style={{ transition: "stroke 0.2s", filter: "drop-shadow(0 0 8px rgba(251,191,36,0.55))" }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <Flame size={22} className="text-amber-400 -mb-1 drop-shadow-[0_0_8px_rgba(251,146,60,0.8)]" fill="#f97316" strokeWidth={1.6} />
            <div ref={boostNumRef} className="font-display text-4xl md:text-[42px] font-black text-amber-100 tabular-nums leading-none">33</div>
            <div className="text-[8px] tracking-[0.4em] text-amber-200/50 mt-0.5">BOOST</div>
          </div>
        </div>
        <div className="mt-1.5 text-[8px] md:text-[9px] tracking-[0.3em] text-white/35">LMB · FLAME ON</div>
      </div>}

      {/* ===== bottom-center hint ===== */}
      <div className={`absolute bottom-6 left-1/2 -translate-x-1/2 ${compact ? "hidden" : "hidden md:flex"} items-center gap-3 opacity-70`}>
        <span className="flex items-center gap-1.5 text-[9px] tracking-[0.26em] text-white/55">
          <Crosshair size={12} className="text-cyan-300" /> {ballCam ? "BALL CAM" : "CAR CAM"} (SPACE)
        </span>
        <span className="text-white/20">·</span>
        <span className="text-[9px] tracking-[0.24em] text-white/45">
          {snap.freeplay ? "1–7 SETUPS · R RESET · H HITBOX" : "V REAR · H HITBOX"}
        </span>
      </div>

      {/* ===== scoreboard overlay (hold TAB) ===== */}
      {showScoreboard && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 ol-plate ol-cut-sm px-8 py-5 min-w-[420px] animate-fade-in">
          <div className="text-center font-display text-[10px] tracking-[0.4em] text-amber-300/90 mb-3">SCOREBOARD</div>
          <div className="grid grid-cols-[1fr_auto_1fr] gap-y-1.5 items-center text-sm">
            <div className="text-sky-300 font-semibold text-right pr-4">{blueLabel}</div>
            <div className="font-display font-black text-2xl text-white px-3">{snap.blue}</div>
            <div className="text-white/40 text-[10px]">BLUE TEAM</div>
            <div className="text-orange-300 font-semibold text-right pr-4">{orangeLabel}</div>
            <div className="font-display font-black text-2xl text-white px-3">{snap.orange}</div>
            <div className="text-white/40 text-[10px]">ORANGE TEAM</div>
          </div>
          <div className="mt-3 pt-2 border-t border-white/10 text-center text-[8.5px] tracking-[0.26em] text-white/30">
            ROCKETSIM 2.2.1 + PR #86 · BULLET 3.24 WASM · 120HZ
          </div>
        </div>
      )}
    </div>
  );
}
