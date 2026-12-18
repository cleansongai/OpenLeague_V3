/* OpenLeague Model Lab - a tiny 3D modeler for car + wheel bodies.
 * Parts-based (Blender-lite): add primitives or import meshes, select a part,
 * then DRAG in the view to move/rotate/scale/skew it (axis-locked or free),
 * scroll to zoom, drag empty space to orbit. Colors, mirror, duplicate,
 * delete, and export the assembly as GLB + manifest for CARS_MODELS/.
 * Physics is never touched: this only produces visuals. */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { X, FlaskConical, Upload, Download, RotateCcw, Box, Circle, Cylinder, Cone, Triangle, Copy, Trash2, FlipHorizontal2, Move, RotateCw, Maximize2, Hammer } from "lucide-react";
import type { PresetInfo } from "../game/physics/rocketsim";
import { CAR_PRESETS, UU, type CarPresetId } from "../game/physics/constants";
import { PRESET_TABLE } from "../game/presetTable";
import Sculptor from "./Sculptor";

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

type PartKind = "box" | "sphere" | "cyl" | "cone" | "wedge" | "import";
type TransformMode = "move" | "rotate" | "scale" | "skew";
type Axis = "x" | "y" | "z" | "all";

interface Part {
  id: number;
  kind: PartKind;
  name: string;
  color: string;
  xf: Xform;
}

const PALETTE = ["#2f7cf6", "#f26d21", "#e8edf4", "#0b0f16", "#94a3b8", "#fbbf24", "#22d3ee"];

function composeMatrix(x: Xform): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeTranslation(x.px, x.py, x.pz);
  const rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x.rx, x.ry, x.rz, "YXZ"));
  const shear = new THREE.Matrix4().set(1, x.sxy, x.sxz, 0, 0, 1, x.syz, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  const sc = new THREE.Matrix4().makeScale(x.scale, x.scale, x.scale);
  return m.multiply(rot).multiply(shear).multiply(sc);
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

function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat) mat.dispose();
  });
}

export default function ModelLab({ presetId, preset, onClose }: ModelLabProps) {
  const [selPreset, setSelPreset] = useState<CarPresetId>("octane");
  const activeId: CarPresetId = presetId ?? selPreset;
  const activePreset: PresetInfo = preset ?? PRESET_TABLE[activeId];
  const standalone = !onClose;

  const mountRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const viewRef = useRef<{ scene: THREE.Scene; group: THREE.Group; ghost: THREE.Group; renderer: THREE.WebGLRenderer; cam: THREE.PerspectiveCamera } | null>(null);
  const objectsRef = useRef(new Map<number, THREE.Object3D>());
  const pendingImportsRef = useRef(new Map<number, THREE.Object3D>());
  const nextIdRef = useRef(1);
  const [parts, setParts] = useState<Part[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mode, setMode] = useState<"body" | "wheel">("body");
  const [tMode, setTMode] = useState<TransformMode>("move");
  const [axis, setAxis] = useState<Axis>("all");
  const [status, setStatus] = useState<string>("");
  const [sculptOpen, setSculptOpen] = useState(false);

  // refs mirror state for the canvas event handlers (installed once)
  const tModeRef = useRef(tMode); tModeRef.current = tMode;
  const axisRef = useRef(axis); axisRef.current = axis;
  const selectedRef = useRef(selectedId); selectedRef.current = selectedId;
  const partsRef = useRef(parts); partsRef.current = parts;

  const selected = parts.find((p) => p.id === selectedId) ?? null;

  const addPart = (kind: PartKind, name?: string) =>
    setParts((prev) => {
      const id = nextIdRef.current++;
      setSelectedId(id);
      return [...prev, { id, kind, name: name ?? kind.toUpperCase(), color: kind === "import" ? "#e8edf4" : PALETTE[prev.length % 4], xf: { ...DEFAULT_X } }];
    });

  const removePart = (id: number) => setParts((prev) => prev.filter((p) => p.id !== id));

  const duplicatePart = (id: number) =>
    setParts((prev) => {
      const src = prev.find((p) => p.id === id);
      if (!src) return prev;
      const nid = nextIdRef.current++;
      const obj = objectsRef.current.get(id);
      if (obj) pendingImportsRef.current.set(nid, obj.clone(true));
      setSelectedId(nid);
      return [...prev, { ...src, id: nid, xf: { ...src.xf } }];
    });

  const mirrorPart = (id: number) =>
    setParts((prev) => {
      const src = prev.find((p) => p.id === id);
      if (!src) return prev;
      const nid = nextIdRef.current++;
      const obj = objectsRef.current.get(id);
      if (obj) pendingImportsRef.current.set(nid, obj.clone(true));
      setSelectedId(nid);
      return [...prev, { ...src, id: nid, xf: { ...src.xf, px: -src.xf.px, ry: -src.xf.ry, rz: -src.xf.rz } }];
    });

  // ---------- scene: once ----------
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.cursor = "grab";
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
    const group = new THREE.Group();
    scene.add(group);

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

    /* ---------- direct manipulation: drag = transform, scroll = zoom ---------- */
    const drag = { active: false, x: 0, y: 0, id: 0, xf0: null as Xform | null, orbiting: false, theta: 0.7, phi: 0.35, dist: cam.position.length() };
    const applyDrag = (e: PointerEvent) => {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      cam.updateMatrixWorld();
      const camRight = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const camUp = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      // world units per screen pixel at the model plane
      const wpp = (2 * cam.position.length() * Math.tan((cam.fov * Math.PI) / 360)) / renderer.domElement.clientHeight;

      if (drag.orbiting) {
        drag.theta -= dx * 0.008;
        drag.phi = THREE.MathUtils.clamp(drag.phi + dy * 0.006, -0.2, 1.3);
        const d = drag.dist;
        cam.position.set(d * Math.cos(drag.phi) * Math.sin(drag.theta), d * Math.sin(drag.phi) + 0.15, d * Math.cos(drag.phi) * Math.cos(drag.theta));
        cam.lookAt(0, 0.15, 0);
        return;
      }
      const id = selectedRef.current;
      if (id === null || !drag.xf0) return;
      const tm = tModeRef.current;
      const ax = axisRef.current;
      const a = ax === "x" ? new THREE.Vector3(1, 0, 0) : ax === "y" ? new THREE.Vector3(0, 1, 0) : ax === "z" ? new THREE.Vector3(0, 0, 1) : null;
      const next: Xform = { ...drag.xf0 };

      if (tm === "move") {
        if (!a) {
          next.px += dx * wpp * camRight.x;
          next.pz += dx * wpp * camRight.z;
          next.py -= dy * wpp;
        } else {
          const sx = a.dot(camRight), sy = a.dot(camUp);
          const denom = sx * sx + sy * sy || 1;
          const delta = ((dx * sx) - (dy * sy)) / denom * wpp;
          next.px += a.x * delta;
          next.py += a.y * delta;
          next.pz += a.z * delta;
        }
      } else if (tm === "rotate") {
        const k = dx * 0.012;
        if (ax === "x") next.rx += k;
        else if (ax === "z") next.rz += k;
        else next.ry += k; // ALL rotates around the vertical axis
      } else if (tm === "scale") {
        next.scale = THREE.MathUtils.clamp(drag.xf0.scale * (1 + dx * 0.008), 0.2, 3);
      } else {
        const k = dx * 0.005;
        if (ax === "x") next.syz += k;
        else if (ax === "z") next.sxy += k;
        else next.sxz += k;
      }
      setParts((prev) => prev.map((p) => (p.id === id ? { ...p, xf: next } : p)));
      drag.xf0 = next; // accumulate: the next move continues from here
    };

    const onDown = (e: PointerEvent) => {
      drag.active = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.id = e.pointerId;
      // orbit: right button, Alt, or left-drag with nothing selected
      drag.orbiting = e.button === 2 || e.altKey || selectedRef.current === null;
      if (drag.orbiting) {
        // pick up from where the camera actually is (no jump)
        const d = cam.position.length();
        drag.dist = d;
        drag.theta = Math.atan2(cam.position.x, cam.position.z);
        drag.phi = Math.asin(THREE.MathUtils.clamp((cam.position.y - 0.15) / d, -1, 1));
      }
      const p = partsRef.current.find((q) => q.id === selectedRef.current);
      drag.xf0 = p ? { ...p.xf } : null;
      renderer.domElement.style.cursor = "grabbing";
      try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    };
    const onCtxMenu = (e: Event) => e.preventDefault();
    const onMove = (e: PointerEvent) => { if (drag.active && e.pointerId === drag.id) applyDrag(e); };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== drag.id) return;
      drag.active = false;
      drag.xf0 = null;
      renderer.domElement.style.cursor = "grab";
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const d = THREE.MathUtils.clamp(cam.position.length() * (1 + e.deltaY * 0.0012), 1.4, 7);
      cam.position.setLength(d);
      drag.dist = d;
      cam.lookAt(0, 0.15, 0);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointercancel", onUp);
    renderer.domElement.addEventListener("contextmenu", onCtxMenu);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

    let raf = 0;
    const animate = () => {
      renderer.render(scene, cam);
      raf = requestAnimationFrame(animate);
    };
    animate();

    viewRef.current = { scene, group, ghost, renderer, cam };
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointercancel", onUp);
      renderer.domElement.removeEventListener("contextmenu", onCtxMenu);
      renderer.domElement.removeEventListener("wheel", onWheel);
      for (const obj of objectsRef.current.values()) disposeObject(obj);
      objectsRef.current.clear();
      renderer.dispose();
      renderer.domElement.remove();
      viewRef.current = null;
    };
  }, []);

  // ---------- hitbox ghost (body box or wheel cylinder) ----------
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

  // ---------- part objects: create/reconcile + apply transforms ----------
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const group = view.group;
    for (const [id, obj] of objectsRef.current) {
      if (!parts.some((p) => p.id === id)) {
        group.remove(obj);
        disposeObject(obj);
        objectsRef.current.delete(id);
      }
    }
    const len = activePreset.hitboxSize.x * UU;
    const wid = activePreset.hitboxSize.y * UU;
    const hgt = activePreset.hitboxSize.z * UU;
    for (const p of parts) {
      let obj = objectsRef.current.get(p.id);
      if (!obj) {
        obj = pendingImportsRef.current.get(p.id) ?? createPrimitive(p.kind, wid, hgt, len);
        pendingImportsRef.current.delete(p.id);
        objectsRef.current.set(p.id, obj);
        group.add(obj);
      }
      if (p.kind !== "import" && (obj as THREE.Mesh).isMesh) {
        ((obj as THREE.Mesh).material as THREE.MeshStandardMaterial).color.set(p.color);
      }
      obj.matrixAutoUpdate = false;
      obj.matrix.copy(composeMatrix(p.xf));
      obj.matrixWorldNeedsUpdate = true;
    }
  }, [parts, activePreset]);

  function createPrimitive(kind: PartKind, wid: number, hgt: number, len: number): THREE.Object3D {
    const mat = new THREE.MeshPhysicalMaterial({ color: "#9fb6d4", roughness: 0.32, metalness: 0.2, clearcoat: 0.8, flatShading: true });
    let geo: THREE.BufferGeometry;
    switch (kind) {
      case "sphere": geo = new THREE.SphereGeometry(hgt * 0.22, 20, 14); break;
      case "cyl": {
        geo = new THREE.CylinderGeometry(hgt * 0.2, hgt * 0.2, wid * 0.12, 18);
        geo.rotateZ(Math.PI / 2);
        break;
      }
      case "cone": geo = new THREE.ConeGeometry(hgt * 0.2, len * 0.12, 18); break;
      case "wedge": {
        const s = new THREE.Shape();
        s.moveTo(-len * 0.08, 0);
        s.lineTo(len * 0.08, 0);
        s.lineTo(len * 0.08, hgt * 0.22);
        s.closePath();
        geo = new THREE.ExtrudeGeometry(s, { depth: wid * 0.3, bevelEnabled: false });
        geo.rotateY(-Math.PI / 2);
        geo.translate(wid * 0.15, 0, 0);
        break;
      }
      default: geo = new THREE.BoxGeometry(wid * 0.35, hgt * 0.3, len * 0.14);
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    return mesh;
  }

  // ---------- import ----------
  const onFile = async (file: File) => {
    const name = file.name.toLowerCase();
    let obj: THREE.Object3D | null = null;
    try {
      if (name.endsWith(".glb") || name.endsWith(".gltf")) {
        const buf = await file.arrayBuffer();
        const gltf = await new Promise<{ scene: THREE.Group }>((res, rej) => new GLTFLoader().parse(buf, "", res as never, rej));
        obj = gltf.scene;
      } else if (name.endsWith(".obj")) {
        obj = new OBJLoader().parse(await file.text());
      } else {
        setStatus("UNSUPPORTED FILE - USE .GLB, .GLTF OR .OBJ");
        return;
      }
    } catch {
      setStatus("COULD NOT READ THAT FILE");
      return;
    }
    const id = nextIdRef.current++;
    pendingImportsRef.current.set(id, obj);
    setSelectedId(id);
    setParts((prev) => [...prev, { id, kind: "import", name: file.name, color: "#e8edf4", xf: { ...DEFAULT_X } }]);
    setStatus("IMPORTED - DRAG IN THE VIEW TO FIT IT");
  };

  // ---------- export ----------
  const onExport = () => {
    if (parts.length === 0) { setStatus("ADD OR IMPORT A PART FIRST"); return; }
    const baked = new THREE.Group();
    for (const p of parts) {
      const obj = objectsRef.current.get(p.id);
      if (!obj) continue;
      obj.updateMatrixWorld(true);
      obj.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const g = mesh.geometry.clone();
        g.applyMatrix4(mesh.matrixWorld);
        g.computeVertexNormals();
        const mat = Array.isArray(mesh.material) ? mesh.material[0].clone() : mesh.material.clone();
        baked.add(new THREE.Mesh(g, mat));
      });
    }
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

  useEffect(() => {
    if (!onClose) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.code === "Escape") { e.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", onEsc, true);
    return () => window.removeEventListener("keydown", onEsc, true);
  }, [onClose]);

  const toolBtn = "ol-cut-sm flex items-center gap-1.5 px-2.5 py-1.5 bg-white/5 border border-white/10 text-white/60 hover:text-white hover:border-cyan-300/40 font-tech text-[8.5px] tracking-[0.15em] transition-all";
  const modeBtn = (m: TransformMode, icon: React.ReactNode, label: string) => (
    <button
      onClick={() => setTMode(m)}
      className={`ol-cut-sm flex items-center gap-1 px-2 py-1 border font-tech text-[8.5px] tracking-[0.12em] transition-all ${
        tMode === m ? "bg-amber-400/90 text-[#241300] border-amber-200" : "bg-white/5 text-white/55 border-white/10 hover:text-white"
      }`}
    >
      {icon} {label}
    </button>
  );

  const page = (
      <div className="ol-plate ol-cut w-full max-w-6xl mx-auto p-5 md:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-cyan-400/15 border border-cyan-300/30 ol-cut-sm">
              <FlaskConical size={18} className="text-cyan-300" />
            </div>
            <div>
              <h2 className="font-display font-black text-lg md:text-xl text-white tracking-wide">MODEL LAB</h2>
              <p className="font-tech text-[8px] tracking-[0.3em] text-white/35">BUILD · DRAG TO FIT · SCROLL TO ZOOM · EXPORT</p>
            </div>
          </div>
          {onClose && (
            <button onClick={onClose} className="p-2 text-white/50 hover:text-white hover:bg-white/10 border border-transparent hover:border-white/15 transition-all ol-cut-sm">
              <X size={19} />
            </button>
          )}
        </div>

        <div className="grid md:grid-cols-[1.1fr_1fr] gap-5">
          <div ref={mountRef} className="ol-cut-sm border border-white/10 bg-gradient-to-b from-[#0b1220] via-[#0d1522] to-[#0a1018] h-[320px] md:h-[460px] overflow-hidden touch-none" />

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
              <span className="ml-auto flex gap-1">
                {(["body", "wheel"] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    className={`ol-cut-sm px-2.5 py-0.5 font-display text-[9px] font-bold tracking-[0.14em] border transition-all ${
                      mode === m ? "bg-cyan-400/90 text-[#04202b] border-cyan-200" : "bg-white/5 text-white/50 border-white/10 hover:text-white"
                    }`}
                  >
                    {m.toUpperCase()}
                  </button>
                ))}
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              <button className={toolBtn} onClick={() => addPart("box")}><Box size={11} /> BOX</button>
              <button className={toolBtn} onClick={() => addPart("sphere")}><Circle size={11} /> SPHERE</button>
              <button className={toolBtn} onClick={() => addPart("cyl")}><Cylinder size={11} /> CYL</button>
              <button className={toolBtn} onClick={() => addPart("cone")}><Cone size={11} /> CONE</button>
              <button className={toolBtn} onClick={() => addPart("wedge")}><Triangle size={11} /> WEDGE</button>
              <button className={toolBtn} onClick={() => fileRef.current?.click()}><Upload size={11} /> IMPORT</button>
              <button className={toolBtn} onClick={() => setSculptOpen(true)}><Hammer size={11} /> SCULPT</button>
              <input
                ref={fileRef} type="file" accept=".glb,.gltf,.obj" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }}
              />
            </div>

            <div className="max-h-32 overflow-y-auto ol-scroll flex flex-col gap-0.5">
              {parts.length === 0 && (
                <div className="font-tech text-[8.5px] tracking-[0.15em] text-white/30 py-2">
                  NOTHING YET - ADD A PRIMITIVE ABOVE OR IMPORT A MODEL
                </div>
              )}
              {parts.map((p) => (
                <div
                  key={p.id}
                  className={`flex items-center gap-1.5 px-2 py-1 ol-cut-sm border cursor-pointer ${
                    selectedId === p.id ? "bg-cyan-400/15 border-cyan-300/45" : "bg-white/[0.03] border-white/10 hover:border-white/25"
                  }`}
                  onClick={() => setSelectedId(p.id)}
                >
                  <span className="w-2.5 h-2.5 rounded-sm border border-white/25" style={{ background: p.color }} />
                  <span className="flex-1 min-w-0 truncate font-tech text-[9px] tracking-[0.1em] text-white/70">{p.name}</span>
                  <button className="text-white/35 hover:text-cyan-300" title="Duplicate" onClick={(e) => { e.stopPropagation(); duplicatePart(p.id); }}><Copy size={11} /></button>
                  <button className="text-white/35 hover:text-amber-300" title="Mirror X" onClick={(e) => { e.stopPropagation(); mirrorPart(p.id); }}><FlipHorizontal2 size={11} /></button>
                  <button className="text-white/35 hover:text-rose-400" title="Delete" onClick={(e) => { e.stopPropagation(); removePart(p.id); }}><Trash2 size={11} /></button>
                </div>
              ))}
            </div>

            {selected ? (
              <>
                <div className="flex items-center gap-1.5 pt-1">
                  <span className="font-tech text-[8.5px] tracking-[0.2em] text-white/40">COLOR</span>
                  {PALETTE.map((c) => (
                    <button
                      key={c}
                      onClick={() => setParts((prev) => prev.map((p) => (p.id === selected.id ? { ...p, color: c } : p)))}
                      className={`w-4 h-4 rounded-sm border ${selected.color === c ? "border-white" : "border-white/20"}`}
                      style={{ background: c }}
                    />
                  ))}
                  <button className="ml-auto flex items-center gap-1 font-tech text-[8.5px] tracking-[0.15em] text-white/35 hover:text-white" onClick={() => setParts((prev) => prev.map((p) => (p.id === selected.id ? { ...p, xf: { ...DEFAULT_X } } : p)))}>
                    <RotateCcw size={10} /> RESET
                  </button>
                </div>

                {/* direct-manipulation controls: drag in the view */}
                <div className="flex items-center gap-1 flex-wrap">
                  {modeBtn("move", <Move size={11} />, "MOVE")}
                  {modeBtn("rotate", <RotateCw size={11} />, "ROTATE")}
                  {modeBtn("scale", <Maximize2 size={11} />, "SCALE")}
                  {modeBtn("skew", <Triangle size={11} />, "SKEW")}
                  <span className="w-px h-4 bg-white/15 mx-1" />
                  {(["x", "y", "z", "all"] as Axis[]).map((a) => (
                    <button
                      key={a}
                      onClick={() => setAxis(a)}
                      className={`ol-cut-sm px-2 py-1 border font-tech text-[8.5px] tracking-[0.12em] transition-all ${
                        axis === a ? "bg-cyan-400/90 text-[#04202b] border-cyan-200" : "bg-white/5 text-white/55 border-white/10 hover:text-white"
                      }`}
                    >
                      {a.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="font-tech text-[8.5px] tracking-[0.12em] text-white/40 tabular-nums border border-white/10 bg-black/25 px-2 py-1 ol-cut-sm">
                  POS {selected.xf.px.toFixed(2)} {selected.xf.py.toFixed(2)} {selected.xf.pz.toFixed(2)}
                  {"  ·  "}ROT {selected.xf.rx.toFixed(2)} {selected.xf.ry.toFixed(2)} {selected.xf.rz.toFixed(2)}
                  {"  ·  "}SCL {selected.xf.scale.toFixed(2)}
                  {"  ·  "}SKW {selected.xf.sxy.toFixed(2)} {selected.xf.sxz.toFixed(2)} {selected.xf.syz.toFixed(2)}
                </div>
              </>
            ) : (
              <div className="font-tech text-[8.5px] tracking-[0.15em] text-white/30 py-1">SELECT A PART TO EDIT · DRAG EMPTY SPACE TO ORBIT · SCROLL TO ZOOM</div>
            )}

            <div className="flex items-center gap-2 mt-1">
              <button
                onClick={onExport}
                className="ol-cut-sm flex items-center gap-2 px-4 py-1.5 bg-gradient-to-r from-cyan-400 to-sky-500 text-[#032430] font-display text-[10px] font-black tracking-[0.18em] hover:brightness-110 transition-all"
              >
                <Download size={12} /> EXPORT GLB + MANIFEST
              </button>
            </div>
            <p className="font-tech text-[8px] leading-relaxed tracking-[0.1em] text-white/30 mt-1">
              {status || "MODEL SPACE: +Z NOSE · +Y UP · ORIGIN AT AXLE CENTER. THE CYAN GHOST IS THE REAL HITBOX."}
            </p>
          </div>
        </div>

        {sculptOpen && <Sculptor presetId={activeId} preset={activePreset} onClose={() => setSculptOpen(false)} />}
      </div>
  );

  if (standalone) {
    return <div className="h-full w-full overflow-y-auto ol-scroll p-4 md:p-6">{page}</div>;
  }
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[3px] animate-fade-in p-4" onClick={onClose}>
      {page}
    </div>
  );
}
