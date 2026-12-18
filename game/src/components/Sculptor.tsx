/* OpenLeague Sculptor - mold a car out of a solid block.
 * Voxel sculpting: the hitbox volume starts filled; drag to CARVE or ADD
 * with a spherical brush (optionally mirrored across X). Export the result
 * as a GLB + manifest for CARS_MODELS/. Visual only - physics untouched. */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { X, Hammer, Pickaxe, PlusCircle, RotateCcw, Download, FlipHorizontal2 } from "lucide-react";
import type { PresetInfo } from "../game/physics/rocketsim";
import { UU, type CarPresetId } from "../game/physics/constants";

interface SculptorProps {
  presetId: CarPresetId;
  preset: PresetInfo;
  onClose: () => void;
}

const VOX = 0.025; // voxel edge (2.5 cm)
const PALETTE = ["#2f7cf6", "#f26d21", "#e8edf4", "#94a3b8", "#22d3ee", "#fbbf24"];

function download(data: ArrayBuffer | string, name: string, mime: string) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Boundary-only voxel geometry: one quad per exposed face. */
function buildVoxelGeometry(occ: Uint8Array, nx: number, ny: number, nz: number, origin: THREE.Vector3): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const v = VOX;
  const at = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : occ[i + nx * (j + ny * k)]);
  const faces: [number[], number[]][] = [
    [[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 1]], [[0, -1, 0], [0, 0, 1]],
    [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]],
  ];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!at(i, j, k)) continue;
    for (const [n, t] of faces) {
      if (at(i + n[0], j + n[1], k + n[2])) continue; // face hidden
      const c = new THREE.Vector3(origin.x + (i + 0.5) * v, origin.y + (j + 0.5) * v, origin.z + (k + 0.5) * v);
      const nv = new THREE.Vector3(n[0], n[1], n[2]);
      const tv = new THREE.Vector3(t[0], t[1], t[2]);
      const bv = new THREE.Vector3().crossVectors(nv, tv);
      const base = pos.length / 3;
      for (const [sn, st] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = c.clone().addScaledVector(nv, v / 2).addScaledVector(tv, (sn * v) / 2).addScaledVector(bv, (st * v) / 2);
        pos.push(p.x, p.y, p.z);
        nor.push(nv.x, nv.y, nv.z);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

export default function Sculptor({ presetId, preset, onClose }: SculptorProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<"carve" | "add">("carve");
  const [radius, setRadius] = useState(0.12);
  const [mirror, setMirror] = useState(true);
  const [color, setColor] = useState(PALETTE[0]);
  const [count, setCount] = useState(0);
  const [status, setStatus] = useState("");
  const stateRef = useRef<{
    occ: Uint8Array; nx: number; ny: number; nz: number; origin: THREE.Vector3;
    mesh: THREE.InstancedMesh; instToVox: number[];
  } | null>(null);
  const toolRef = useRef(tool); toolRef.current = tool;
  const radiusRef = useRef(radius); radiusRef.current = radius;
  const mirrorRef = useRef(mirror); mirrorRef.current = mirror;

  const wid = preset.hitboxSize.y * UU;
  const hgt = preset.hitboxSize.z * UU;
  const len = preset.hitboxSize.x * UU;
  const oxc = -preset.hitboxOffset.y * UU;
  const oyc = preset.hitboxOffset.z * UU;
  const ozc = preset.hitboxOffset.x * UU;

  // ---------- scene setup ----------
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const nx = Math.round(wid / VOX), ny = Math.round(hgt / VOX), nz = Math.round(len / VOX);
    const origin = new THREE.Vector3(oxc - wid / 2, oyc - hgt / 2, ozc - len / 2);
    const occ = new Uint8Array(nx * ny * nz).fill(1); // start: SOLID BLOCK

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

    // hitbox ghost
    const ghost = new THREE.Group();
    const hb = new THREE.BoxGeometry(wid, hgt, len);
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(hb), new THREE.LineBasicMaterial({ color: "#22d3ee" }));
    wire.position.set(oxc, oyc, ozc);
    ghost.add(wire);
    scene.add(ghost);

    const mat = new THREE.MeshPhysicalMaterial({ color: PALETTE[0], roughness: 0.35, metalness: 0.15, clearcoat: 0.8, flatShading: true });
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(VOX, VOX, VOX), mat, nx * ny * nz);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    scene.add(mesh);

    const instToVox: number[] = [];
    const rebuild = () => {
      const m = new THREE.Matrix4();
      let c = 0;
      instToVox.length = 0;
      for (let vox = 0; vox < occ.length; vox++) {
        if (!occ[vox]) continue;
        const k = Math.floor(vox / (nx * ny));
        const j = Math.floor((vox - k * nx * ny) / nx);
        const i = vox - k * nx * ny - j * nx;
        m.makeTranslation(origin.x + (i + 0.5) * VOX, origin.y + (j + 0.5) * VOX, origin.z + (k + 0.5) * VOX);
        mesh.setMatrixAt(c, m);
        instToVox.push(vox);
        c++;
      }
      mesh.count = c;
      mesh.instanceMatrix.needsUpdate = true;
      setCount(c);
    };
    rebuild();
    stateRef.current = { occ, nx, ny, nz, origin, mesh, instToVox };

    // ---------- input: left drag sculpts, right drag orbits, wheel zooms ----------
    const ray = new THREE.Raycaster();
    const drag = { active: false, sculpt: false, x: 0, y: 0, id: 0, theta: Math.atan2(1.7, 2.1), phi: Math.asin((1.2 - 0.15) / Math.hypot(1.7, 1.2, 2.1)), dist: Math.hypot(1.7, 1.2, 2.1) };
    const lastHit = new THREE.Vector3();
    let hasLast = false;

    const brushAt = (p: THREE.Vector3) => {
      const s = stateRef.current!;
      const r = radiusRef.current;
      const carv = toolRef.current === "carve";
      const mir = mirrorRef.current;
      const i0 = Math.max(0, Math.floor((p.x - s.origin.x - r) / VOX));
      const i1 = Math.min(s.nx - 1, Math.ceil((p.x - s.origin.x + r) / VOX));
      const j0 = Math.max(0, Math.floor((p.y - s.origin.y - r) / VOX));
      const j1 = Math.min(s.ny - 1, Math.ceil((p.y - s.origin.y + r) / VOX));
      const k0 = Math.max(0, Math.floor((p.z - s.origin.z - r) / VOX));
      const k1 = Math.min(s.nz - 1, Math.ceil((p.z - s.origin.z + r) / VOX));
      const r2 = r * r;
      let changed = false;
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const cx = s.origin.x + (i + 0.5) * VOX, cy = s.origin.y + (j + 0.5) * VOX, cz = s.origin.z + (k + 0.5) * VOX;
        if ((cx - p.x) ** 2 + (cy - p.y) ** 2 + (cz - p.z) ** 2 > r2) continue;
        const v = carv ? 0 : 1;
        const idx = i + s.nx * (j + s.ny * k);
        if (s.occ[idx] !== v) { s.occ[idx] = v; changed = true; }
        if (mir) {
          const mi = s.nx - 1 - i;
          const midx = mi + s.nx * (j + s.ny * k);
          if (s.occ[midx] !== v) { s.occ[midx] = v; changed = true; }
        }
      }
      if (changed) {
        // rebuild instance list
        const m = new THREE.Matrix4();
        const s2 = stateRef.current!;
        let c = 0;
        s2.instToVox.length = 0;
        for (let vox = 0; vox < s2.occ.length; vox++) {
          if (!s2.occ[vox]) continue;
          const k = Math.floor(vox / (s2.nx * s2.ny));
          const j = Math.floor((vox - k * s2.nx * s2.ny) / s2.nx);
          const i = vox - k * s2.nx * s2.ny - j * s2.nx;
          m.makeTranslation(s2.origin.x + (i + 0.5) * VOX, s2.origin.y + (j + 0.5) * VOX, s2.origin.z + (k + 0.5) * VOX);
          s2.mesh.setMatrixAt(c, m);
          s2.instToVox.push(vox);
          c++;
        }
        s2.mesh.count = c;
        s2.mesh.instanceMatrix.needsUpdate = true;
        setCount(c);
      }
    };

    const hitPoint = (e: PointerEvent): THREE.Vector3 | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, cam);
      const hits = ray.intersectObject(mesh);
      const h = hits[0];
      return h ? h.point.clone() : null;
    };

    const sculptAt = (p: THREE.Vector3) => {
      if (hasLast) {
        // stamp along the segment so fast drags don't leave gaps
        const d = lastHit.distanceTo(p);
        const steps = Math.max(1, Math.ceil(d / (VOX * 2)));
        for (let s = 0; s <= steps; s++) brushAt(lastHit.clone().lerp(p, s / steps));
      } else brushAt(p);
      lastHit.copy(p);
      hasLast = true;
    };

    const onDown = (e: PointerEvent) => {
      drag.active = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.id = e.pointerId;
      drag.sculpt = e.button === 0 && !e.altKey;
      if (!drag.sculpt) {
        drag.dist = cam.position.length();
        drag.theta = Math.atan2(cam.position.x, cam.position.z);
        drag.phi = Math.asin(THREE.MathUtils.clamp((cam.position.y - 0.15) / drag.dist, -1, 1));
      }
      hasLast = false;
      if (drag.sculpt) {
        const p = hitPoint(e);
        if (p) sculptAt(p);
      }
      renderer.domElement.style.cursor = drag.sculpt ? "crosshair" : "grabbing";
      try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    };
    const onMove = (e: PointerEvent) => {
      if (!drag.active || e.pointerId !== drag.id) return;
      if (drag.sculpt) {
        const p = hitPoint(e);
        if (p) sculptAt(p);
        return;
      }
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.theta -= dx * 0.008;
      drag.phi = THREE.MathUtils.clamp(drag.phi + dy * 0.006, -0.2, 1.3);
      cam.position.set(
        drag.dist * Math.cos(drag.phi) * Math.sin(drag.theta),
        drag.dist * Math.sin(drag.phi) + 0.15,
        drag.dist * Math.cos(drag.phi) * Math.cos(drag.theta),
      );
      cam.lookAt(0, 0.15, 0);
    };
    const onUp = () => { drag.active = false; hasLast = false; renderer.domElement.style.cursor = "crosshair"; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cam.position.setLength(THREE.MathUtils.clamp(cam.position.length() * (1 + e.deltaY * 0.0012), 1.2, 7));
      cam.lookAt(0, 0.15, 0);
    };
    const onCtx = (e: Event) => e.preventDefault();

    renderer.domElement.style.cursor = "crosshair";
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointercancel", onUp);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
    renderer.domElement.addEventListener("contextmenu", onCtx);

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
    const animate = () => { renderer.render(scene, cam); raf = requestAnimationFrame(animate); };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointercancel", onUp);
      renderer.domElement.removeEventListener("wheel", onWheel);
      renderer.domElement.removeEventListener("contextmenu", onCtx);
      renderer.dispose();
      renderer.domElement.remove();
      stateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // live color
  const setColorLive = (c: string) => {
    setColor(c);
    const s = stateRef.current;
    if (s) ((s.mesh.material) as THREE.MeshPhysicalMaterial).color.set(c);
  };

  const resetBlock = () => {
    const s = stateRef.current;
    if (!s) return;
    s.occ.fill(1);
    forceRebuild();
  };
  const clearAll = () => {
    const s = stateRef.current;
    if (!s) return;
    s.occ.fill(0);
    forceRebuild();
  };
  const forceRebuild = () => {
    const s = stateRef.current;
    if (!s) return;
    // reuse the sculpt rebuild by carving nothing: simplest = re-set matrices
    const m = new THREE.Matrix4();
    let c = 0;
    s.instToVox.length = 0;
    for (let vox = 0; vox < s.occ.length; vox++) {
      if (!s.occ[vox]) continue;
      const k = Math.floor(vox / (s.nx * s.ny));
      const j = Math.floor((vox - k * s.nx * s.ny) / s.nx);
      const i = vox - k * s.nx * s.ny - j * s.nx;
      m.makeTranslation(s.origin.x + (i + 0.5) * VOX, s.origin.y + (j + 0.5) * VOX, s.origin.z + (k + 0.5) * VOX);
      s.mesh.setMatrixAt(c, m);
      s.instToVox.push(vox);
      c++;
    }
    s.mesh.count = c;
    s.mesh.instanceMatrix.needsUpdate = true;
    setCount(c);
  };

  const onExport = () => {
    const s = stateRef.current;
    if (!s) return;
    if (count === 0) { setStatus("NOTHING LEFT TO EXPORT"); return; }
    const geo = buildVoxelGeometry(s.occ, s.nx, s.ny, s.nz, s.origin);
    const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, metalness: 0.15 }));
    new GLTFExporter().parse(
      mesh,
      (result) => {
        const data = result instanceof ArrayBuffer ? result : new TextEncoder().encode(JSON.stringify(result)).buffer;
        const fileName = presetId + "_sculpt.glb";
        download(data, fileName, "model/gltf-binary");
        const manifest = { models: [{ preset: presetId, file: fileName, scale: 1, offset: [0, 0, 0], rotation: [0, 0, 0], hideWheels: false }] };
        download(JSON.stringify(manifest, null, 2), "manifest.json", "application/json");
        setStatus("EXPORTED - PUT BOTH FILES IN CARS_MODELS/");
      },
      () => setStatus("EXPORT FAILED"),
      { binary: true },
    );
  };

  const btn = "ol-cut-sm flex items-center gap-1.5 px-2.5 py-1.5 border font-tech text-[8.5px] tracking-[0.15em] transition-all";

  return (
    <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-[3px] animate-fade-in p-4" onClick={onClose}>
      <div className="ol-plate ol-cut w-full max-w-5xl max-h-[94vh] overflow-y-auto ol-scroll p-5 md:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-400/15 border border-amber-300/30 ol-cut-sm">
              <Hammer size={18} className="text-amber-300" />
            </div>
            <div>
              <h2 className="font-display font-black text-lg md:text-xl text-white tracking-wide">SCULPT · {presetId.toUpperCase()}</h2>
              <p className="font-tech text-[8px] tracking-[0.3em] text-white/35">CARVE THE BLOCK · RIGHT-DRAG ORBITS · SCROLL ZOOMS</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-white/50 hover:text-white hover:bg-white/10 border border-transparent hover:border-white/15 transition-all ol-cut-sm">
            <X size={19} />
          </button>
        </div>

        <div className="grid md:grid-cols-[1.2fr_1fr] gap-5">
          <div ref={mountRef} className="ol-cut-sm border border-white/10 bg-gradient-to-b from-[#0b1220] via-[#0d1522] to-[#0a1018] h-[320px] md:h-[440px] overflow-hidden touch-none" />

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1">
              <button onClick={() => setTool("carve")} className={`${btn} ${tool === "carve" ? "bg-rose-400/90 text-[#2b0505] border-rose-200" : "bg-white/5 text-white/55 border-white/10 hover:text-white"}`}>
                <Pickaxe size={11} /> CARVE
              </button>
              <button onClick={() => setTool("add")} className={`${btn} ${tool === "add" ? "bg-emerald-400/90 text-[#022c22] border-emerald-200" : "bg-white/5 text-white/55 border-white/10 hover:text-white"}`}>
                <PlusCircle size={11} /> ADD
              </button>
              <button onClick={() => setMirror(!mirror)} className={`${btn} ${mirror ? "bg-cyan-400/90 text-[#04202b] border-cyan-200" : "bg-white/5 text-white/55 border-white/10 hover:text-white"}`}>
                <FlipHorizontal2 size={11} /> MIRROR
              </button>
              <span className="ml-auto font-tech text-[9px] text-white/40 tabular-nums">{count} VOX</span>
            </div>

            <label className="flex items-center gap-2">
              <span className="w-15 shrink-0 font-tech text-[8.5px] tracking-[0.15em] text-white/45">BRUSH</span>
              <input type="range" min={0.05} max={0.35} step={0.01} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="ol-range flex-1" />
              <span className="w-12 text-right font-tech text-[9px] text-amber-200/80 tabular-nums">{radius.toFixed(2)}</span>
            </label>

            <div className="flex items-center gap-1.5">
              <span className="font-tech text-[8.5px] tracking-[0.2em] text-white/40">COLOR</span>
              {PALETTE.map((c) => (
                <button key={c} onClick={() => setColorLive(c)} className={`w-4 h-4 rounded-sm border ${color === c ? "border-white" : "border-white/20"}`} style={{ background: c }} />
              ))}
            </div>

            <div className="flex items-center gap-1 mt-1">
              <button onClick={resetBlock} className={`${btn} bg-white/5 text-white/55 border-white/10 hover:text-white`}><RotateCcw size={11} /> REFILL</button>
              <button onClick={clearAll} className={`${btn} bg-white/5 text-white/55 border-white/10 hover:text-white`}>CLEAR</button>
              <button onClick={onExport} className="ol-cut-sm ml-auto flex items-center gap-2 px-4 py-1.5 bg-gradient-to-r from-cyan-400 to-sky-500 text-[#032430] font-display text-[10px] font-black tracking-[0.18em] hover:brightness-110 transition-all">
                <Download size={12} /> EXPORT
              </button>
            </div>
            <p className="font-tech text-[8px] leading-relaxed tracking-[0.1em] text-white/30 mt-1">
              {status || "DRAG ON THE BLOCK TO CARVE (OR ADD WITH THE ADD TOOL). THE CYAN CAGE IS THE REAL HITBOX - STAY INSIDE IT."}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
