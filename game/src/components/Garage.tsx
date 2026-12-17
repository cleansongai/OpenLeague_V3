/* OpenLeague Garage - inspect your car, pick your chassis and paint, test drive.
 * The preview is the exact same visual builder the game uses (carVisual.ts),
 * lit with the same studio environment, on a turntable. */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { X, Wrench, Rocket, Palette, FlaskConical } from "lucide-react";
import type { GameSettings } from "../settings";
import { CAR_PRESETS, presetIndex, type CarPresetId } from "../game/physics/constants";
import { buildCarVisual, prefetchCustomModels, type CarVisualParts } from "../game/carVisual";
import type { PresetInfo } from "../game/physics/rocketsim";
import ModelLab from "./ModelLab";

interface GarageProps {
  settings: GameSettings;
  onUpdate: (p: Partial<GameSettings>) => void;
  onClose: () => void;
  onTestDrive: (preset: CarPresetId) => void;
}

/* Fallback (should never be needed: the engine boots behind the menu and
 * exposes the real RocketSim presets on window.OpenLeague). */
const FALLBACK_PRESET: PresetInfo = {
  hitboxSize: { x: 120.5, y: 86.7, z: 38.66 },
  hitboxOffset: { x: 13.88, y: 0, z: 20.75 },
  frontRadius: 12.5, frontRest: 38.755, frontOffset: { x: 51.25, y: 25.9, z: 20.75 },
  backRadius: 15, backRest: 37.055, backOffset: { x: -33.75, y: 29.5, z: 20.75 },
};

function runtimePresets(): PresetInfo[] | null {
  const ol = (window as unknown as { OpenLeague?: { presets?: PresetInfo[] } }).OpenLeague;
  return ol?.presets && ol.presets.length > 0 ? ol.presets : null;
}

export default function Garage({ settings, onUpdate, onClose, onTestDrive }: GarageProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<{ scene: THREE.Scene; holder: THREE.Group; renderer: THREE.WebGLRenderer; cam: THREE.PerspectiveCamera } | null>(null);
  const carRef = useRef<CarVisualParts | null>(null);
  const [team, setTeam] = useState<0 | 1>(0);
  const [labOpen, setLabOpen] = useState(false);
  const [modelsReady, setModelsReady] = useState(0);

  useEffect(() => {
    let live = true;
    prefetchCustomModels().then(() => { if (live) setModelsReady((n) => n + 1); });
    return () => { live = false; };
  }, []);

  // ---------- three.js preview: set up once ----------
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.7;
    pmrem.dispose();

    const cam = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
    cam.position.set(1.45, 0.85, 1.75);
    cam.lookAt(0, 0.05, 0);

    const key = new THREE.DirectionalLight("#ffffff", 1.6);
    key.position.set(2, 3, 2);
    scene.add(key);
    scene.add(new THREE.HemisphereLight("#cfe8ff", "#0a1220", 0.5));

    // turntable disc
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.35, 1.45, 0.05, 48),
      new THREE.MeshStandardMaterial({ color: "#0d1522", roughness: 0.55, metalness: 0.35 }),
    );
    disc.position.y = -0.21;
    scene.add(disc);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.36, 0.012, 6, 64),
      new THREE.MeshBasicMaterial({ color: "#22d3ee" }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.18;
    scene.add(ring);

    const holder = new THREE.Group();
    scene.add(holder);

    const resize = () => {
      const w = mount.clientWidth || 1;
      const h = mount.clientHeight || 1;
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    let raf = 0;
    const animate = () => {
      holder.rotation.y += 0.0055;
      renderer.render(scene, cam);
      raf = requestAnimationFrame(animate);
    };
    animate();

    viewRef.current = { scene, holder, renderer, cam };
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      holder.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
      viewRef.current = null;
    };
  }, []);

  // ---------- (re)build the car whenever preset or paint changes ----------
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (carRef.current) {
      view.holder.remove(carRef.current.root);
      carRef.current.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
      carRef.current = null;
    }
    const presets = runtimePresets();
    const preset = presets?.[presetIndex(settings.carPreset)] ?? FALLBACK_PRESET;
    const car = buildCarVisual(team, preset, settings.carPreset);
    car.root.position.y = 0; // wheel bottoms rest exactly on the turntable
    view.holder.add(car.root);
    carRef.current = car;
  }, [settings.carPreset, team, modelsReady]);

  const presets = runtimePresets();
  const activePreset = presets?.[presetIndex(settings.carPreset)] ?? FALLBACK_PRESET;
  const dims = activePreset.hitboxSize;

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-[3px] animate-fade-in p-4" onClick={onClose}>
      <div className="ol-plate ol-cut w-full max-w-4xl max-h-[92vh] overflow-y-auto ol-scroll p-5 md:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-400/15 border border-emerald-300/30 ol-cut-sm">
              <Wrench size={18} className="text-emerald-300" />
            </div>
            <div>
              <h2 className="font-display font-black text-lg md:text-xl text-white tracking-wide">GARAGE</h2>
              <p className="font-tech text-[8px] tracking-[0.3em] text-white/35">PICK YOUR CHASSIS · SPIN IT · SEND IT</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-white/50 hover:text-white hover:bg-white/10 border border-transparent hover:border-white/15 transition-all ol-cut-sm">
            <X size={19} />
          </button>
        </div>

        <div className="grid md:grid-cols-[1.1fr_1fr] gap-5">
          {/* preview */}
          <div className="flex flex-col gap-2">
            <div ref={mountRef} className="ol-cut-sm border border-white/10 bg-gradient-to-b from-[#0b1220] via-[#0d1522] to-[#0a1018] h-[320px] md:h-[380px] overflow-hidden" />
            <div className="flex items-center gap-2">
              <Palette size={12} className="text-cyan-300" />
              <span className="font-tech text-[9px] tracking-[0.25em] text-white/40">PAINT</span>
              {(["BLUE", "ORANGE"] as const).map((label, i) => (
                <button
                  key={label}
                  onClick={() => setTeam(i as 0 | 1)}
                  className={`ol-cut-sm px-3 py-1 font-display text-[10px] font-bold tracking-[0.15em] border transition-all ${
                    team === i
                      ? i === 0 ? "bg-sky-400/90 text-[#032430] border-sky-200" : "bg-orange-400/90 text-[#2b1202] border-orange-200"
                      : "bg-white/5 text-white/55 border-white/10 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setLabOpen(true)}
              className="ol-cut-sm flex items-center gap-2 px-3 py-1.5 bg-white/5 border border-white/10 text-white/55 hover:text-white hover:border-cyan-300/40 font-tech text-[9px] tracking-[0.2em] transition-all self-start"
            >
              <FlaskConical size={11} className="text-cyan-300" /> MODEL LAB · IMPORT YOUR OWN CAR
            </button>
          </div>

          {/* chassis list */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 pb-1.5 border-b border-white/10">
              <Wrench size={12} className="text-emerald-300" />
              <span className="font-tech text-[9px] tracking-[0.3em] text-emerald-200/70">CHASSIS · HITBOX PRESET</span>
            </div>
            {CAR_PRESETS.map((p) => {
              const active = settings.carPreset === p.id;
              const info = presets?.[p.index];
              return (
                <button
                  key={p.id}
                  onClick={() => onUpdate({ carPreset: p.id })}
                  className={`ol-cut-sm flex items-center justify-between px-3 py-2 border text-left transition-all ${
                    active
                      ? "bg-emerald-400/15 border-emerald-300/50"
                      : "bg-white/[0.03] border-white/10 hover:border-emerald-300/30 hover:bg-white/[0.06]"
                  }`}
                >
                  <span className={`font-display text-[11px] font-bold tracking-[0.18em] ${active ? "text-emerald-200" : "text-white/65"}`}>{p.label}</span>
                  <span className="font-tech text-[8.5px] text-white/35 tabular-nums">
                    {info ? `${info.hitboxSize.x.toFixed(0)} × ${info.hitboxSize.y.toFixed(0)} × ${info.hitboxSize.z.toFixed(0)} uu` : "—"}
                  </span>
                </button>
              );
            })}
            <div className="mt-1 font-tech text-[8.5px] tracking-[0.18em] text-white/30">
              LENGTH {dims.x.toFixed(1)} · WIDTH {dims.y.toFixed(1)} · HEIGHT {dims.z.toFixed(1)} uu
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between mt-5 pt-3 border-t border-white/10">
          <button onClick={onClose} className="font-tech text-[10px] tracking-[0.2em] text-white/40 hover:text-white transition-colors">
            BACK TO MENU
          </button>
          <button
            onClick={() => onTestDrive(settings.carPreset)}
            className="ol-cut-sm flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-amber-400 to-yellow-300 text-[#241300] font-display text-[11px] font-black tracking-[0.2em] hover:brightness-110 transition-all"
          >
            <Rocket size={14} className="-rotate-45" /> TEST DRIVE
          </button>
        </div>

        {labOpen && <ModelLab presetId={settings.carPreset} preset={activePreset} onClose={() => setLabOpen(false)} />}
      </div>
    </div>
  );
}
