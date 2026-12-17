import { X, Car, Rocket, Wind, CircleQuestionMark, Sparkles } from "lucide-react";

interface HelpPanelProps {
  onClose: () => void;
}

function Key({ label, wide }: { label: string; wide?: boolean }) {
  return (
    <span className={`inline-flex items-center justify-center h-7 px-2 ${wide ? "min-w-[64px]" : "min-w-[28px]"} rounded-md border border-white/20 border-b-[3px] border-b-white/10 bg-gradient-to-b from-[#1c2635] to-[#121a28] font-tech text-[10px] font-semibold text-cyan-100 shadow-[0_2px_0_rgba(0,0,0,0.5)]`}>
      {label}
    </span>
  );
}

const CONTROLS: [string, string][] = [
  ["W / S", "Throttle / brake · in air: pitch down / up"],
  ["A / D", "Steer · in air: yaw left / right"],
  ["SPACE", "Jump · tap/hold height · 2nd jump / dodge"],
  ["SHIFT", "Boost (optional LMB in Settings → KBM Mouse)"],
  ["CTRL", "Powerslide + free air roll (holds yaw → roll)"],
  ["Q / E", "Directional air roll left / right (Z / C also)"],
  ["F / V", "Toggle Ball Cam / Car Cam · hold V rear view"],
  ["H", "Exact Bullet hitbox & 4-wheel raycast overlay"],
  ["1–7", "Free Play: dribble·pop·pass·save·wall·ceil·reset"],
  ["R", "Reset ball (Free Play)"],
  ["TAB / ESC", "Scoreboard (hold) · pause & Physics Lab"],
  ["GAMEPAD", "RT/LT drive · LS · A jump · B boost · X slide/roll · LB/RB DAR · Y cam"],
];

const MECHANICS = [
  { title: "WALLS ARE ROAD", body: "Curved ramps, chamfered corners, sticky force, and a ceiling that drops you. Drive the wall, jump off it, or take the ceiling shot." },
  { title: "DODGE IS POWER", body: "Dodges use speed-scaled impulses, timed flip torque, vertical damping, pitch lock, and flip cancels. Diagonal dodges really do beat straight ones." },
  { title: "BOOST PADS", body: "Small pads grant +12 and respawn in 4s. Big pads — corners and mid-field — grant a full 100 and respawn in 10s." },
  { title: "THROTTLE WINS RACES", body: "Boost tops out at 2300 uu/s (83 km/h). Without boost, throttle caps at 1410 uu/s (51 km/h). Supersonic starts at 2200 uu/s, which is when the sound changes." },
  { title: "BALL HAS SPIN", body: "Hits come from the rotating hitbox plus Psyonix's extra impulse. Backspin checks, topspin runs on, and pinches squeeze out of the wall." },
  { title: "GOLDEN GOAL", body: "Tied when the clock dies? Overtime decides it — first goal takes the series. No draws shipped." },
  { title: "EXACT ENGINE CORE", body: "Runs RocketSim v2.2.1 + PR #86 & Bullet 3.24 in WebAssembly at 120 Hz. All 6 official hitboxes, 4-wheel raycast suspension, and a clean-room parametric Soccar BVH mesh rendered 1:1. External bots can hook into window.OpenLeague." },
];

export default function HelpPanel({ onClose }: HelpPanelProps) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-[3px] animate-fade-in p-4" onClick={onClose}>
      <div className="ol-plate ol-cut w-full max-w-3xl max-h-[92vh] overflow-y-auto ol-scroll p-5 md:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-cyan-400/15 border border-cyan-300/30 ol-cut-sm">
              <CircleQuestionMark size={18} className="text-cyan-300" />
            </div>
            <div>
              <h2 className="font-display font-black text-lg md:text-xl text-white tracking-wide">HOW TO PLAY</h2>
              <p className="font-tech text-[8px] tracking-[0.3em] text-white/35">MECHANICS FIRST · PRESS ANY ARROW OF FURY</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-white/50 hover:text-white hover:bg-white/10 border border-transparent hover:border-white/15 transition-all ol-cut-sm">
            <X size={19} />
          </button>
        </div>

        <div className="grid md:grid-cols-2 gap-5">
          {/* controls */}
          <div>
            <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-white/10">
              <Car size={13} className="text-amber-300" />
              <span className="font-tech text-[9px] tracking-[0.35em] text-amber-200/80">CONTROLS</span>
            </div>
            <div className="flex flex-col gap-[7px]">
              {CONTROLS.map(([k, desc]) => (
                <div key={k} className="flex items-center gap-3">
                  <div className="w-[92px] shrink-0 flex justify-end"><Key label={k} wide /></div>
                  <span className="text-[11px] md:text-[11.5px] text-white/70 font-medium">{desc}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2 text-[8.5px] font-tech tracking-[0.18em] text-cyan-200/50">
              <Rocket size={11} /> KEYBOARD WORKS — A GAMEPAD FEELS LIKE HOME
            </div>
          </div>

          {/* mechanics */}
          <div>
            <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-white/10">
              <Wind size={13} className="text-cyan-300" />
              <span className="font-tech text-[9px] tracking-[0.35em] text-cyan-200/80">THE PHYSICS BIBLE</span>
            </div>
            <div className="flex flex-col gap-2.5">
              {MECHANICS.map((m) => (
                <div key={m.title} className="border border-white/8 bg-white/[0.03] px-3 py-2 ol-cut-sm">
                  <div className="font-display text-[9.5px] font-bold tracking-[0.22em] text-amber-200/90">{m.title}</div>
                  <p className="text-[10.5px] leading-snug text-white/60 font-medium mt-0.5">{m.body}</p>
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2 text-[8.5px] font-tech tracking-[0.18em] text-amber-200/50">
              <Sparkles size={11} /> PRO TIP: KICKOFF BOOST SPAWNS AT 33 — DON'T SPEND IT ON NOTHING
            </div>
          </div>
        </div>

        <button onClick={onClose} className="mt-5 w-full ol-cut-sm px-6 py-3 bg-gradient-to-r from-cyan-400 to-sky-500 text-[#032430] font-display text-[12px] font-black tracking-[0.25em] hover:brightness-110 transition-all">
          GOT IT — SEE YOU ON THE FIELD
        </button>
      </div>
    </div>
  );
}
