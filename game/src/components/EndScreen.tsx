import { RotateCcw, Home, Trophy, Target, Zap, Gauge, HandMetal } from "lucide-react";
import type { MatchStats } from "../game/engine";

interface EndScreenProps {
  result: { won: boolean; draw: boolean; blue: number; orange: number; stats: MatchStats } | null;
  modeLabel: string;
  onRematch: () => void;
  onMainMenu: () => void;
}

export default function EndScreen({ result, modeLabel, onRematch, onMainMenu }: EndScreenProps) {
  if (!result) return null;
  const { won, draw, blue, orange, stats } = result;
  const headline = won ? "VICTORY" : draw ? "DRAW" : "DEFEAT";
  const headlineClass = won
    ? "text-transparent bg-clip-text bg-gradient-to-b from-yellow-200 via-amber-400 to-orange-500 drop-shadow-[0_10px_40px_rgba(251,191,36,0.4)]"
    : draw
      ? "text-transparent bg-clip-text bg-gradient-to-b from-cyan-200 via-sky-400 to-blue-500"
      : "text-transparent bg-clip-text bg-gradient-to-b from-slate-300 via-slate-400 to-slate-600";

  const statCells = [
    { icon: Target, label: "YOUR GOALS", value: String(stats.goals) },
    { icon: HandMetal, label: "SAVES", value: String(stats.saves) },
    { icon: Zap, label: "BALL TOUCHES", value: String(stats.touches) },
    { icon: Gauge, label: "TOP SPEED", value: `${Math.round(stats.topSpeed)}`, unit: "KM/H" },
  ];

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#03050a]/55 backdrop-blur-[2px] animate-fade-in p-4">
      <div className="flex flex-col items-center animate-plate-in">
        <div className="flex items-center gap-2 font-tech text-[9px] md:text-[10px] tracking-[0.45em] text-amber-200/70 mb-2">
          <Trophy size={13} /> FULL-TIME · {modeLabel}
        </div>
        <h1 className={`font-display font-black italic text-[22vw] md:text-[9.5rem] leading-none ${headlineClass}`}>{headline}</h1>

        <div className="mt-2 md:mt-4 flex items-center gap-5 md:gap-8 ol-plate ol-cut px-8 md:px-12 py-4 md:py-5">
          <div className="flex flex-col items-center">
            <span className="font-tech text-[9px] tracking-[0.3em] text-sky-300/80">YOU</span>
            <span className="font-display font-black text-6xl md:text-7xl text-sky-400 leading-none mt-1">{blue}</span>
          </div>
          <div className="font-display font-black text-3xl md:text-4xl text-white/30">—</div>
          <div className="flex flex-col items-center">
            <span className="font-tech text-[9px] tracking-[0.3em] text-orange-300/80">RIVAL</span>
            <span className="font-display font-black text-6xl md:text-7xl text-orange-400 leading-none mt-1">{orange}</span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {statCells.map(({ icon: Icon, label, value, unit }) => (
            <div key={label} className="ol-cut-sm bg-white/[0.045] border border-white/10 px-4 py-2.5 flex flex-col items-center min-w-[96px]">
              <Icon size={14} className="text-amber-300/80 mb-1" />
              <div className="font-display font-black text-xl md:text-2xl text-white leading-none">
                {value}{unit && <span className="text-[10px] text-white/40 ml-0.5">{unit}</span>}
              </div>
              <div className="font-tech text-[7px] tracking-[0.22em] text-white/40 mt-1">{label}</div>
            </div>
          ))}
        </div>

        <div className="mt-5 flex items-center gap-3">
          <button onClick={onRematch} className="ol-btn ol-cut flex items-center gap-2.5 bg-gradient-to-r from-amber-400 to-yellow-300 pl-5 pr-7 py-3.5 border border-amber-200 text-[#241300] font-display font-black text-sm tracking-[0.22em] shadow-[0_8px_40px_rgba(251,191,36,0.35)]">
            <RotateCcw size={17} strokeWidth={2.6} /> REMATCH
          </button>
          <button onClick={onMainMenu} className="ol-cut-sm flex items-center gap-2.5 px-6 py-3.5 bg-white/6 border border-white/15 text-white/85 hover:text-white hover:border-white/35 transition-all font-display font-bold text-[12px] tracking-[0.22em]">
            <Home size={16} /> MAIN MENU
          </button>
        </div>
        <p className="mt-4 font-tech text-[8px] tracking-[0.3em] text-white/25">NO REPLAY FILES WERE HARMED — THIS BUILD SHIPS WITH STATS AND GLORY ONLY</p>
      </div>
    </div>
  );
}
