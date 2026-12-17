/* OpenLeague car visual builder - shared by the game engine and the garage.
 * Pure presentation: body hull, glasshouse, lights, trim and wheels built from
 * a RocketSim hitbox preset. Physics/hitboxes are never touched here. */
import * as THREE from "three";
import { UU } from "./physics/constants";
import type { PresetInfo } from "./physics/rocketsim";
import { glowSprite } from "./world";

export const TEAM_COLORS = [0x2f7cf6, 0xf26d21];
export const TEAM_GLOW = ["#3b82f6", "#fb923c"];

export interface WheelVisual {
  steer: THREE.Group | null;
  hub: THREE.Group;
  spin: THREE.Group;
  radiusUU: number;
  conn: { x: number; y: number; z: number }; // RS local (x fwd, y signed right, z up)
  restLenUU: number;
}

export interface CarVisualParts {
  root: THREE.Group;
  wheels: WheelVisual[];
  nozzles: THREE.Mesh[];
  underglow: THREE.Mesh;
}

export function buildCarVisual(team: 0 | 1, preset: PresetInfo): CarVisualParts {
    const color = TEAM_COLORS[team];
    const root = new THREE.Group();

    const len = preset.hitboxSize.x * UU;
    const wid = preset.hitboxSize.y * UU;
    const hgt = preset.hitboxSize.z * UU;
    const ox = -preset.hitboxOffset.y * UU;
    const oy = preset.hitboxOffset.z * UU;
    const oz = preset.hitboxOffset.x * UU;

    // ---- materials: saturated team paint (flat-shaded facets = crisp car
    // read, not a soap blob), carbon, smoked canopy ----
    const teamColor = new THREE.Color(color);
    const teamGlow = new THREE.Color(TEAM_GLOW[team]);
    const paint = new THREE.MeshPhysicalMaterial({ color: teamColor, roughness: 0.34, metalness: 0.15, clearcoat: 1.0, clearcoatRoughness: 0.18, flatShading: true, emissive: teamColor.clone().multiplyScalar(0.06) });
    const paintSmooth = new THREE.MeshPhysicalMaterial({ color: teamColor, roughness: 0.34, metalness: 0.15, clearcoat: 1.0, clearcoatRoughness: 0.18 });
    const paintDark = new THREE.MeshStandardMaterial({ color: teamColor.clone().multiplyScalar(0.3), roughness: 0.5, metalness: 0.4 });
    const carbon = new THREE.MeshStandardMaterial({ color: "#0b0f16", roughness: 0.55, metalness: 0.35 });
    const glass = new THREE.MeshPhysicalMaterial({ color: "#0e1a2e", roughness: 0.07, metalness: 0.1, clearcoat: 1.0, flatShading: true });
    const headMat = new THREE.MeshStandardMaterial({ color: "#f8fafc", emissive: "#e0f2fe", emissiveIntensity: 2.2 });
    const tailMat = new THREE.MeshStandardMaterial({ color: "#450a0a", emissive: "#ef4444", emissiveIntensity: 2.2 });
    const neonMat = new THREE.MeshBasicMaterial({ color: teamGlow });

    const addBox = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      root.add(m);
      return m;
    };

    // ---- lofted hull: rounded-rectangle rings joined along z ----
    // Station: { z, yBot, yTop, hwBot, hwTop }. Narrow tub between the wheels,
    // top flaring over them like fenders; the wheels show in the notch.
    const SEGS = 14;
    const loft = (stations: { z: number; yBot: number; yTop: number; hwBot: number; hwTop: number }[]) => {
      const pos: number[] = [];
      const idx: number[] = [];
      const N = 3.2; // squarer cross-section -> car-like shoulders
      for (const st of stations) {
        const yc = (st.yBot + st.yTop) / 2;
        const hh = Math.max(0.005, (st.yTop - st.yBot) / 2);
        for (let i = 0; i < SEGS; i++) {
          const t = (i / SEGS) * Math.PI * 2;
          const c = Math.cos(t), s = Math.sin(t);
          const hw = st.hwBot + (st.hwTop - st.hwBot) * ((s + 1) / 2);
          const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / N) * hw;
          const y = yc + Math.sign(s) * Math.pow(Math.abs(s), 2 / N) * hh;
          pos.push(x, y, st.z);
        }
      }
      for (let k = 0; k < stations.length - 1; k++) {
        for (let i = 0; i < SEGS; i++) {
          const a = k * SEGS + i, b = k * SEGS + ((i + 1) % SEGS);
          const c2 = (k + 1) * SEGS + i, d = (k + 1) * SEGS + ((i + 1) % SEGS);
          idx.push(a, b, c2, b, d, c2);
        }
      }
      const endBase = (stations.length - 1) * SEGS;
      for (let i = 1; i < SEGS - 1; i++) {
        idx.push(0, i + 1, i); // tail cap faces -z
        idx.push(endBase, endBase + i, endBase + i + 1); // nose cap faces +z
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    };

    // wide, flat chassis spanning the hitbox width; low pointed nose; the
    // floor lifts over each axle so the wheels sit in visible arches
    const body = new THREE.Mesh(loft([
      { z: -0.450, yBot: 0.10, yTop: 0.190, hwBot: 0.30, hwTop: 0.33 },
      { z: -0.380, yBot: 0.06, yTop: 0.205, hwBot: 0.31, hwTop: 0.36 },
      { z: -0.340, yBot: 0.045, yTop: 0.210, hwBot: 0.345, hwTop: 0.385 }, // rear arch
      { z: -0.150, yBot: 0.02, yTop: 0.220, hwBot: 0.32, hwTop: 0.42 },
      { z: 0.100, yBot: 0.02, yTop: 0.220, hwBot: 0.33, hwTop: 0.43 },
      { z: 0.300, yBot: 0.025, yTop: 0.210, hwBot: 0.32, hwTop: 0.42 },
      { z: 0.510, yBot: 0.04, yTop: 0.190, hwBot: 0.335, hwTop: 0.39 }, // front arch
      { z: 0.620, yBot: 0.05, yTop: 0.150, hwBot: 0.25, hwTop: 0.30 },
      { z: 0.700, yBot: 0.06, yTop: 0.110, hwBot: 0.17, hwTop: 0.20 },
      { z: 0.740, yBot: 0.07, yTop: 0.090, hwBot: 0.10, hwTop: 0.12 },
    ]), paint);
    body.castShadow = true;
    root.add(body);

    // ---- glasshouse: dark canopy wedge with a painted roof cap ----
    const cabDepth = 0.54;
    const cabShape = new THREE.Shape();
    const CAB: [number, number][] = [
      [0.20, 0.205], [0.06, 0.362], [-0.22, 0.362], [-0.34, 0.205],
    ];
    CAB.forEach(([pz, py], i) => (i === 0 ? cabShape.moveTo(pz, py) : cabShape.lineTo(pz, py)));
    cabShape.closePath();
    const cabGeo = new THREE.ExtrudeGeometry(cabShape, { depth: cabDepth, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.01, bevelSegments: 1, steps: 1 });
    cabGeo.rotateY(-Math.PI / 2);
    cabGeo.translate(cabDepth / 2, 0, 0);
    const cabin = new THREE.Mesh(cabGeo, glass);
    cabin.castShadow = true;
    root.add(cabin);
    // painted roof cap over the glass wedge
    addBox(0.50, 0.012, 0.26, paintSmooth, 0, 0.368, -0.08);
    // A-pillar trims along the windshield rake
    const pillar = addBox(0.018, 0.22, 0.018, paintSmooth, -0.262, 0.285, 0.13);
    pillar.rotation.x = -0.7;
    const pillar2 = addBox(0.018, 0.22, 0.018, paintSmooth, 0.262, 0.285, 0.13);
    pillar2.rotation.x = -0.7;

    // ---- aero & trim ----
    // compact rear wing seated on the deck
    addBox(0.52, 0.012, 0.07, paintSmooth, ox, 0.262, -0.415);
    addBox(0.012, 0.05, 0.075, carbon, ox - 0.245, 0.24, -0.415);
    addBox(0.012, 0.05, 0.075, carbon, ox + 0.245, 0.24, -0.415);
    addBox(0.016, 0.05, 0.02, carbon, ox - 0.17, 0.235, -0.415);
    addBox(0.016, 0.05, 0.02, carbon, ox + 0.17, 0.235, -0.415);
    // front splitter lip
    addBox(0.50, 0.012, 0.09, carbon, ox, 0.052, 0.64);
    // hood vents
    addBox(0.10, 0.008, 0.10, carbon, ox - 0.10, 0.185, 0.33);
    addBox(0.10, 0.008, 0.10, carbon, ox + 0.10, 0.185, 0.33);
    // headlights on the nose slope, full-width tail bar
    addBox(0.10, 0.016, 0.02, headMat, ox - 0.105, 0.095, 0.655);
    addBox(0.10, 0.016, 0.02, headMat, ox + 0.105, 0.095, 0.655);
    addBox(0.44, 0.018, 0.02, tailMat, ox, 0.145, -0.445);
    // neon side trim on the beltline + roof stripe
    addBox(0.01, 0.010, 0.34, neonMat, ox - 0.415, 0.135, 0.10);
    addBox(0.01, 0.010, 0.34, neonMat, ox + 0.415, 0.135, 0.10);
    addBox(0.08, 0.010, 0.22, neonMat, ox, 0.376, -0.08);
    // mirrors
    addBox(0.045, 0.018, 0.02, carbon, ox - 0.245, 0.255, 0.20);
    addBox(0.045, 0.018, 0.02, carbon, ox + 0.245, 0.255, 0.20);

    // ---- boost nozzles (emissive cores animate while boosting) ----
    const nozzles: THREE.Mesh[] = [];
    for (const sx of [-0.13, 0.13]) {
      const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.082, 0.08, 12, 1, true), carbon);
      housing.rotation.x = Math.PI / 2;
      housing.position.set(ox + sx, 0.12, -0.44);
      root.add(housing);
      const core = new THREE.Mesh(
        new THREE.CircleGeometry(0.05, 12),
        new THREE.MeshStandardMaterial({ color: "#1a0d02", emissive: "#f97316", emissiveIntensity: 0.3 }),
      );
      core.position.set(ox + sx, 0.12, -0.445);
      core.rotation.y = Math.PI;
      root.add(core);
      nozzles.push(core);
    }

    // Subtle underglow disc
    const underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(wid * 1.4, len * 1.25),
      new THREE.MeshBasicMaterial({
        map: glowSprite(TEAM_GLOW[team], "rgba(0,0,0,0)"),
        transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.set(ox, -0.12, oz);
    root.add(underglow);

    // 4 real suspension wheels (FR=0, FL=1, RR=2, RL=3 — RocketSim order)
    const tireMat = new THREE.MeshStandardMaterial({ color: "#0c0e12", roughness: 0.95, metalness: 0.05 });
    const rimMat = new THREE.MeshStandardMaterial({ color: "#d8e0ea", roughness: 0.3, metalness: 0.5 });
    const capMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.3, metalness: 0.6, emissive: teamColor.clone().multiplyScalar(0.25) });
    const discMat = new THREE.MeshStandardMaterial({ color: "#9aa3b2", roughness: 0.35, metalness: 0.75 });
    const wheels: WheelVisual[] = [];
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const left = i % 2 === 1;
      const off = front ? preset.frontOffset : preset.backOffset;
      const conn: Vec3 = { x: off.x, y: left ? -off.y : off.y, z: off.z };
      const radiusUU = front ? preset.frontRadius : preset.backRadius;
      const restLenUU = (front ? preset.frontRest : preset.backRest) - 12.0; // MAX_SUSPENSION_TRAVEL
      const rM = radiusUU * UU;

      const hub = new THREE.Group();
      const steer = front ? new THREE.Group() : null;
      const spin = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(rM, rM, rM * 0.75, 24), tireMat);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.5, rM * 0.5, rM * 0.8, 12), rimMat);
      rim.rotation.z = Math.PI / 2;
      spin.add(tire, rim);
      for (let sp = 0; sp < 5; sp++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(rM * 0.07, rM * 0.9, rM * 0.09), rimMat);
        spoke.rotation.x = (sp * Math.PI * 2) / 5;
        spin.add(spoke);
      }
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.18, rM * 0.18, rM * 0.82, 10), capMat);
      cap.rotation.z = Math.PI / 2;
      spin.add(cap);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.42, rM * 0.42, rM * 0.04, 16), discMat);
      disc.rotation.z = Math.PI / 2;
      spin.add(disc);
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(rM * 0.08, rM * 0.28, rM * 0.14), capMat);
      caliper.position.set(0, rM * 0.26, -rM * 0.24);
      if (steer) { steer.add(spin); hub.add(steer); }
      else hub.add(spin);
      hub.add(caliper);
      hub.position.set(-conn.y * UU, (conn.z - restLenUU) * UU, conn.x * UU);
      root.add(hub);
      wheels.push({ steer, hub, spin, radiusUU, conn, restLenUU });
    }


  return { root, wheels, nozzles, underglow };
}
