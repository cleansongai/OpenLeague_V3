import { Camera, Volume2, VolumeX, RotateCcw, X, SlidersHorizontal, Gamepad2, Car, Keyboard, Mouse } from "lucide-react";
import { useEffect, useState } from "react";
import type { GameSettings } from "../settings";
import { DEFAULT_SETTINGS } from "../settings";
import { CAR_PRESETS } from "../game/physics/constants";
import {
  loadBindings, saveBindings, resetBindings, prettyCode,
  ACTION_LABELS, type Bindings, type ActionId,
} from "../game/bindings";

function BindingsEditor() {
  const [bindings, setBindings] = useState<Bindings>(() => structuredClone(loadBindings()));
  const [listening, setListening] = useState<{ action: ActionId; slot: number } | null>(null);

  useEffect(() => {
    if (!listening) return;
    const commit = (code: string) => {
      setBindings((prev) => {
        const next = structuredClone(prev);
        // take the code away from any other action that holds it
        for (const id of Object.keys(next) as ActionId[]) {
          next[id] = next[id].filter((c) => c !== code);
        }
        next[listening.action][listening.slot] = code;
        saveBindings(next);
        return next;
      });
      setListening(null);
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") setListening(null);
      else if (e.key === "Backspace" || e.key === "Delete") {
        setBindings((prev) => {
          const next = structuredClone(prev);
          next[listening.action][listening.slot] = "";
          saveBindings(next);
          return next;
        });
        setListening(null);
      } else {
        commit(e.code);
      }
    };
    const onMouse = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      commit("Mouse" + e.button);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onMouse, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onMouse, true);
    };
  }, [listening]);

  const setSlot = (action: ActionId, slot: number) => setListening({ action, slot });

  return (
    <div className="mt-3 border border-sky-300/15 bg-sky-400/[0.04] ol-cut-sm p-3">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <Keyboard size={12} className="text-sky-300" />
          <span className="font-tech text-[8.5px] tracking-[0.3em] text-sky-200/70">KEYBOARD & MOUSE — CLICK A KEY TO REBIND</span>
        </div>
        <button
          onClick={() => setBindings(resetBindings())}
          className="flex items-center gap-1 text-[9px] font-tech tracking-[0.15em] text-white/40 hover:text-sky-300 transition-colors"
        >
          <RotateCcw size={10} /> RL DEFAULTS
        </button>
      </div>
      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1">
        {ACTION_LABELS.map(([action, label]) => (
          <div key={action} className="flex items-center gap-2">
            <div className="flex-1 min-w-0 text-[9.5px] font-semibold text-white/60 truncate">{label}</div>
            {[0, 1].map((slot) => {
              const code = bindings[action][slot] ?? "";
              const isListening = listening?.action === action && listening.slot === slot;
              const needsSecondClick = slot === 1 && !code && !isListening;
              return (
                <button
                  key={slot}
                  onClick={() => setSlot(action, slot)}
                  className={`min-w-[52px] px-1.5 py-0.5 ol-cut-sm font-tech text-[9px] font-bold tracking-wider border transition-all ${
                    isListening
                      ? "bg-amber-400 text-[#241300] border-amber-200 animate-pulse"
                      : code
                        ? "bg-white/8 text-sky-100/90 border-white/15 hover:border-sky-300/60"
                        : "bg-transparent text-white/25 border-white/10 hover:text-white/50"
                  }`}
                  title={needsSecondClick ? "Add a second key" : "Click to rebind · Esc cancel · Del clear"}
                >
                  {isListening ? "PRESS…" : code ? prettyCode(code) : "—"}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[8px] font-tech tracking-[0.15em] text-white/30">
        <Mouse size={10} /> ESC CANCELS · DEL CLEARS · DUPLICATES MOVE AUTOMATICALLY
      </div>
    </div>
  );
}

interface SettingsPanelProps {
  settings: GameSettings;
  onUpdate: (p: Partial<GameSettings>) => void;
  onClose: () => void;
  contextLabel?: string;
}

function Row({ label, value, min, max, step, onChange, format }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; format?: (v: number) => string;
}) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <div className="flex items-center gap-3">
      <div className="w-36 md:w-40 shrink-0">
        <div className="text-[10px] md:text-[11px] font-semibold text-white/75 leading-tight">{label}</div>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="ol-range flex-1"
        style={{ "--fill": `${pct}%` } as React.CSSProperties}
      />
      <div className="w-14 text-right font-tech text-[11px] text-amber-200/90 tabular-nums">{format ? format(value) : value}</div>
    </div>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)} className="flex items-center gap-3 w-full text-left group">
      <div className="w-36 md:w-40 shrink-0">
        <div className="text-[10px] md:text-[11px] font-semibold text-white/75 leading-tight group-hover:text-white">{label}</div>
        {hint && <div className="text-[8.5px] text-white/35">{hint}</div>}
      </div>
      <div className={`w-11 h-6 rounded-full border transition-all duration-200 flex items-center px-0.5 ${value ? "bg-amber-400/80 border-amber-300" : "bg-white/10 border-white/15"}`}>
        <div className={`w-[18px] h-[18px] rounded-sm bg-[#0d1420] shadow transition-transform duration-200 ${value ? "translate-x-[18px]" : "translate-x-0"}`} />
      </div>
      <span className="font-tech text-[10px] text-white/50">{value ? "ON" : "OFF"}</span>
    </button>
  );
}

export default function SettingsPanel({ settings, onUpdate, onClose, contextLabel }: SettingsPanelProps) {
  const pctVol = Math.round(settings.volume * 100);
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-[3px] animate-fade-in p-4" onClick={onClose}>
      <div className="ol-plate ol-cut w-full max-w-2xl max-h-[92vh] overflow-y-auto ol-scroll p-5 md:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-400/15 border border-amber-300/30 ol-cut-sm">
              <SlidersHorizontal size={18} className="text-amber-300" />
            </div>
            <div>
              <h2 className="font-display font-black text-lg md:text-xl text-white tracking-wide">SETTINGS & PHYSICS LAB</h2>
              <p className="font-tech text-[8px] tracking-[0.3em] text-white/35">{contextLabel ?? "EXACT ROCKET LEAGUE UNITS · ROCKETSIM + BULLET 3.24"}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-white/50 hover:text-white hover:bg-white/10 border border-transparent hover:border-white/15 transition-all ol-cut-sm">
            <X size={19} />
          </button>
        </div>

        {/* CAR & HITBOX */}
        <div className="mb-4">
          <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-white/10">
            <Car size={13} className="text-emerald-300" />
            <span className="font-tech text-[9px] tracking-[0.35em] text-emerald-200/80">OFFICIAL HITBOX PRESET</span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 mb-3">
            {CAR_PRESETS.map((p) => {
              const active = settings.carPreset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => onUpdate({ carPreset: p.id })}
                  className={`ol-cut-sm py-1.5 font-display text-[10px] font-bold tracking-[0.12em] border transition-all ${
                    active
                      ? "bg-emerald-400/90 text-[#022c22] border-emerald-200"
                      : "bg-white/5 text-white/60 border-white/10 hover:text-white hover:border-emerald-300/40"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col gap-2">
            <Toggle label="Hitbox & Wheel Rays (H)" hint="Exact Bullet OBB + 4-wheel suspension rays + telemetry" value={settings.showHitboxes} onChange={(v) => onUpdate({ showHitboxes: v })} />
            <Toggle label="Free Play Infinite Boost" hint="Zero boost consumption in Free Play" value={settings.infiniteBoostFreePlay} onChange={(v) => onUpdate({ infiniteBoostFreePlay: v })} />
            <Toggle label="Free Play Unlimited Flips" hint="Mutator for practicing dodge angles & flip cancels" value={settings.unlimitedFlips} onChange={(v) => onUpdate({ unlimitedFlips: v })} />
          </div>
        </div>

        {/* CAMERA */}
        <div className="mb-4">
          <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-white/10">
            <Camera size={13} className="text-cyan-300" />
            <span className="font-tech text-[9px] tracking-[0.35em] text-cyan-200/80">CAMERA (EXACT RL SCALE)</span>
          </div>
          <div className="flex flex-col gap-2">
            <Row label="Field of View" value={settings.cameraFov} min={60} max={110} step={1} onChange={(v) => onUpdate({ cameraFov: v })} format={(v) => `${v}°`} />
            <Row label="Distance (uu)" value={settings.cameraDistance} min={100} max={400} step={10} onChange={(v) => onUpdate({ cameraDistance: v })} format={(v) => `${v}`} />
            <Row label="Height (uu)" value={settings.cameraHeight} min={40} max={200} step={10} onChange={(v) => onUpdate({ cameraHeight: v })} format={(v) => `${v}`} />
            <Row label="Angle" value={settings.cameraAngle} min={-15} max={0} step={1} onChange={(v) => onUpdate({ cameraAngle: v })} format={(v) => `${v.toFixed(1)}°`} />
            <Row label="Stiffness" value={settings.cameraStiffness} min={0} max={1} step={0.05} onChange={(v) => onUpdate({ cameraStiffness: v })} format={(v) => v.toFixed(2)} />
            <Row label="Swivel Speed" value={settings.swivelSpeed} min={1} max={10} step={0.5} onChange={(v) => onUpdate({ swivelSpeed: v })} format={(v) => v.toFixed(1)} />
            <Row label="Transition Speed" value={settings.transitionSpeed} min={1} max={2} step={0.1} onChange={(v) => onUpdate({ transitionSpeed: v })} format={(v) => v.toFixed(1)} />
            <Toggle label="Camera Shake" hint="Off matches pro Rocket League settings" value={settings.cameraShake} onChange={(v) => onUpdate({ cameraShake: v })} />
          </div>
        </div>

        {/* CONTROLS */}
        <div className="mb-4">
          <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-white/10">
            <Gamepad2 size={13} className="text-sky-300" />
            <span className="font-tech text-[9px] tracking-[0.35em] text-sky-200/80">CONTROLS & GAMEPAD</span>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
              <div className="w-36 md:w-40 shrink-0 text-[10px] md:text-[11px] font-semibold text-white/75">Deadzone Shape</div>
              {(["cross", "circle"] as const).map((shape) => (
                <button
                  key={shape}
                  onClick={() => onUpdate({ deadzoneShape: shape })}
                  className={`ol-cut-sm px-3 py-1 font-display text-[10px] font-bold tracking-[0.15em] border ${
                    settings.deadzoneShape === shape
                      ? "bg-cyan-400/90 text-[#04202b] border-cyan-200"
                      : "bg-white/5 text-white/60 border-white/10 hover:text-white"
                  }`}
                >
                  {shape.toUpperCase()}
                </button>
              ))}
            </div>
            <Row label="Controller Deadzone" value={settings.deadzone} min={0} max={0.5} step={0.01} onChange={(v) => onUpdate({ deadzone: v })} format={(v) => v.toFixed(2)} />
            <Row label="Dodge Deadzone" value={settings.dodgeDeadzone} min={0.1} max={0.95} step={0.01} onChange={(v) => onUpdate({ dodgeDeadzone: v })} format={(v) => v.toFixed(2)} />
            <Row label="Steering Sensitivity" value={settings.steeringSensitivity} min={1} max={10} step={0.1} onChange={(v) => onUpdate({ steeringSensitivity: v })} format={(v) => v.toFixed(2)} />
            <Row label="Aerial Sensitivity" value={settings.aerialSensitivity} min={1} max={10} step={0.1} onChange={(v) => onUpdate({ aerialSensitivity: v })} format={(v) => v.toFixed(2)} />
            <Toggle label="Invert Air Pitch" hint="S = nose down, W = nose up" value={settings.invertY} onChange={(v) => onUpdate({ invertY: v })} />
          </div>
          <BindingsEditor />
        </div>

        {/* AUDIO */}
        <div className="mb-4">
          <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-white/10">
            <Volume2 size={13} className="text-amber-300" />
            <span className="font-tech text-[9px] tracking-[0.35em] text-amber-200/80">AUDIO</span>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
              <div className="w-36 md:w-40 shrink-0 text-[10px] md:text-[11px] font-semibold text-white/75">Master Volume</div>
              <input
                type="range" min={0} max={100} step={1} value={pctVol}
                onChange={(e) => onUpdate({ volume: Number(e.target.value) / 100 })}
                className="ol-range flex-1"
                style={{ "--fill": `${pctVol}%` } as React.CSSProperties}
              />
              <div className="w-14 text-right font-tech text-[11px] text-amber-200/90">{pctVol}%</div>
            </div>
            <Toggle label="Mute All" hint="Synthesized crowd, boost & impacts" value={settings.muted} onChange={(v) => onUpdate({ muted: v })} />
            {settings.muted && (
              <div className="flex items-center gap-1.5 text-[9px] text-orange-300/70 font-tech tracking-widest">
                <VolumeX size={11} /> MUTED
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-white/10">
          <button onClick={() => onUpdate({ ...DEFAULT_SETTINGS })} className="flex items-center gap-1.5 text-[10px] font-tech tracking-[0.2em] text-white/40 hover:text-amber-300 transition-colors">
            <RotateCcw size={12} /> PRO DEFAULTS
          </button>
          <button onClick={onClose} className="ol-cut-sm px-6 py-2 bg-gradient-to-r from-amber-400 to-yellow-300 text-[#241300] font-display text-[11px] font-black tracking-[0.2em] hover:brightness-110 transition-all">
            DONE
          </button>
        </div>
      </div>
    </div>
  );
}
