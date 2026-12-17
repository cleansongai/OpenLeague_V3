import { useCallback, useEffect, useRef, useState } from "react";
import { GameEngine, type EngineEvent, type MatchStats } from "./game/engine";
import { AudioSys } from "./game/audio";
import { loadSettings, saveSettings, type GameSettings, type GameMode } from "./settings";
import MainMenu from "./components/MainMenu";
import HUD from "./components/HUD";
import PauseMenu from "./components/PauseMenu";
import SettingsPanel from "./components/SettingsPanel";
import HelpPanel from "./components/HelpPanel";
import Garage from "./components/Garage";
import EndScreen from "./components/EndScreen";

const BOT_LABEL: Record<string, string> = { rookie: "RUSTY_WRENCH", pro: "GEARHEAD", allstar: "APEXVECTOR" };

interface GoalBanner {
  id: number;
  team: "blue" | "orange";
  scorer: string;
  blue: number;
  orange: number;
}

function VirtualStick({ onVec }: { onVec: (x: number, y: number) => void }) {
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const pointerId = useRef<number | null>(null);
  const onVecRef = useRef(onVec);
  onVecRef.current = onVec;
  const R = 44; // max knob travel (px)

  const apply = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // pinch-zoom safety: touch coordinates live in the visual viewport while
    // getBoundingClientRect is in the layout viewport - convert when zoomed
    let centerX = rect.left + rect.width / 2;
    let centerY = rect.top + rect.height / 2;
    const vv = window.visualViewport;
    if (vv && Math.abs(vv.scale - 1) > 0.01) {
      centerX = (centerX - vv.offsetLeft) * vv.scale;
      centerY = (centerY - vv.offsetTop) * vv.scale;
    }
    let dx = clientX - centerX;
    let dy = clientY - centerY;
    const d = Math.hypot(dx, dy) || 1;
    if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
    let nx = dx / R, ny = dy / R;
    if (Math.hypot(nx, ny) < 0.14) { nx = 0; ny = 0; } // deadzone
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(calc(-50% + ${nx * R}px), calc(-50% + ${ny * R}px))`;
    }
    onVecRef.current(nx, ny);
  };

  const release = () => {
    pointerId.current = null;
    if (knobRef.current) knobRef.current.style.transform = "translate(-50%, -50%)";
    onVecRef.current(0, 0);
  };

  // track the drag on the window: works in every mobile browser, no
  // pointer-capture quirks, keeps following the finger outside the base.
  // Touch events are handled too - some mobile browsers deliver only one
  // event family reliably, and a drag must never freeze in place.
  useEffect(() => {
    const move = (e: PointerEvent) => { if (pointerId.current === e.pointerId) apply(e.clientX, e.clientY); };
    const up = (e: PointerEvent) => { if (pointerId.current === e.pointerId) release(); };
    const tmove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (t && pointerId.current !== null) { e.preventDefault(); apply(t.clientX, t.clientY); }
    };
    const tend = () => { if (pointerId.current !== null) release(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("touchmove", tmove, { passive: false });
    window.addEventListener("touchend", tend);
    window.addEventListener("touchcancel", tend);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("touchmove", tmove);
      window.removeEventListener("touchend", tend);
      window.removeEventListener("touchcancel", tend);
    };
  }, []);

  return (
    <div
      ref={baseRef}
      role="slider"
      aria-label="Move stick"
      aria-valuemin={-1}
      aria-valuemax={1}
      aria-valuenow={0}
      className="relative w-36 h-36 rounded-full bg-white/10 border border-white/25 touch-none select-none backdrop-blur-sm"
      onPointerDown={(e) => { e.preventDefault(); pointerId.current = e.pointerId; apply(e.clientX, e.clientY); }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (t) { e.preventDefault(); if (pointerId.current === null) pointerId.current = -1; apply(t.clientX, t.clientY); }
      }}
    >
      <div className="absolute inset-4 rounded-full border border-white/10" />
      <div
        ref={knobRef}
        className="absolute left-1/2 top-1/2 w-14 h-14 rounded-full bg-white/30 border border-white/45 shadow-[0_0_18px_rgba(255,255,255,0.25)]"
        style={{ transform: "translate(-50%, -50%)" }}
      />
    </div>
  );
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const audioRef = useRef<AudioSys | null>(null);
  const settingsRef = useRef<GameSettings>(loadSettings());
  const toastId = useRef(0);
  const goalId = useRef(0);

  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [screen, setScreen] = useState<"menu" | "match">("menu");
  const [mode, setMode] = useState<GameMode>("1v1");
  const [paused, setPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [garageOpen, setGarageOpen] = useState(false);
  const [settingsContext, setSettingsContext] = useState<"menu" | "pause">("menu");
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [countdown, setCountdown] = useState<{ n: number; id: number } | null>(null);
  const [goFlash, setGoFlash] = useState(false);
  const [goalBanner, setGoalBanner] = useState<GoalBanner | null>(null);
  const [endResult, setEndResult] = useState<{ won: boolean; draw: boolean; blue: number; orange: number; stats: MatchStats } | null>(null);
  const [ballCam, setBallCam] = useState(true);
  const [tabHeld, setTabHeld] = useState(false);
  const [isTouch] = useState(() => {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("touch")) return true;
    return typeof navigator !== "undefined" ? navigator.maxTouchPoints > 0 : false;
  });

  const touchHold = useCallback((patch: { throttle?: number; steer?: number; jump?: boolean; boost?: boolean }) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); (window as unknown as { OpenLeague?: { setTouchControls: (t: object) => void } }).OpenLeague?.setTouchControls(patch); },
    onPointerUp: () => { (window as unknown as { OpenLeague?: { setTouchControls: (t: object) => void } }).OpenLeague?.setTouchControls(Object.fromEntries(Object.keys(patch).map((k) => [k, typeof (patch as Record<string, unknown>)[k] === "number" ? 0 : false]))); },
    onPointerLeave: () => { (window as unknown as { OpenLeague?: { setTouchControls: (t: object) => void } }).OpenLeague?.setTouchControls(Object.fromEntries(Object.keys(patch).map((k) => [k, typeof (patch as Record<string, unknown>)[k] === "number" ? 0 : false]))); },
    onPointerCancel: () => { (window as unknown as { OpenLeague?: { setTouchControls: (t: object) => void } }).OpenLeague?.setTouchControls(Object.fromEntries(Object.keys(patch).map((k) => [k, typeof (patch as Record<string, unknown>)[k] === "number" ? 0 : false]))); },
  }), []);

  const addToast = useCallback((text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2100);
  }, []);

  const updateSettings = useCallback((patch: Partial<GameSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      settingsRef.current = next;
      return next;
    });
  }, []);

  // ---------- engine boot ----------
  useEffect(() => {
    if (!canvasRef.current) return;
    const audio = new AudioSys();
    audioRef.current = audio;
    audio.setVolume(settingsRef.current.volume);
    audio.setMuted(settingsRef.current.muted);
    const engine = new GameEngine(canvasRef.current, settingsRef, audio, (evt: EngineEvent) => {
      switch (evt.type) {
        case "countdown":
          setCountdown({ n: evt.value, id: Date.now() });
          setGoFlash(false);
          break;
        case "go":
          setCountdown(null);
          setGoFlash(true);
          window.setTimeout(() => setGoFlash(false), 750);
          break;
        case "goal": {
          const h = engineRef.current?.hud;
          setGoalBanner({ id: ++goalId.current, team: evt.team, scorer: evt.scorer, blue: h?.blue ?? 0, orange: h?.orange ?? 0 });
          window.setTimeout(() => setGoalBanner((g) => (g && g.id === goalId.current ? null : g)), 3600);
          break;
        }
        case "overtime":
          addToast("OVERTIME — NEXT GOAL TAKES IT ALL");
          break;
        case "matchEnd":
          setEndResult({ won: evt.won, draw: evt.draw, blue: evt.blue, orange: evt.orange, stats: evt.stats });
          setTabHeld(false);
          break;
        case "toast":
          addToast(evt.text);
          break;
        case "ballcam":
          setBallCam(evt.on);
          addToast(evt.on ? "BALL CAM · ON" : "CAR CAM · ON");
          break;
        case "hitboxes":
          updateSettings({ showHitboxes: evt.on });
          addToast(evt.on ? "HITBOX & WHEEL RAYS · ON" : "HITBOX & WHEEL RAYS · OFF");
          break;
        case "autoPause":
          setPaused(true);
          audioRef.current?.setCrowdLevel(0.015);
          break;
        default:
          break;
      }
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [addToast, updateSettings]);

  // ---------- live settings sync (volume/mute) ----------
  useEffect(() => {
    audioRef.current?.setVolume(settings.volume);
    audioRef.current?.setMuted(settings.muted);
  }, [settings.volume, settings.muted]);

  const launchMatch = useCallback((modeOverride?: GameMode) => {
    const engine = engineRef.current;
    if (!engine) return;
    const m: GameMode = typeof modeOverride === "string" ? modeOverride : mode;
    audioRef.current?.unlock();
    engine.setSideswipe(m === "sideswipe");
    engine.startMatch(m);
    setScreen("match");
    setEndResult(null);
    setPaused(false);
    engine.setPaused(false);
    addToast(m === "freeplay" ? "FREE PLAY — GO BLOW OFF SOME STEAM" : "MATCH START — GAME ON");
  }, [mode, addToast]);

  const quitToMenu = useCallback(() => {
    const engine = engineRef.current;
    if (engine) {
      engine.setPaused(false);
      engine.toAttract();
    }
    setScreen("menu");
    setPaused(false);
    setEndResult(null);
    setGoalBanner(null);
    setCountdown(null);
  }, []);

  const togglePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setPaused((p) => {
      const next = !p;
      engine.setPaused(next);
      return next;
    });
  }, []);

  // ---------- keyboard routing ----------
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Tab") { e.preventDefault(); if (screen === "match") setTabHeld(true); return; }
      if (e.code === "Escape") {
        if (garageOpen) { setGarageOpen(false); return; }
        if (helpOpen) { setHelpOpen(false); return; }
        if (settingsOpen) { setSettingsOpen(false); return; }
        if (screen === "match" && !endResult) togglePause();
        return;
      }
      if (e.code === "Enter" && screen === "menu" && !settingsOpen && !helpOpen && !garageOpen) {
        launchMatch();
      }
    };
    const up = (e: KeyboardEvent) => { if (e.code === "Tab") setTabHeld(false); };
    const blur = () => setTabHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [screen, helpOpen, settingsOpen, garageOpen, endResult, togglePause, launchMatch]);

  const orangeLabel = mode === "freeplay" ? "OPEN NET" : mode === "2v2" ? "RIVAL DUO" : BOT_LABEL[settings.difficulty] ?? "RIVAL";
  const blueLabel = mode === "2v2" ? "YOU + WINGMAN" : "YOU";
  const difficultyLabel = settings.difficulty === "allstar" ? "ALL-STAR" : settings.difficulty.toUpperCase();
  const modeLabel = mode === "freeplay" ? "FREE PLAY" : mode === "sideswipe" ? "SIDESWIPE" : mode === "1v1" ? "1V1 EXHIBITION" : "2V2 EXHIBITION";

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#05070c] text-white">
      {/* 3D canvas — always live behind everything */}
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full outline-none" />

      {/* menu atmosphere overlays */}
      {screen === "menu" && <div className="absolute inset-0 menu-vignette pointer-events-none z-10" />}
      {screen === "menu" && <div className="absolute inset-0 scanlines pointer-events-none z-10" />}

      {/* ===== in-match HUD ===== */}
      {screen === "match" && (
        <HUD
          engineRef={engineRef}
          mode={modeLabel}
          difficultyLabel={difficultyLabel}
          ballCam={ballCam}
          hitboxes={settings.showHitboxes}
          muted={settings.muted}
          showScoreboard={tabHeld}
          blueLabel={blueLabel}
          orangeLabel={orangeLabel}
          onToggleMute={() => updateSettings({ muted: !settings.muted })}
          onToggleBallCam={() => engineRef.current?.toggleBallCam()}
          onToggleHitboxes={() => engineRef.current?.toggleHitboxes()}
          onPause={togglePause}
          compact={isTouch}
        />
      )}

      {/* ===== kickoff countdown ===== */}
      {screen === "match" && countdown && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none">
          <div className="font-tech text-[10px] md:text-[11px] tracking-[0.5em] text-cyan-300/80 mb-2 animate-fade-in">KICKOFF</div>
          <div key={countdown.id} className="animate-countdown font-display font-black text-[9rem] md:text-[12rem] leading-none text-transparent bg-clip-text bg-gradient-to-b from-white via-cyan-200 to-sky-500 drop-shadow-[0_0_60px_rgba(34,211,238,0.45)]">
            {countdown.n}
          </div>
        </div>
      )}
      {screen === "match" && goFlash && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <div className="animate-countdown font-display font-black italic text-[8rem] md:text-[11rem] leading-none text-transparent bg-clip-text bg-gradient-to-b from-yellow-100 via-amber-400 to-orange-600 drop-shadow-[0_0_70px_rgba(251,191,36,0.5)]">GO!</div>
        </div>
      )}

      {/* ===== GOAL banner ===== */}
      {screen === "match" && goalBanner && (
        <div key={goalBanner.id} className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none">
          <div className="animate-goal-burst flex flex-col items-center">
            <div className={`font-tech text-[9px] md:text-[11px] tracking-[0.55em] mb-1 ${goalBanner.team === "blue" ? "text-sky-300" : "text-orange-400"}`}>
              {goalBanner.team === "blue" ? "◤ BLUE SCORES ◢" : "◤ ORANGE SCORES ◢"}
            </div>
            <h1 className="goal-sheen-text font-display font-black italic text-[7.5rem] md:text-[11rem] leading-[0.9] drop-shadow-[0_18px_50px_rgba(0,0,0,0.75)]">GOAL!</h1>
            <div className="mt-2 flex items-center gap-4 bg-black/55 border border-white/15 backdrop-blur-sm px-6 py-2 ol-cut-sm">
              <span className="font-display text-[11px] md:text-xs tracking-[0.2em] text-white/90">{goalBanner.scorer}</span>
              <span className="font-display font-black text-xl md:text-2xl text-white tabular-nums">
                <span className="text-sky-400">{goalBanner.blue}</span>
                <span className="text-white/40 mx-2">—</span>
                <span className="text-orange-400">{goalBanner.orange}</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ===== toasts ===== */}
      <div className="absolute bottom-40 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 pointer-events-none">
        {toasts.map((t) => (
          <div key={t.id} className="animate-toast-up bg-black/70 border border-cyan-300/30 backdrop-blur-md px-4 py-1.5 ol-cut-sm">
            <span className="font-tech text-[9px] md:text-[10px] tracking-[0.28em] text-cyan-100">{t.text}</span>
          </div>
        ))}
      </div>

      {/* ===== main menu ===== */}
      {screen === "menu" && (
        <MainMenu
          mode={mode}
          onSelectMode={setMode}
          settings={settings}
          onUpdateSettings={updateSettings}
          onLaunch={launchMatch}
          onOpenHelp={() => setHelpOpen(true)}
          onOpenGarage={() => setGarageOpen(true)}
          onOpenSettings={() => { setSettingsContext("menu"); setSettingsOpen(true); }}
        />
      )}

      {/* ===== touch controls (phones) ===== */}
      {screen === "match" && isTouch && !paused && !endResult && (
        <div className="absolute inset-x-0 bottom-5 z-30 flex items-end justify-between px-4 select-none pointer-events-none">
          <div className="pointer-events-auto">
            <VirtualStick
              onVec={(x, y) => {
                const ol = (window as unknown as { OpenLeague?: { setTouchControls: (t: object) => void } }).OpenLeague;
                ol?.setTouchControls(mode === "sideswipe" ? { throttle: x, pitch: y } : { steer: x, pitch: y });
              }}
            />
          </div>
          <div className="flex gap-2 pointer-events-auto touch-none">
            <button {...touchHold({ boost: true })} className="w-16 h-16 rounded-full bg-amber-400/25 border border-amber-300/50 text-amber-100 font-display font-black text-[10px] active:scale-95">BOOST</button>
            <button {...touchHold({ jump: true })} className="w-20 h-20 rounded-full bg-cyan-400/25 border border-cyan-300/60 text-cyan-50 font-display font-black text-[11px] active:scale-95">JUMP</button>
          </div>
        </div>
      )}

      {/* ===== pause ===== */}
      {screen === "match" && paused && !settingsOpen && !helpOpen && !endResult && (
        <PauseMenu
          onResume={togglePause}
          onRestart={() => { engineRef.current?.startMatch(mode); setPaused(false); engineRef.current?.setPaused(false); setEndResult(null); }}
          onSettings={() => { setSettingsContext("pause"); setSettingsOpen(true); }}
          onHelp={() => setHelpOpen(true)}
          onQuit={quitToMenu}
        />
      )}

      {/* ===== end screen ===== */}
      {screen === "match" && endResult && (
        <EndScreen
          result={endResult}
          modeLabel={modeLabel}
          onRematch={() => { engineRef.current?.startMatch(mode); setEndResult(null); setPaused(false); engineRef.current?.setPaused(false); }}
          onMainMenu={quitToMenu}
        />
      )}

      {/* ===== modal panels ===== */}
      {settingsOpen && (
        <SettingsPanel
          settings={settings}
          onUpdate={updateSettings}
          onClose={() => { setSettingsOpen(false); audioRef.current?.uiClick(); }}
          contextLabel={settingsContext === "menu" ? "CAMERA · AUDIO · FEEL" : "TUNING MID-MATCH"}
        />
      )}
      {helpOpen && <HelpPanel onClose={() => setHelpOpen(false)} />}
      {garageOpen && (
        <Garage
          settings={settings}
          onUpdate={updateSettings}
          onClose={() => setGarageOpen(false)}
          onTestDrive={(preset) => {
            updateSettings({ carPreset: preset });
            setGarageOpen(false);
            setMode("freeplay");
            launchMatch("freeplay");
          }}
        />
      )}
    </div>
  );
}
