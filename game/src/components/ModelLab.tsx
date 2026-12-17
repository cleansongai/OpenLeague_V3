/* OpenLeague Model Lab - fit a custom car model to the exact hitbox ghost.
 * Import GLB/GLTF/OBJ, move/rotate/scale/skew it onto the hitbox wireframe,
 * export a baked GLB + manifest for CARS_MODELS/. Physics is never touched:
 * this only produces visuals the game can load. */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { X, FlaskConical, Upload, Download, RotateCcw } from "lucide-react";
import type { PresetInfo } from "../game/physics/rocketsim";
import { CAR_PRESETS, UU, type CarPresetId } from "../game/physics/constants";
import { PRESET_TABLE } from "../game/presetTable";

interface ModelLabProps {
  /** When omitted the lab runs standalone with its own chassis picker. */
  presetId?: CarPresetId;
  preset?: PresetInfo;
  onClose?: () => void;
}

interface Xform {
  px: number; py: number; pz: number;
  rx: number; ry: number; rz: number;
  scale: number;
  sxy: number; sxz: number; syz: number;
}

const DEFAULT_X: Xform = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0, scale: 1, sxy: 0, sxz: 0, syz: 0 };

function Slider({ label, value, min, max, step, onChange }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="w-14 shrink-0 font-tech text-[8.5px] tracking-[0.15em] text-white/45">{label}</span>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="ol-range flex-1"
      />
      <span className="w-12 text-right font-tech text-[9px] text-amber-200/80 tabular-nums">{value.toFixed(2)}</span>
    </label>
  );
}

function download(data: ArrayBuffer | string, name: string, mime: string) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function ModelLab({ presetId, preset, onClose }: ModelLabProps) {
  const [selPreset, setSelPreset] = useState<CarPresetId>("octane");
  const activeId: CarPresetId = presetId ?? selPreset;
  const activePreset: PresetInfo = preset ?? PRESET_TABLE[activeId];
  const mountRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const viewRef = useRef<{ scene: THREE.Scene; holder: THREE.Group; ghost: THREE.Group; renderer: THREE.WebGLRenderer; cam: THREE.PerspectiveCamera } | null>(null);
  const modelRef = useRef<THREE.Object3D | null>(null);
  const [xf, setXf] = useState<Xform>(DEFAULT_X);
  const [modelName, setModelName] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [mode, setMode] = useState<"body" | "wheel">("body");

  const set = (p: Partial<Xform>) => setXf((prev) => ({ ...prev, ...p }));

  // Esc closes the lab, not the garage underneath it
  useEffect(() => {
    if (!onClose) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.code === "Escape") { e.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", onEsc, true);
    return () => window.removeEventListener("keydown", onEsc, true);
  }, [onClose]);

  // ---------- scene: once ----------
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
    cam.position.set(1.7, 1.2, 2.1);
    cam.lookAt(0, 0.15, 0);
    const key = new THREE.DirectionalLight("#ffffff", 1.6);
    key.position.set(2, 3, 2);
    scene.add(key);
    scene.add(new THREE.HemisphereLight("#cfe8ff", "#0a1220", 0.5));

    const grid = new THREE.GridHelper(4, 40, "#1d4b5e", "#122433");
    grid.position.y = -0.185;
    scene.add(grid);

    const ghost = new THREE.Group();
    scene.add(ghost);
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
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
      renderer.render(scene, cam);
      raf = requestAnimationFrame(animate);
    };
    animate();

    viewRef.current = { scene, holder, ghost, renderer, cam };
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
      modelRef.current = null;
    };
  }, []);

  // ---------- hitbox ghost for this preset (body box or wheel cylinder) ----------
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const len = activePreset.hitboxSize.x * UU;
    const wid = activePreset.hitboxSize.y * UU;
    const hgt = activePreset.hitboxSize.z * UU;
    const ox = -activePreset.hitboxOffset.y * UU;
    const oy = activePreset.hitboxOffset.z * UU;
    const oz = activePreset.hitboxOffset.x * UU;
    view.ghost.clear();
    if (mode === "body") {
      const box = new THREE.BoxGeometry(wid, hgt, len);
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: "#22d3ee" }));
      wire.position.set(ox, oy, oz);
      view.ghost.add(wire);
      const shell = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: "#22d3ee", transparent: true, opacity: 0.06, depthWrite: false }));
      shell.position.set(ox, oy, oz);
      view.ghost.add(shell);
    } else {
      // front-left wheel envelope: same numbers the game uses for the hub
      const rM = activePreset.frontRadius * UU;
      const tireW = THREE.MathUtils.clamp(wid * 0.11, rM * 0.6, rM * 1.05);
      const hubY = (activePreset.frontOffset.z - (activePreset.frontRest - 12)) * UU;
      const cyl = new THREE.CylinderGeometry(rM, rM, tireW, 18, 1, true);
      const wire = new THREE.Mesh(cyl, new THREE.MeshBasicMaterial({ color: "#22d3ee", wireframe: true, transparent: true, opacity: 0.9 }));
      wire.rotation.z = Math.PI / 2;
      wire.position.set(activePreset.frontOffset.y * UU, hubY, activePreset.frontOffset.x * UU);
      view.ghost.add(wire);
    }
  }, [activePreset, mode]);

  // ---------- transform -> holder matrix (T * R * Shear * S) ----------
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const m = new THREE.Matrix4().makeTranslation(xf.px, xf.py, xf.pz);
    const rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(xf.rx, xf.ry, xf.rz, "YXZ"));
    const shear = new THREE.Matrix4().set(1, xf.sxy, xf.sxz, 0, 0, 1, xf.syz, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    const sc = new THREE.Matrix4().makeScale(xf.scale, xf.scale, xf.scale);
    m.multiply(rot).multiply(shear).multiply(sc);
    view.holder.matrix.copy(m);
    view.holder.matrixWorldNeedsUpdate = true;
  }, [xf]);

  // ---------- import ----------
  const onFile = async (file: File) => {
    const view = viewRef.current;
    if (!view) return;
    const name = file.name.toLowerCase();
    view.holder.clear();
    modelRef.current = null;
    setModelName(null);
    try {
      if (name.endsWith(".glb") || name.endsWith(".gltf")) {
        const buf = await file.arrayBuffer();
        const gltf = await new Promise<{ scene: THREE.Group }>((res, rej) => new GLTFLoader().parse(buf, "", res as never, rej));
        modelRef.current = gltf.scene;
      } else if (name.endsWith(".obj")) {
        const text = await file.text();
        modelRef.current = new OBJLoader().parse(text);
      } else {
        setStatus("UNSUPPORTED FILE - USE .GLB, .GLTF OR .OBJ");
        return;
      }
      view.holder.add(modelRef.current);
      modelRef.current.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.castShadow = true;
      });
      setModelName(file.name);
      setStatus("LOADED - FIT IT WITH THE SLIDERS");
      setXf(DEFAULT_X);
    } catch {
      setStatus("COULD NOT READ THAT FILE");
    }
  };

  // ---------- export: bake the transform, download GLB + manifest ----------
  const onExport = () => {
    const view = viewRef.current;
    const model = modelRef.current;
    if (!view || !model) { setStatus("IMPORT A MODEL FIRST"); return; }
    view.holder.updateMatrixWorld(true);
    const baked = new THREE.Group();
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld); // includes the holder transform
      g.computeVertexNormals();
      const mat = Array.isArray(mesh.material) ? mesh.material[0].clone() : mesh.material.clone();
      const out = new THREE.Mesh(g, mat);
      out.name = mesh.name || "part";
      baked.add(out);
    });
    new GLTFExporter().parse(
      baked,
      (result) => {
        const data = result instanceof ArrayBuffer ? result : new TextEncoder().encode(JSON.stringify(result)).buffer;
        const fileName = mode === "wheel" ? activeId + "_wheel.glb" : activeId + ".glb";
        download(data, fileName, "model/gltf-binary");
        const entry = { preset: activeId, file: fileName, scale: 1, offset: [0, 0, 0], rotation: [0, 0, 0] };
        const manifest = mode === "wheel" ? { wheels: [entry] } : { models: [{ ...entry, hideWheels: false }] };
        download(JSON.stringify(manifest, null, 2), "manifest.json", "application/json");
        setStatus("EXPORTED - PUT BOTH FILES IN CARS_MODELS/");
      },
      () => setStatus("EXPORT FAILED"),
      { binary: true },
    );
  };

  const page = (
      <div className="ol-plate ol-cut w-full max-w-6xl mx-auto p-5 md:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-cyan-400/15 border border-cyan-300/30 ol-cut-sm">
              <FlaskConical size={18} className="text-cyan-300" />
            </div>
            <div>
              <h2 className="font-display font-black text-lg md:text-xl text-white tracking-wide">MODEL LAB</h2>
              <p className="font-tech text-[8px] tracking-[0.3em] text-white/35">IMPORT · FIT TO THE HITBOX GHOST · EXPORT</p>
            </div>
          </div>
          {onClose && (
            <button onClick={onClose} className="p-2 text-white/50 hover:text-white hover:bg-white/10 border border-transparent hover:border-white/15 transition-all ol-cut-sm">
              <X size={19} />
            </button>
          )}
        </div>

        <div className="grid md:grid-cols-[1.1fr_1fr] gap-5">
          <div ref={mountRef} className="ol-cut-sm border border-white/10 bg-gradient-to-b from-[#0b1220] via-[#0d1522] to-[#0a1018] h-[320px] md:h-[420px] overflow-hidden" />

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 pb-1.5 border-b border-white/10">
              <Upload size={12} className="text-cyan-300" />
              {preset ? (
                <span className="font-tech text-[9px] tracking-[0.3em] text-cyan-200/70">FIT TO: {activeId.toUpperCase()}</span>
              ) : (
                <span className="flex items-center gap-1 flex-wrap">
                  {CAR_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => setSelPreset(p.id)}
                      className={`ol-cut-sm px-2 py-0.5 font-display text-[9px] font-bold tracking-[0.12em] border transition-all ${
                        activeId === p.id ? "bg-emerald-400/90 text-[#022c22] border-emerald-200" : "bg-white/5 text-white/55 border-white/10 hover:text-white"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </span>
              )}
              {(["body", "wheel"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`ol-cut-sm px-2.5 py-0.5 font-display text-[9px] font-bold tracking-[0.14em] border transition-all ${
                    mode === m
                      ? "bg-cyan-400/90 text-[#04202b] border-cyan-200"
                      : "bg-white/5 text-white/50 border-white/10 hover:text-white"
                  }`}
                >
                  {m.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".glb,.gltf,.obj"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }}
              />
              <button
                onClick={() => fileRef.current?.click()}
                className="ol-cut-sm flex items-center gap-2 px-4 py-2 bg-white/5 border border-white/15 text-white/75 hover:text-white hover:border-cyan-300/50 font-display text-[10px] font-bold tracking-[0.18em] transition-all"
              >
                <Upload size={13} className="text-cyan-300" /> IMPORT MODEL
              </button>
              <span className="font-tech text-[8.5px] text-white/35 truncate">{modelName ?? "GLB · GLTF · OBJ"}</span>
            </div>

            <div className="grid grid-cols-1 gap-1.5 mt-1">
              <Slider label="X" value={xf.px} min={-1.5} max={1.5} step={0.01} onChange={(v) => set({ px: v })} />
              <Slider label="Y" value={xf.py} min={-1.5} max={1.5} step={0.01} onChange={(v) => set({ py: v })} />
              <Slider label="Z" value={xf.pz} min={-1.5} max={1.5} step={0.01} onChange={(v) => set({ pz: v })} />
              <Slider label="ROT X" value={xf.rx} min={-Math.PI} max={Math.PI} step={0.01} onChange={(v) => set({ rx: v })} />
              <Slider label="ROT Y" value={xf.ry} min={-Math.PI} max={Math.PI} step={0.01} onChange={(v) => set({ ry: v })} />
              <Slider label="ROT Z" value={xf.rz} min={-Math.PI} max={Math.PI} step={0.01} onChange={(v) => set({ rz: v })} />
              <Slider label="SCALE" value={xf.scale} min={0.2} max={3} step={0.01} onChange={(v) => set({ scale: v })} />
              <Slider label="SKEW XY" value={xf.sxy} min={-1} max={1} step={0.01} onChange={(v) => set({ sxy: v })} />
              <Slider label="SKEW XZ" value={xf.sxz} min={-1} max={1} step={0.01} onChange={(v) => set({ sxz: v })} />
              <Slider label="SKEW YZ" value={xf.syz} min={-1} max={1} step={0.01} onChange={(v) => set({ syz: v })} />
            </div>

            <div className="flex items-center gap-2 mt-1">
              <button onClick={() => setXf(DEFAULT_X)} className="ol-cut-sm flex items-center gap-1.5 px-3 py-1.5 bg-white/5 border border-white/10 text-white/55 hover:text-white font-tech text-[9px] tracking-[0.15em] transition-all">
                <RotateCcw size={11} /> RESET
              </button>
              <button
                onClick={onExport}
                className="ol-cut-sm flex items-center gap-2 px-4 py-1.5 bg-gradient-to-r from-cyan-400 to-sky-500 text-[#032430] font-display text-[10px] font-black tracking-[0.18em] hover:brightness-110 transition-all"
              >
                <Download size={12} /> EXPORT GLB + MANIFEST
              </button>
            </div>
            <p className="font-tech text-[8px] leading-relaxed tracking-[0.1em] text-white/30 mt-1">
              {status || "MODEL SPACE: +Z NOSE · +Y UP · ORIGIN AT AXLE CENTER. THE CYAN BOX IS THE REAL HITBOX - FIT INSIDE IT."}
            </p>
          </div>
        </div>
      </div>
  );

  if (onClose) {
    return (
      <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[3px] animate-fade-in p-4" onClick={onClose}>
        {page}
      </div>
    );
  }
  return <div className="h-full w-full overflow-y-auto ol-scroll p-4 md:p-6">{page}</div>;
}
