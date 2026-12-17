import { Play, RotateCcw, SlidersHorizontal, CircleHelp, LogOut, OctagonPause } from "lucide-react";

interface PauseMenuProps {
  onResume: () => void;
  onRestart: () => void;
  onSettings: () => void;
  onHelp: () => void;
  onQuit: () => void;
}

export default function PauseMenu({ onResume, onRestart, onSettings, onHelp, onQuit }: PauseMenuProps) {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#04060b]/70 backdrop-blur-[4px] animate-fade-in">
      <div className="ol-plate ol-cut w-full max-w-md p-6 md:p-7 animate-plate-in">
        <div className="flex items-center gap-3 mb-1">
          <div className="p-2 bg-rose-400/15 border border-rose-300/30 ol-cut-sm">
            <OctagonPause size={20} className="text-rose-300" />
          </div>
          <div>
            <h2 className="font-display font-black text-2xl md:text-3xl text-white leading-none">PAUSED</h2>
            <p className="font-tech text-[8px] tracking-[0.35em] text-white/40 mt-1">THE BALL WAITS FOR NO ONE — EXCEPT NOW</p>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          <button onClick={onResume} className="ol-cut-sm flex items-center gap-3 px-5 py-3.5 bg-gradient-to-r from-amber-400 to-yellow-300 text-[#241300] font-display font-black text-sm tracking-[0.2em] hover:brightness-110 transition-all">
            <Play size={18} fill="#241300" /> RESUME MATCH
            <span className="ml-auto font-tech text-[9px] opacity-60">ESC</span>
          </button>
          <button onClick={onRestart} className="ol-cut-sm flex items-center gap-3 px-5 py-3 bg-white/6 border border-white/12 text-white/85 hover:text-white hover:bg-white/10 hover:border-amber-300/40 transition-all font-display font-bold text-[12px] tracking-[0.2em]">
            <RotateCcw size={16} className="text-amber-300" /> RESTART MATCH
          </button>
          <button onClick={onSettings} className="ol-cut-sm flex items-center gap-3 px-5 py-3 bg-white/6 border border-white/12 text-white/85 hover:text-white hover:bg-white/10 hover:border-cyan-300/40 transition-all font-display font-bold text-[12px] tracking-[0.2em]">
            <SlidersHorizontal size={16} className="text-cyan-300" /> SETTINGS
          </button>
          <button onClick={onHelp} className="ol-cut-sm flex items-center gap-3 px-5 py-3 bg-white/6 border border-white/12 text-white/85 hover:text-white hover:bg-white/10 transition-all font-display font-bold text-[12px] tracking-[0.2em]">
            <CircleHelp size={16} className="text-emerald-300" /> HOW TO PLAY
          </button>
          <button onClick={onQuit} className="ol-cut-sm flex items-center gap-3 px-5 py-3 bg-rose-500/10 border border-rose-400/25 text-rose-200/90 hover:text-rose-100 hover:bg-rose-500/20 transition-all font-display font-bold text-[12px] tracking-[0.2em]">
            <LogOut size={16} /> QUIT TO MAIN MENU
          </button>
        </div>

        <p className="mt-4 text-center font-tech text-[8px] tracking-[0.3em] text-white/25">GOALS · SAVES · *YOU* NOT DISCONNECTING · THOSE ARE THE STATS</p>
      </div>
    </div>
  );
}
