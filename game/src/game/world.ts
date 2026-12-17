/* OpenLeague world — 1:1 visual rendering of the exact Bullet BVH Soccar
 * collision mesh exported from RocketSim WASM, styled with clean minimalist
 * flat-color geometry so every ramp, corner, and goal post reads accurately. */
import * as THREE from "three";
import { ARENA, ARENA_UU, GOAL_DIMS, BALL_DIMS, UU } from "./physics/constants";
import { MESH_PARTS, type MeshPartData, type RocketSimRuntime } from "./physics/rocketsim";

export const FIELD = {
  LENGTH: ARENA.HALF_LENGTH * 2,
  WIDTH: ARENA.HALF_WIDTH * 2,
  APRON: 10, // covers the full 8.8 m goal recess floor
  WALL_HEIGHT: ARENA.CEILING,
};
export const GOAL = { HALF_W: GOAL_DIMS.HALF_W, HEIGHT: GOAL_DIMS.HEIGHT, DEPTH: GOAL_DIMS.DEPTH };
export const BALL = { R: BALL_DIMS.R, REST: BALL_DIMS.RESTITUTION, MAX_SPEED: BALL_DIMS.MAX_SPEED };

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return { c, g: c.getContext("2d")! };
}

function floorTexture(): THREE.CanvasTexture {
  const totalL = FIELD.LENGTH + FIELD.APRON * 2;
  const totalW = FIELD.WIDTH + FIELD.APRON * 2;
  const PXM = 1536 / totalL;
  const W = 1536;
  const H = Math.round(PXM * totalW);
  const { c, g } = makeCanvas(W, H);

  // Clean flat pitch base with subtle alternating stripes for speed sense
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#1c2633");
  bg.addColorStop(0.5, "#17202c");
  bg.addColorStop(1, "#1c2633");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  for (let i = 0; i < 16; i += 2) {
    g.fillStyle = "rgba(255,255,255,0.025)";
    g.fillRect((i * W) / 16, 0, W / 16, H);
  }
  // Subtle spatial grid (every 512 uu = 5.12 m) for exact speed/distance reading
  const m = FIELD.APRON * PXM;
  const fw = W - m * 2;
  const fh = H - m * 2;
  const mapX = (x: number) => m + ((x + FIELD.LENGTH / 2) / FIELD.LENGTH) * fw;
  const mapY = (z: number) => m + ((z + FIELD.WIDTH / 2) / FIELD.WIDTH) * fh;

  g.strokeStyle = "rgba(255,255,255,0.045)";
  g.lineWidth = 1;
  for (let x = -ARENA.HALF_LENGTH; x <= ARENA.HALF_LENGTH + 0.01; x += 5.12) {
    g.beginPath(); g.moveTo(mapX(x), 0); g.lineTo(mapX(x), H); g.stroke();
  }
  for (let z = -ARENA.HALF_WIDTH; z <= ARENA.HALF_WIDTH + 0.01; z += 5.12) {
    g.beginPath(); g.moveTo(0, mapY(z)); g.lineTo(W, mapY(z)); g.stroke();
  }

  // Team half tints (Blue = -X, Orange = +X)
  const tintL = g.createLinearGradient(0, 0, W * 0.52, 0);
  tintL.addColorStop(0, "rgba(47,140,255,0.26)");
  tintL.addColorStop(1, "rgba(47,140,255,0)");
  g.fillStyle = tintL; g.fillRect(0, 0, W / 2, H);
  const tintR = g.createLinearGradient(W, 0, W * 0.48, 0);
  tintR.addColorStop(0, "rgba(251,122,30,0.26)");
  tintR.addColorStop(1, "rgba(251,122,30,0)");
  g.fillStyle = tintR; g.fillRect(W / 2, 0, W / 2, H);

  // Goal recess floor tint (exact 8.8 m deep)
  const gxL = mapX(-ARENA.HALF_LENGTH - GOAL.DEPTH);
  const gxL0 = mapX(-ARENA.HALF_LENGTH);
  const gxR0 = mapX(ARENA.HALF_LENGTH);
  const gxR = mapX(ARENA.HALF_LENGTH + GOAL.DEPTH);
  const gyTop = mapY(-GOAL.HALF_W);
  const gyH = GOAL.HALF_W * 2 * PXM;
  g.fillStyle = "rgba(30,90,200,0.35)";
  g.fillRect(gxL, gyTop, gxL0 - gxL, gyH);
  g.fillStyle = "rgba(220,90,20,0.35)";
  g.fillRect(gxR0, gyTop, gxR - gxR0, gyH);

  // Subtle center wordmark
  g.save();
  g.translate(W / 2, H / 2);
  g.globalAlpha = 0.07;
  g.fillStyle = "#e8eef7";
  g.font = "800 88px Orbitron, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText("OPENLEAGUE", 0, 0);
  g.restore();

  // Outer perimeter line (matching 8064 uu chamfered outline)
  const line = "rgba(238,244,252,0.9)";
  g.strokeStyle = line; g.lineWidth = 4;
  const hL = ARENA.HALF_LENGTH, hW = ARENA.HALF_WIDTH;
  const cz = (ARENA_UU.CHAMFER_SUM - ARENA_UU.HALF_Y) * UU;
  const cx = (ARENA_UU.CHAMFER_SUM - ARENA_UU.HALF_X) * UU;
  const outline: [number, number][] = [
    [hL, -cz], [cx, -hW], [-cx, -hW], [-hL, -cz],
    [-hL, cz], [-cx, hW], [cx, hW], [hL, cz],
  ];
  g.beginPath();
  outline.forEach(([x, z], i) => (i === 0 ? g.moveTo(mapX(x), mapY(z)) : g.lineTo(mapX(x), mapY(z))));
  g.closePath(); g.stroke();

  // Ramp start guide lines (256 uu side, 160 uu back)
  g.strokeStyle = "rgba(103,232,249,0.22)";
  g.lineWidth = 2;
  g.strokeRect(mapX(-hL + 1.6), mapY(-hW + 2.56), (hL - 1.6) * 2 * PXM, (hW - 2.56) * 2 * PXM);

  // Halfway line, center circle (900 uu radius), center spot
  g.strokeStyle = line; g.lineWidth = 4;
  g.beginPath(); g.moveTo(W / 2, mapY(-hW)); g.lineTo(W / 2, mapY(hW)); g.stroke();
  g.beginPath(); g.arc(W / 2, H / 2, 9.0 * PXM, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(W / 2, H / 2, 5, 0, Math.PI * 2); g.fillStyle = line; g.fill();

  // Goal boxes (approx RL goalie box 900 x 1800 uu)
  const gd = 8.9 * PXM;
  const gw = (GOAL.HALF_W + 4.5) * PXM;
  g.strokeRect(mapX(-hL), H / 2 - gw, gd, gw * 2);
  g.strokeRect(mapX(hL) - gd, H / 2 - gw, gd, gw * 2);

  // Goal lines
  g.lineWidth = 6;
  g.strokeStyle = "#60a5fa";
  g.beginPath(); g.moveTo(mapX(-hL), gyTop); g.lineTo(mapX(-hL), gyTop + gyH); g.stroke();
  g.strokeStyle = "#fb923c";
  g.beginPath(); g.moveTo(mapX(hL), gyTop); g.lineTo(mapX(hL), gyTop + gyH); g.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function ballTexture(): THREE.CanvasTexture {
  const S = 512;
  const { c, g } = makeCanvas(S, S);
  // pearl-white base with a soft vertical shading gradient
  const bg = g.createLinearGradient(0, 0, 0, S);
  bg.addColorStop(0, "#f2f5fa");
  bg.addColorStop(0.5, "#e2e8f1");
  bg.addColorStop(1, "#f2f5fa");
  g.fillStyle = bg;
  g.fillRect(0, 0, S, S);

  // hex-panel grid (alternating dark/steel hexes with seam lines)
  const R = 26;
  const dx = Math.sqrt(3) * R;
  const dy = 1.5 * R;
  g.lineWidth = 2.5;
  for (let row = -1; row * dy < S + R; row++) {
    for (let col = -1; col * dx < S + dx; col++) {
      const cx = col * dx + (row % 2 ? dx / 2 : 0);
      const cy = row * dy;
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        const px = cx + Math.cos(a) * (R - 3);
        const py = cy + Math.sin(a) * (R - 3);
        i === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
      }
      g.closePath();
      const k = ((row % 3) + 3 + (col % 3)) % 3;
      if (k === 0) { g.fillStyle = "rgba(15,23,42,0.88)"; g.fill(); }
      else if (k === 1) { g.fillStyle = "rgba(71,85,105,0.4)"; g.fill(); }
      g.strokeStyle = "rgba(30,41,59,0.4)";
      g.stroke();
    }
  }

  // subtle equator seam + specular sheen band so spin reads at a glance
  g.fillStyle = "rgba(14,165,233,0.35)";
  g.fillRect(0, S / 2 - 2, S, 4);
  const sheen = g.createLinearGradient(0, 0, S, 0);
  sheen.addColorStop(0, "rgba(255,255,255,0)");
  sheen.addColorStop(0.45, "rgba(255,255,255,0.5)");
  sheen.addColorStop(0.55, "rgba(255,255,255,0.5)");
  sheen.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = sheen;
  g.fillRect(0, S * 0.28, S, S * 0.06);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function glowSprite(inner: string, outer: string): THREE.CanvasTexture {
  const { c, g } = makeCanvas(64, 64);
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.4, outer);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function partToThreeGeometry(part: MeshPartData): THREE.BufferGeometry {
  const vCount = part.vertsUU.length / 3;
  const pos = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const rx = part.vertsUU[i * 3];
    const ry = part.vertsUU[i * 3 + 1];
    const rz = part.vertsUU[i * 3 + 2];
    // rsToThree: (ry, rz, -rx) * UU
    pos[i * 3] = ry * UU;
    pos[i * 3 + 1] = rz * UU;
    pos[i * 3 + 2] = -rx * UU;
  }
  // Reflection flips handedness (det = -1), so swap i1/i2 to keep inward normals FrontSide
  const idx = new Uint32Array(part.indices.length);
  for (let i = 0; i < part.indices.length; i += 3) {
    idx[i] = part.indices[i];
    idx[i + 1] = part.indices[i + 2];
    idx[i + 2] = part.indices[i + 1];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Static backdrop & floor that can appear before WASM finishes initializing. */
export function buildArena(scene: THREE.Scene) {
  const group = new THREE.Group();
  const L = FIELD.LENGTH, W = FIELD.WIDTH, H = FIELD.WALL_HEIGHT;
  const halfL = L / 2;

  // Flat floor (matches RocketSim's z=0 btStaticPlaneShape exactly)
  const floorMat = new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.9, metalness: 0.04 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(L + FIELD.APRON * 2, W + FIELD.APRON * 2), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  // Subtle translucent ceiling grid plane (matches z=2048 btStaticPlaneShape)
  const ceilGrid = new THREE.GridHelper(110, 22, "#22d3ee", "#1e3a5f");
  ceilGrid.position.set(0, H - 0.02, 0);
  (ceilGrid.material as THREE.Material).transparent = true;
  (ceilGrid.material as THREE.Material).opacity = 0.16;
  group.add(ceilGrid);

  // Sky dome
  const { c, g } = makeCanvas(64, 256);
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#03060c");
  grad.addColorStop(0.5, "#0a1424");
  grad.addColorStop(0.74, "#162d47");
  grad.addColorStop(0.84, "#0b1420");
  grad.addColorStop(1, "#05080e");
  g.fillStyle = grad; g.fillRect(0, 0, 64, 256);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(480, 20, 14),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), side: THREE.BackSide, fog: false }),
  );
  group.add(sky);

  // Minimalist outer floodlight pillars & goal glow lights
  const towerMat = new THREE.MeshStandardMaterial({ color: "#1c2533", roughness: 0.65, metalness: 0.5 });
  const lampMat = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#e2f1ff", emissiveIntensity: 2.2 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const tx = sx * (halfL + 10), tz = sz * (W / 2 + 10);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.0, 28, 8), towerMat);
    tower.position.set(tx, 14, tz);
    group.add(tower);
    const head = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.2, 0.9), lampMat);
    head.position.set(tx, 28.4, tz);
    head.lookAt(0, 0, 0);
    group.add(head);
  }
  for (const s of [-1, 1]) {
    const gl = new THREE.PointLight(s > 0 ? "#ff8b3d" : "#3d9bff", 24, 30, 1.6);
    gl.position.set(s * (halfL + 3.0), GOAL.HEIGHT * 0.72, 0);
    group.add(gl);
  }

  scene.add(group);
  return group;
}

/**
 * Render the exact parametric DFH Stadium collision mesh from RocketSim WASM.
 * Clean flat-color one-material-per-part aesthetic + subtle wireframe crease lines.
 */
export function buildCollisionShell(scene: THREE.Scene, rt: RocketSimRuntime): THREE.Group {
  const group = new THREE.Group();
  const rampMat = new THREE.MeshStandardMaterial({
    color: "#22344a", roughness: 0.72, metalness: 0.15, flatShading: false, side: THREE.FrontSide,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: "#5e8bb5", transparent: true, opacity: 0.19, roughness: 0.15,
    metalness: 0.1, depthWrite: false, side: THREE.DoubleSide,
  });
  const ceilMat = new THREE.MeshStandardMaterial({
    color: "#3f6a94", transparent: true, opacity: 0.22, roughness: 0.25,
    metalness: 0.1, depthWrite: false, side: THREE.DoubleSide,
  });
  const goalBlueMat = new THREE.MeshStandardMaterial({
    color: "#1d4ed8", emissive: "#1e3a8a", emissiveIntensity: 0.55,
    roughness: 0.6, side: THREE.DoubleSide,
  });
  const goalOrangeMat = new THREE.MeshStandardMaterial({
    color: "#c2410c", emissive: "#7c2d12", emissiveIntensity: 0.55,
    roughness: 0.6, side: THREE.DoubleSide,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: "#e2e8f0", emissive: "#cbd5e1", emissiveIntensity: 0.35, roughness: 0.4, side: THREE.DoubleSide,
  });

  const defs: { part: number; mat: THREE.Material; wire?: string; wireOpacity?: number; wireAngle?: number }[] = [
    { part: MESH_PARTS.FLOOR_RAMP, mat: rampMat, wire: "#38bdf8", wireOpacity: 0.22, wireAngle: 1 },
    { part: MESH_PARTS.WALL, mat: wallMat, wire: "#7dd3fc", wireOpacity: 0.16, wireAngle: 8 },
    { part: MESH_PARTS.CEIL_RAMP, mat: ceilMat, wire: "#38bdf8", wireOpacity: 0.18, wireAngle: 5 },
    { part: MESH_PARTS.GOAL_BLUE, mat: goalBlueMat, wire: "#93c5fd", wireOpacity: 0.35, wireAngle: 1 },
    { part: MESH_PARTS.GOAL_ORANGE, mat: goalOrangeMat, wire: "#fdba74", wireOpacity: 0.35, wireAngle: 1 },
    { part: MESH_PARTS.POSTS, mat: postMat, wire: "#ffffff", wireOpacity: 0.3, wireAngle: 12 },
  ];

  for (const d of defs) {
    const geo = partToThreeGeometry(rt.getMeshPart(d.part));
    const mesh = new THREE.Mesh(geo, d.mat);
    mesh.userData.arenaPart = d.part;
    mesh.receiveShadow = d.part === MESH_PARTS.FLOOR_RAMP;
    group.add(mesh);
    if (d.wire) {
      const edges = new THREE.EdgesGeometry(geo, d.wireAngle ?? 10);
      const lines = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: d.wire, transparent: true, opacity: d.wireOpacity ?? 0.2 }),
      );
      group.add(lines);
    }
  }

  scene.add(group);
  return group;
}
