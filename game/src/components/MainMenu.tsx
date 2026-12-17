import { Crosshair, Swords, Users, Rocket, Settings, CircleQuestionMark, Flame, Timer, Bot, Gauge, Wrench, Smartphone } from "lucide-react";
import type { GameMode, GameSettings, Difficulty } from "../settings";
import { CAR_PRESETS } from "../game/physics/constants";

interface MainMenuProps {
  mode: GameMode;
  onSelectMode: (m: GameMode) => void;
  settings: GameSettings;
  onUpdateSettings: (p: Partial<GameSettings>) => void;
  onLaunch: () => void;
  onOpenHelp: () => void;
  onOpenGarage: () => void;
  onOpenSettings: () => void;
}

const MODES: { id: GameMode; icon: typeof Swords; title: string; desc: string; tag: string }[] = [
  { id: "freeplay", icon: Crosshair, title: "FREE PLAY", desc: "Empty net, no clock, no pity. Train your touches, flips and pinches in peace.", tag: "SANDBOX · UNTIMED" },
  { id: "1v1", icon: Swords, title: "1v1 EXHIBITION", desc: "Just you and the house bot across the midline. Purest form of the sport.", tag: "RANKED ATMOSPHERE · NO MMR REQUIRED" },
  { id: "2v2", icon: Users, title: "2v2 EXHIBITION", desc: "You and a wingman against two rivals. Pass, bump, rotate, score.", tag: "CO-OP WITH THE CPU · SOLO QUEUE FRIENDLY" },
  { id: "sideswipe", icon: Smartphone, title: "SIDESWIPE", desc: "2D side-view car soccer. Touch controls on phones, keys on desktop.", tag: "MOBILE-FIRST · 2D · TOUCH READY" },
];

const DIFFICULTIES: { id: Difficulty; name: string; desc: string }[] = [
  { id: "rookie", name: "ROOKIE", desc: "Rusty but enthusiastic. Will admire your demos." },
  { id: "pro", name: "PRO", desc: "A proper aerial menace. Punishes lazy rotations." },
  { id: "allstar", name: "ALL-STAR", desc: "Reads the ball like a segfault in a stack trace." },
];

export default function MainMenu({ mode, onSelectMode, settings, onUpdateSettings, onLaunch, onOpenHelp, onOpenGarage, onOpenSettings }: MainMenuProps) {
  const isMatch = mode !== "freeplay";
  return (
    <div className="pointer-events-auto absolute inset-0 z-20 flex flex-col justify-between overflow-y-auto ol-scroll pb-14">
      {/* top strip */}
      <div className="flex items-center justify-between px-6 pt-5 md:px-10">
        <div className="flex items-center gap-3">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-live-dot" />
          <span className="font-tech text-[10px] md:text-[11px] tracking-[0.28em] text-white/60">
            LIVE · LOCAL BUILD · NO SERVERS, ALL OPEN
          </span>
        </div>
        <div className="hidden md:flex items-center gap-2">
          {["OPEN SOURCE", "ROCKETSIM + PR #86", "BULLET 3.24 WASM", "120Hz"].map((chip) => (
            <span key={chip} className="font-tech text-[9px] tracking-[0.22em] text-amber-200/80 border border-amber-300/20 bg-amber-400/5 px-2.5 py-1 ol-cut-sm">
              {chip}
            </span>
          ))}
        </div>
      </div>

      {/* main column */}
      <div className="px-4 sm:px-6 md:px-10 lg:px-14 pt-4 md:pt-0 pb-6 md:pb-8 flex flex-col gap-4 md:gap-5 max-w-[1180px]">
        {/* logo block */}
        <div className="animate-menu-slide" style={{ animationDelay: "0.05s" }}>
          <div className="flex items-end gap-4 md:gap-6">
            <div className="ol-cut bg-gradient-to-br from-amber-300 via-amber-400 to-orange-500 p-[3px] shadow-[0_0_45px_rgba(251,191,36,0.35)]">
              <div className="ol-cut bg-[#0b1018] px-4 py-2 md:px-6 md:py-3 flex items-center justify-center">
                {/* hex soccer-ball mark */}
                <svg viewBox="0 0 64 64" className="w-12 h-12 md:w-16 md:h-16 animate-bounce-ball">
                  <polygon points="32,5 56,19 56,45 32,59 8,45 8,19" fill="none" stroke="#22d3ee" strokeWidth="3.5" strokeLinejoin="round" />
                  <path d="M23 41 L32 17 L41 41" fill="none" stroke="#fbbf24" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
                  <circle cx="32" cy="30" r="2.6" fill="#e8eef7" />
                </svg>
              </div>
            </div>
            <h1 className="font-display font-black italic leading-[0.88] select-none">
              <span className="block text-white text-[15vw] md:text-[10.5rem] tracking-tight drop-shadow-[0_6px_30px_rgba(0,0,0,0.8)]">OPEN</span>
              <span className="block text-[15vw] md:text-[10.5rem] tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-sky-400 to-blue-500 [-webkit-text-stroke:1px_rgba(10,20,35,0.35)]">LEAGUE</span>
            </h1>
          </div>
          <p className="mt-4 md:mt-5 max-w-xl text-white/75 text-sm md:text-[15px] leading-snug font-medium">
            The world's first <span className="text-amber-300">complete, bundled open-source replica</span> of rocket-powered car soccer.
            Same kick-offs, same pinch mechanics, same ceiling aerials — every line of physics yours to read, fork and fly.
          </p>
        </div>

        {/* mode cards */}
        <div className="animate-menu-slide grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 md:gap-3 max-w-5xl" style={{ animationDelay: "0.16s" }}>
          {MODES.map(({ id, icon: Icon, title, desc, tag }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                onClick={() => onSelectMode(id)}
                className={`ol-cut-sm text-left p-3 md:p-4 transition-all duration-200 border backdrop-blur-md group ${
                  active
                    ? "bg-gradient-to-br from-amber-400/20 via-amber-400/10 to-transparent border-amber-400/50 shadow-[0_0_35px_rgba(251,191,36,0.18)]"
                    : "bg-[#0d1420]/70 border-white/10 hover:border-white/25 hover:bg-[#101825]/80"
                }`}
              >
                <div className="flex items-center justify-between">
                  <Icon size={20} className={active ? "text-amber-300" : "text-cyan-300/80 group-hover:text-cyan-200"} strokeWidth={2.2} />
                  <span className={`font-tech text-[8px] tracking-[0.2em] ${active ? "text-amber-300/90" : "text-white/35"}`}>
                    {active ? "■ SELECTED" : "□ SELECT"}
                  </span>
                </div>
                <div className="mt-2 font-display font-bold text-white text-sm md:text-base tracking-wide">{title}</div>
                <p className="mt-1 text-[11px] md:text-[11.5px] leading-snug text-white/55 font-medium">{desc}</p>
                <div className="mt-2 font-tech text-[7.5px] md:text-[8px] tracking-[0.18em] text-cyan-200/45">{tag}</div>
              </button>
            );
          })}
        </div>

        {/* difficulty + length rows */}
        {isMatch && (
          <div className="animate-menu-slide flex flex-col gap-2" style={{ animationDelay: "0.24s" }}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex items-center gap-1.5 font-tech text-[10px] tracking-[0.25em] text-white/45 w-24"><Bot size={13} /> BOT SKILL</span>
              {DIFFICULTIES.map((d) => {
                const active = settings.difficulty === d.id;
                return (
                  <button
                    key={d.id}
                    title={d.desc}
                    onClick={() => onUpdateSettings({ difficulty: d.id })}
                    className={`ol-cut-sm px-3.5 py-1.5 font-display text-[11px] font-bold tracking-[0.14em] transition-all duration-150 border ${
                      active
                        ? "bg-cyan-400/90 text-[#04202b] border-cyan-300 shadow-[0_0_22px_rgba(34,211,238,0.4)]"
                        : "bg-white/5 text-white/60 border-white/10 hover:text-white hover:border-cyan-300/40"
                    }`}
                  >
                    {d.name}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex items-center gap-1.5 font-tech text-[10px] tracking-[0.25em] text-white/45 w-24"><Timer size={13} /> LENGTH</span>
              {[2, 5, 10].map((m) => {
                const active = settings.matchLength === m;
                return (
                  <button
                    key={m}
                    onClick={() => onUpdateSettings({ matchLength: m })}
                    className={`ol-cut-sm px-3.5 py-1.5 font-display text-[11px] font-bold tracking-[0.14em] border transition-all duration-150 ${
                      active
                        ? "bg-amber-400/90 text-[#2b1a02] border-amber-300 shadow-[0_0_22px_rgba(251,191,36,0.4)]"
                        : "bg-white/5 text-white/60 border-white/10 hover:text-white hover:border-amber-300/40"
                    }`}
                  >
                    {m}:00
                  </button>
                );
              })}
              <span className="font-tech text-[9px] text-white/30 tracking-[0.2em] ml-1 hidden xl:inline">+ GOLDEN GOAL OVERTIME</span>
            </div>
          </div>
        )}

        {/* hitbox preset row */}
        <div className="animate-menu-slide flex items-center gap-1.5 flex-wrap" style={{ animationDelay: "0.28s" }}>
          <span className="font-tech text-[10px] tracking-[0.25em] text-white/45 w-24">HITBOX</span>
          {CAR_PRESETS.map((p) => {
            const active = settings.carPreset === p.id;
            return (
              <button
                key={p.id}
                onClick={() => onUpdateSettings({ carPreset: p.id })}
                className={`ol-cut-sm px-3 py-1 font-display text-[10px] font-bold tracking-[0.14em] border transition-all duration-150 ${
                  active
                    ? "bg-emerald-400/90 text-[#022c22] border-emerald-200 shadow-[0_0_18px_rgba(16,185,129,0.35)]"
                    : "bg-white/5 text-white/55 border-white/10 hover:text-white hover:border-emerald-300/40"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        {/* launch row */}
        <div className="animate-menu-slide flex items-center gap-3 flex-wrap" style={{ animationDelay: "0.32s" }}>
          <button
            onClick={onLaunch}
            className="ol-btn ol-cut pointer-events-auto flex items-center gap-3 md:gap-4 bg-gradient-to-r from-amber-400 via-amber-300 to-yellow-200 pl-6 pr-8 py-4 md:py-[18px] border border-amber-200 shadow-[0_10px_50px_rgba(251,191,36,0.35)]"
          >
            <Rocket size={30} strokeWidth={2.3} className="text-[#241300] -rotate-45" fill="#241300" />
            <span className="text-left">
              <span className="block font-display font-black text-[#241300] text-lg md:text-2xl leading-none tracking-wide">
                {mode === "freeplay" ? "ENTER FREE PLAY" : mode === "sideswipe" ? "ENTER SIDESWIPE" : "LAUNCH MATCH"}
              </span>
              <span className="block font-tech text-[8.5px] md:text-[9.5px] tracking-[0.3em] text-[#5b3a05] mt-1.5">
                PRESS <span className="border border-[#241300]/40 rounded px-1">ENTER</span> TO REVV UP
              </span>
            </span>
          </button>
          <div className="flex flex-col gap-2">
            <button onClick={onOpenGarage} className="pointer-events-auto ol-cut-sm flex items-center gap-2 px-4 py-2 bg-white/5 border border-white/10 text-white/75 hover:text-white hover:border-emerald-300/40 hover:bg-emerald-400/10 transition-all font-display text-[11px] font-bold tracking-[0.18em]">
              <Wrench size={15} className="text-emerald-300" /> GARAGE
            </button>
            <button onClick={onOpenHelp} className="pointer-events-auto ol-cut-sm flex items-center gap-2 px-4 py-2 bg-white/5 border border-white/10 text-white/75 hover:text-white hover:border-white/30 hover:bg-white/10 transition-all font-display text-[11px] font-bold tracking-[0.18em]">
              <CircleQuestionMark size={15} className="text-cyan-300" /> HOW TO PLAY
            </button>
            <button onClick={onOpenSettings} className="pointer-events-auto ol-cut-sm flex items-center gap-2 px-4 py-2 bg-white/5 border border-white/10 text-white/75 hover:text-white hover:border-white/30 hover:bg-white/10 transition-all font-display text-[11px] font-bold tracking-[0.18em]">
              <Settings size={15} className="text-amber-300" /> SETTINGS
            </button>
          </div>
          <div className="hidden lg:flex items-center gap-2 text-white/35 font-tech text-[9px] tracking-[0.22em] pl-2 border-l border-white/10">
            <Flame size={13} className="text-orange-400/80" />
            <span>
              STEAL THE BALL.<br />SEND IT HOME.<br />FORK THE PHYSICS.
            </span>
          </div>
        </div>
      </div>

      {/* bottom legal strip */}
      <div className="pointer-events-none absolute bottom-2 right-4 md:right-6 hidden md:flex items-center gap-3 font-tech text-[8px] tracking-[0.22em] text-white/30">
        <Gauge size={11} />
        <span>OPENLEAGUE IS A PHYSICS-FIRST, OPEN-SOURCE TRIBUTE — NOT AFFILIATED WITH PSYONIX OR EPIC GAMES</span>
      </div>

      {/* rotating stamp, bottom right */}
      <div className="absolute right-6 bottom-16 md:bottom-20 hidden lg:block select-none opacity-90">
        <svg viewBox="0 0 120 120" className="w-32 h-32 animate-ring-spin">
          <defs>
            <path id="circlePath" d="M60,60 m-44,0 a44,44 0 1,1 88,0 a44,44 0 1,1 -88,0" />
          </defs>
          <circle cx="60" cy="60" r="57" fill="rgba(9,13,22,0.72)" stroke="rgba(251,191,36,0.4)" strokeWidth="1" />
          <text fill="#fcd34d" fontSize="11.2" fontFamily="'Chakra Petch', monospace" letterSpacing="3.1">
            <textPath href="#circlePath">100% OPEN SOURCE · PHYSICS FIRST · NO DRM · FREE FOREVER · </textPath>
          </text>
          <polygon points="60,34 82,47 82,73 60,86 38,73 38,47" fill="none" stroke="#22d3ee" strokeWidth="2.4" />
          <path d="M51 69 L60 45 L69 69" fill="none" stroke="#fbbf24" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}
