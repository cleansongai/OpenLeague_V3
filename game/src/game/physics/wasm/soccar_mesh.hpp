#pragma once
/* Clean-room parametric DFH Stadium (Soccar) mesh generator.
 *
 * Coordinates are RocketSim / RLBot Unreal Units (uu):
 *   +X = left (from Blue facing Orange), -X = right
 *   +Y = Orange goal (+5120), -Y = Blue goal (-5120)
 *   +Z = up (floor = 0, ceiling = 2048)
 *
 * Winding follows right-handed Bullet convention so (v1 - v0) x (v2 - v0)
 * points strictly INWARD into the arena.
 *
 * Dimensions match published standard Rocket League Soccar geometry:
 *   8192 x 10240 x 2048 uu
 *   45-deg corners on |x| + |y| = 8064 uu, vertical corner fillet R = 864 uu
 *   Floor ramps: 256 uu (side & corner), 160 uu (back wall, blended smoothly)
 *   Ceiling ramps: 512 uu all around
 *   Goals: half-width 892.755 uu, height 642.775 uu, depth 880 uu
 *   Rounded goalposts/crossbar bevel (R = 40 uu) + top-corner fillet (R = 80 uu)
 *   Curved goal interior back/roof/side transitions (R = 200 uu) for Squishy saves
 */

#include <cmath>
#include <cstdint>
#include <cstring>
#include <unordered_map>
#include <vector>

namespace OpenLeagueMesh {

constexpr float PI = 3.14159265358979323846f;
constexpr float UU_TO_BT_SCALE = 1.0f / 50.0f;

constexpr float HX = 4096.0f;
constexpr float HY = 5120.0f;
constexpr float HZ = 2048.0f;
constexpr float CHAMFER = 8064.0f;

constexpr float R_CORNER = 864.0f;
constexpr float RF_SIDE = 256.0f;
constexpr float RF_BACK = 160.0f;
constexpr float R_CEIL = 512.0f;

constexpr float GX = 892.755f;
constexpr float GZ = 642.775f;
constexpr float GD = 880.0f;
constexpr float R_POST = 40.0f;       // back-wall to goal-tunnel lip bevel
constexpr float R_GTOP_CORNER = 80.0f; // top-bins corner fillet inside goal mouth
constexpr float R_GOAL_BACK = 200.0f;  // floor/side/roof to back-net fillet
constexpr float R_GOAL_TAPER = 220.0f; // back-wall floor ramp fade into goal post

constexpr float GX_OUT = GX + R_POST; // 932.755
constexpr float GZ_OUT = GZ + R_POST; // 682.775

enum MeshPart : int {
  PART_FLOOR_RAMP = 0,
  PART_WALL = 1,
  PART_CEIL_RAMP = 2,
  PART_GOAL_BLUE = 3,
  PART_GOAL_ORANGE = 4,
  PART_POSTS = 5,
  PART_COUNT = 6,
};

struct Vec3 {
  float x, y, z;
};

struct Tri {
  int32_t a, b, c;
};

struct PartMesh {
  std::vector<float> verts;     // packed xyz in UU
  std::vector<int32_t> indices; // triangle indices (inward normal in Bullet RH)
};

struct GeneratedArena {
  std::vector<Vec3> colVerts;   // welded vertices in UU
  std::vector<Tri> colTris;     // all collision triangles (inward normal)
  PartMesh parts[PART_COUNT];   // visual sub-meshes in UU
  std::vector<uint8_t> cmfBytes; // RocketSim CollisionMeshFile in BT units
};

static inline float clampf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

static inline float smoothstep(float e0, float e1, float x) {
  float t = clampf((x - e0) / (e1 - e0), 0.0f, 1.0f);
  return t * t * (3.0f - 2.0f * t);
}

struct VertexWelder {
  std::vector<Vec3>& verts;
  std::unordered_map<uint64_t, int32_t> table;

  explicit VertexWelder(std::vector<Vec3>& v) : verts(v) {
    table.reserve(8192);
  }

  static uint64_t key(float x, float y, float z) {
    // 0.02 uu welding grid — merges shared seam vertices cleanly
    int64_t ix = (int64_t)std::llround((double)x * 50.0) + 1000000;
    int64_t iy = (int64_t)std::llround((double)y * 50.0) + 1000000;
    int64_t iz = (int64_t)std::llround((double)z * 50.0) + 1000000;
    return ((uint64_t)ix << 42) ^ ((uint64_t)iy << 21) ^ (uint64_t)iz;
  }

  int32_t add(Vec3 p) {
    uint64_t k = key(p.x, p.y, p.z);
    auto it = table.find(k);
    if (it != table.end()) return it->second;
    int32_t idx = (int32_t)verts.size();
    verts.push_back(p);
    table.emplace(k, idx);
    return idx;
  }
};

struct Builder {
  GeneratedArena out;
  VertexWelder welder;

  Builder() : welder(out.colVerts) {}

  void addTri(Vec3 p0, Vec3 p1, Vec3 p2, MeshPart part, bool collide = true) {
    float ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z;
    float vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
    float nx = uy * vz - uz * vy;
    float ny = uz * vx - ux * vz;
    float nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-1f) return; // degenerate (< 0.16 uu^2)

    if (collide) {
      int32_t i0 = welder.add(p0);
      int32_t i1 = welder.add(p1);
      int32_t i2 = welder.add(p2);
      if (i0 != i1 && i1 != i2 && i2 != i0) {
        out.colTris.push_back({i0, i1, i2});
      }
    }

    auto& pm = out.parts[part];
    int32_t base = (int32_t)(pm.verts.size() / 3);
    pm.verts.insert(pm.verts.end(), {p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z});
    pm.indices.insert(pm.indices.end(), {base, base + 1, base + 2});
  }

  // Oriented quad so (p01 - p00) x (p10 - p00) points inward when
  // p00->p10 is CCW around +Z (or u-axis) and p00->p01 is +Z (or v-axis).
  void addQuad(Vec3 p00, Vec3 p10, Vec3 p01, Vec3 p11, MeshPart part, bool collide = true) {
    addTri(p00, p01, p10, part, collide);
    addTri(p10, p01, p11, part, collide);
  }
};

struct PerimSample {
  float x, y;
  float nx, ny; // inward unit normal
  float rf;     // floor ramp radius here
};

// Build one continuous CCW perimeter strip going from +X side of Orange goal
// (x = +GX_OUT, y = +HY) — wait: going CCW from (+GX_OUT, +HY) crosses y = +HY
// in the -X direction. So the non-goal strips are:
//   Strip 1 (Right/Orange-to-Blue): (+GX_OUT, -HY) -> (+HX, -Y) -> (+HX, +Y) -> (+GX_OUT, +HY)
//   Strip 2 (Left/Blue-to-Orange):  (-GX_OUT, +HY) -> (-HX, +Y) -> (-HX, -Y) -> (-GX_OUT, -HY)
// Both run strictly CCW when viewed from +Z, so inward normal is (-ty, tx).
static std::vector<PerimSample> buildSideStrip(float xSign) {
  // Build Strip 1 (xSign = +1): starts at (+GX_OUT, -HY), goes CCW to (+GX_OUT, +HY).
  // For xSign = -1, rotate by 180 deg around Z: (x, y, nx, ny) -> (-x, -y, -nx, -ny) — still CCW!
  const float tf = R_CORNER * std::tan(PI / 8.0f);
  const float ySide = (CHAMFER - HX) - tf; // 3610.12
  const float xBack = (CHAMFER - HY) - tf; // 2586.12
  const float xTaperEnd = GX_OUT + R_GOAL_TAPER;

  std::vector<PerimSample> pts;
  auto push = [&](float x, float y, float nx, float ny, float rf) {
    pts.push_back({xSign * x, xSign * y, xSign * nx, xSign * ny, rf});
  };
  auto pushLine = [&](float x0, float y0, float x1, float y1, float nx, float ny, float rf0, float rf1, int steps, bool skipFirst) {
    for (int i = skipFirst ? 1 : 0; i <= steps; i++) {
      float t = (float)i / steps;
      push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, nx, ny, rf0 + (rf1 - rf0) * t);
    }
  };
  auto pushArc = [&](float cx, float cy, float a0, float a1, float rf0, float rf1, int steps, bool skipFirst) {
    for (int i = skipFirst ? 1 : 0; i <= steps; i++) {
      float t = (float)i / steps;
      float a = a0 + (a1 - a0) * t;
      float ca = std::cos(a), sa = std::sin(a);
      float rf = rf0 + (rf1 - rf0) * smoothstep(0.0f, 1.0f, t);
      push(cx + R_CORNER * ca, cy + R_CORNER * sa, -ca, -sa, rf);
    }
  };

  // 1. Blue back wall (y = -HY, inward normal +Y), from x = GX_OUT to xBack
  for (int i = 0; i <= 4; i++) {
    float t = (float)i / 4;
    float x = GX_OUT + (xTaperEnd - GX_OUT) * t;
    push(x, -HY, 0, 1, RF_BACK * smoothstep(0.0f, 1.0f, t));
  }
  pushLine(xTaperEnd, -HY, xBack, -HY, 0, 1, RF_BACK, RF_BACK, 6, true);

  // 2. Blue-side corner fillet 1: -pi/2 -> -pi/4 (RF_BACK -> RF_SIDE)
  pushArc(xBack, -HY + R_CORNER, -PI * 0.5f, -PI * 0.25f, RF_BACK, RF_SIDE, 8, true);

  // 3. Flat 45-deg Blue-right corner
  const float invS2 = 1.0f / std::sqrt(2.0f);
  float c0x = xBack + R_CORNER * invS2, c0y = -HY + R_CORNER * (1.0f - invS2);
  float c1x = HX - R_CORNER * (1.0f - invS2), c1y = -ySide - R_CORNER * invS2;
  pushLine(c0x, c0y, c1x, c1y, -invS2, invS2, RF_SIDE, RF_SIDE, 4, true);

  // 4. Blue-side corner fillet 2: -pi/4 -> 0
  pushArc(HX - R_CORNER, -ySide, -PI * 0.25f, 0.0f, RF_SIDE, RF_SIDE, 8, true);

  // 5. Flat side wall (x = +HX, inward normal -X)
  pushLine(HX, -ySide, HX, ySide, -1, 0, RF_SIDE, RF_SIDE, 16, true);

  // 6. Orange-side corner fillet 1: 0 -> +pi/4
  pushArc(HX - R_CORNER, ySide, 0.0f, PI * 0.25f, RF_SIDE, RF_SIDE, 8, true);

  // 7. Flat 45-deg Orange-right corner
  float d0x = HX - R_CORNER * (1.0f - invS2), d0y = ySide + R_CORNER * invS2;
  float d1x = xBack + R_CORNER * invS2, d1y = HY - R_CORNER * (1.0f - invS2);
  pushLine(d0x, d0y, d1x, d1y, -invS2, -invS2, RF_SIDE, RF_SIDE, 4, true);

  // 8. Orange-side corner fillet 2: +pi/4 -> +pi/2 (RF_SIDE -> RF_BACK)
  pushArc(xBack, HY - R_CORNER, PI * 0.25f, PI * 0.5f, RF_SIDE, RF_BACK, 8, true);

  // 9. Orange back wall (y = +HY, inward normal -Y), from xBack to GX_OUT
  pushLine(xBack, HY, xTaperEnd, HY, 0, -1, RF_BACK, RF_BACK, 6, true);
  for (int i = 1; i <= 4; i++) {
    float t = (float)i / 4;
    float x = xTaperEnd + (GX_OUT - xTaperEnd) * t;
    push(x, HY, 0, -1, RF_BACK * (1.0f - smoothstep(0.0f, 1.0f, t)));
  }
  return pts;
}

// Goal mouth arch profile G(u) in (x, z) for the +Y (Orange) goal,
// going from (+GX, 0) up, across the crossbar to (-GX, 0).
// Inward normal points into the goal opening: (-1,0) on right, (0,-1) on top, (+1,0) on left.
struct ArchSample {
  float x, z;
  float nx, nz;
};

static std::vector<ArchSample> buildGoalArch() {
  std::vector<ArchSample> a;
  auto push = [&](float x, float z, float nx, float nz) { a.push_back({x, z, nx, nz}); };
  const float r = R_GTOP_CORNER;
  const float zCorner = GZ - r;
  const float xCorner = GX - r;

  // Right post: (+GX, 0) -> (+GX, zCorner)
  for (int i = 0; i <= 4; i++) push(GX, zCorner * i / 4.0f, -1, 0);
  // Top-right fillet: 0 -> pi/2
  for (int i = 1; i <= 6; i++) {
    float ang = (PI * 0.5f) * i / 6.0f;
    float c = std::cos(ang), s = std::sin(ang);
    push(xCorner + r * c, zCorner + r * s, -c, -s);
  }
  // Crossbar: (+xCorner, GZ) -> (-xCorner, GZ)
  for (int i = 1; i <= 10; i++) {
    float t = i / 10.0f;
    push(xCorner + (-2.0f * xCorner) * t, GZ, 0, -1);
  }
  // Top-left fillet: pi/2 -> pi
  for (int i = 1; i <= 6; i++) {
    float ang = PI * 0.5f + (PI * 0.5f) * i / 6.0f;
    float c = std::cos(ang), s = std::sin(ang);
    push(-xCorner + r * c, zCorner + r * s, -c, -s);
  }
  // Left post: (-GX, zCorner) -> (-GX, 0)
  for (int i = 1; i <= 4; i++) push(-GX, zCorner * (1.0f - i / 4.0f), 1, 0);
  return a;
}

static void buildGoalAndHeader(Builder& B, float ySign) {
  // Build for ySign = +1 (Orange, y = +HY..+(HY+GD)).
  // For ySign = -1 (Blue), rotate 180 deg around Z: (x, y, z) -> (-x, -y, z), preserving RH winding!
  auto rot = [ySign](float x, float y, float z) -> Vec3 {
    return {ySign * x, ySign * y, z};
  };
  MeshPart goalPart = (ySign > 0) ? PART_GOAL_ORANGE : PART_GOAL_BLUE;
  const auto arch = buildGoalArch();
  const int N = (int)arch.size();

  // Check orientation for +Y goal:
  // u goes (+GX, 0) -> (+GX, GZ) -> (-GX, GZ) -> (-GX, 0). On right post, du = (0, 0, +1).
  // v goes along the bevel/tunnel toward +Y: dv = (0, +1, 0).
  // (dv) x (du) = (0,1,0) x (0,0,1) = (+1, 0, 0) (outward!).
  // So for INWARD (-1, 0, 0) on right post, we want (du) x (dv) = addQuad(p00, p_v, p_u, p_uv)!
  // Let's verify on crossbar: du = (-1,0,0), dv = (0,1,0) -> du x dv = (0,0,-1) = INWARD! Yes!
  // Let's verify on post bevel (u=right post, theta=0->pi/2):
  //   x = GX + RP - RP*sin(t), y = HY + RP - RP*cos(t)
  //   dv = (-1, 0, 0) at t=0, du = (0, 0, 1) -> du x dv = (0,0,1) x (-1,0,0) = (0, -1, 0) = INWARD into arena! Yes!

  const int bevelSteps = 6;
  auto bevelPt = [&](const ArchSample& s, int j) -> Vec3 {
    float th = (PI * 0.5f) * j / bevelSteps;
    // Center is one R_POST outward from the arch at y = HY + R_POST
    float cx = s.x - s.nx * R_POST;
    float cz = s.z - s.nz * R_POST;
    // Note: keep bottom points anchored on z = 0 so there is no gap below the post
    float px, pz;
    if (s.z <= 0.001f) {
      px = cx + s.nx * R_POST * std::sin(th);
      pz = 0.0f;
    } else {
      px = cx + s.nx * R_POST * std::sin(th);
      pz = cz + s.nz * R_POST * std::sin(th);
    }
    float py = HY + R_POST * (1.0f - std::cos(th));
    return rot(px, py, pz);
  };

  for (int i = 0; i < N - 1; i++) {
    for (int j = 0; j < bevelSteps; j++) {
      Vec3 p00 = bevelPt(arch[i], j);
      Vec3 p10 = bevelPt(arch[i + 1], j);
      Vec3 p01 = bevelPt(arch[i], j + 1);
      Vec3 p11 = bevelPt(arch[i + 1], j + 1);
      // addQuad(a, b, c, d) gives (c - a) x (b - a). We want (du) x (dv) = (p10 - p00) x (p01 - p00).
      B.addQuad(p00, p01, p10, p11, PART_POSTS);
    }
  }

  // Seal the two top-corner spandrel triangles on y = HY between the rounded
  // outer bevel lip and the rectangular back-wall cutout (+-GX_OUT, GZ_OUT).
  // Right top-corner fillet occupies arch indices 4..10 (right post ends at 4, crossbar starts at 10).
  Vec3 cornerR = rot(GX_OUT, HY, GZ_OUT);
  for (int i = 4; i < 10; i++) {
    Vec3 a = bevelPt(arch[i], 0);
    Vec3 b = bevelPt(arch[i + 1], 0);
    // (b - a) x (cornerR - a) -> check: a=(GX_OUT, HY, GZ-r), b=(GX_OUT-e, HY, GZ-r+e), cornerR=(GX_OUT, HY, GZ_OUT)
    // b-a = (-e, 0, +e), cornerR-a = (0, 0, +r+RP) -> cross = (0, +e*(r+RP), 0) = +Y (outward).
    // Swap to (a, cornerR, b) -> -Y (INWARD)!
    B.addTri(a, cornerR, b, PART_WALL);
  }
  // Left top-corner fillet occupies arch indices 20..26 (crossbar ends at 20, left post starts at 26).
  Vec3 cornerL = rot(-GX_OUT, HY, GZ_OUT);
  for (int i = 20; i < 26; i++) {
    Vec3 a = bevelPt(arch[i], 0);
    Vec3 b = bevelPt(arch[i + 1], 0);
    B.addTri(a, cornerL, b, PART_WALL);
  }

  // Also tie the side edges of the back wall directly at x = +-GX_OUT from z = 0..GZ_OUT
  // (the bevel outer edge already matches the straight segments 0..4 and 26..30).
  // Wait: verify side strip Z-levels match GZ_OUT at x = +-GX_OUT!
  // We split the side strip's vertical wall at z = GZ_OUT explicitly so vertices weld cleanly!

  // Back wall header above the goal: x from +GX_OUT to -GX_OUT, z from GZ_OUT to HZ - R_CEIL,
  // plus ceiling ramp from HZ - R_CEIL to HZ.
  const int hdrCols = 10; // matches crossbar arch indices 10..20!
  const int wallRows = 4;
  const int ceilSteps = 10;
  const float zCeilStart = HZ - R_CEIL;

  // Build x-coordinates across header: +GX_OUT, then crossbar interior points, then -GX_OUT
  std::vector<float> hx;
  hx.push_back(GX_OUT);
  for (int i = 10; i <= 20; i++) hx.push_back(arch[i].x);
  hx.push_back(-GX_OUT);
  const int HNX = (int)hx.size();

  for (int i = 0; i < HNX - 1; i++) {
    float x0 = hx[i], x1 = hx[i + 1]; // x decreases (CCW on y = +HY)
    for (int r = 0; r < wallRows; r++) {
      float z0 = GZ_OUT + (zCeilStart - GZ_OUT) * r / wallRows;
      float z1 = GZ_OUT + (zCeilStart - GZ_OUT) * (r + 1) / wallRows;
      // u = (x1 - x0) = -X, v = +Z -> v x u = (0,0,1) x (-1,0,0) = (0,-1,0) = INWARD!
      B.addQuad(rot(x0, HY, z0), rot(x1, HY, z0), rot(x0, HY, z1), rot(x1, HY, z1), PART_WALL);
    }
    for (int r = 0; r < ceilSteps; r++) {
      float t0 = (PI * 0.5f) * r / ceilSteps;
      float t1 = (PI * 0.5f) * (r + 1) / ceilSteps;
      float y0 = HY - R_CEIL * (1.0f - std::cos(t0));
      float z0 = zCeilStart + R_CEIL * std::sin(t0);
      float y1 = HY - R_CEIL * (1.0f - std::cos(t1));
      float z1 = zCeilStart + R_CEIL * std::sin(t1);
      B.addQuad(rot(x0, y0, z0), rot(x1, y0, z0), rot(x0, y1, z1), rot(x1, y1, z1), PART_CEIL_RAMP);
    }
  }

  // Goal interior: straight tunnel from y = HY + R_POST to y = HY + GD - R_GOAL_BACK,
  // then curved quarter-pipe back wall closing cleanly at y = HY + GD.
  const float yFront = HY + R_POST;
  const float yBackCurve = HY + GD - R_GOAL_BACK;
  const float yBack = HY + GD;
  const int tunnelSteps = 4;
  for (int i = 0; i < N - 1; i++) {
    for (int j = 0; j < tunnelSteps; j++) {
      float y0 = yFront + (yBackCurve - yFront) * j / tunnelSteps;
      float y1 = yFront + (yBackCurve - yFront) * (j + 1) / tunnelSteps;
      Vec3 p00 = rot(arch[i].x, y0, arch[i].z);
      Vec3 p10 = rot(arch[i + 1].x, y0, arch[i + 1].z);
      Vec3 p01 = rot(arch[i].x, y1, arch[i].z);
      Vec3 p11 = rot(arch[i + 1].x, y1, arch[i + 1].z);
      B.addQuad(p00, p01, p10, p11, goalPart);
    }
  }

  // Curved back transition around the arch (sides + roof + top corners) and floor.
  // Floor strip goes from (-GX, 0) -> (+GX, 0) with inward normal (0, +1).
  std::vector<ArchSample> closed = arch;
  for (int i = 1; i < 8; i++) {
    float t = i / 8.0f;
    closed.push_back({-GX + 2.0f * GX * t, 0.0f, 0.0f, 1.0f});
  }
  const int CN = (int)closed.size();
  // Map every closed-loop point cleanly onto its inset point inside the back-net box
  // [-(GX - RB), +(GX - RB)] x [RB, GZ - RB] with corner fillet max(0, r - RB) -> 0.
  const float RB = R_GOAL_BACK;
  auto backCurvePt = [&](const ArchSample& s, int j) -> Vec3 {
    float th = (PI * 0.5f) * j / 6.0f;
    float sTh = (j == 6) ? 1.0f : std::sin(th);
    float cTh = (j == 6) ? 0.0f : std::cos(th);
    float py = yBackCurve + RB * sTh;
    // Clamp target on back-net flat face so the offset curve never folds
    float tx = clampf(s.x, -(GX - RB), GX - RB);
    float tz = clampf(s.z, RB, GZ - RB);
    float dx = s.x - tx;
    float dz = s.z - tz;
    float dl = std::sqrt(dx * dx + dz * dz);
    float px = s.x, pz = s.z;
    if (dl > 1e-4f) {
      float rad = dl * cTh;
      px = tx + (dx / dl) * rad;
      pz = tz + (dz / dl) * rad;
    }
    return rot(px, py, pz);
  };

  for (int i = 0; i < CN; i++) {
    int inext = (i + 1) % CN;
    for (int j = 0; j < 6; j++) {
      Vec3 p00 = backCurvePt(closed[i], j);
      Vec3 p10 = backCurvePt(closed[inext], j);
      Vec3 p01 = backCurvePt(closed[i], j + 1);
      Vec3 p11 = backCurvePt(closed[inext], j + 1);
      B.addQuad(p00, p01, p10, p11, goalPart);
    }
  }

  // Flat back-net cap at y = yBack (fan around center (0, yBack, GZ * 0.5))
  Vec3 backCenter = rot(0.0f, yBack, (RB + (GZ - RB)) * 0.5f);
  for (int i = 0; i < CN; i++) {
    int inext = (i + 1) % CN;
    Vec3 a = backCurvePt(closed[i], 6);
    Vec3 b = backCurvePt(closed[inext], 6);
    // a->b is du (on right side, +Z), backCenter-a is -X -> (b-a) x (center-a) = (0,0,1) x (-1,0,0) = (0,-1,0) = INWARD!
    B.addTri(a, b, backCenter, goalPart);
  }
}

static void buildMainShell(Builder& B) {
  const int floorSteps = 10;
  const int ceilSteps = 10;
  const float zCeilStart = HZ - R_CEIL;

  // Vertical profile helper: yields (inset, z) rings at a given perimeter sample.
  // Keeping the vertical wall split at z = GZ_OUT guarantees exact vertex weld
  // against the goal header/spandrel at x = +-GX_OUT!
  auto evalColumn = [&](const PerimSample& s, std::vector<Vec3>& col) {
    col.clear();
    // 1. Floor ramp: floorSteps intervals (0 .. pi/2)
    for (int i = 0; i <= floorSteps; i++) {
      float t = (PI * 0.5f) * i / floorSteps;
      float inset = s.rf * (1.0f - std::sin(t));
      float z = s.rf * (1.0f - std::cos(t));
      col.push_back({s.x + s.nx * inset, s.y + s.ny * inset, z});
    }
    // 2. Lower vertical wall: s.rf .. GZ - R_GTOP_CORNER (4 rows) + GZ_OUT (matches post arch + spandrel 1:1)
    const float zCorner = GZ - R_GTOP_CORNER;
    for (int i = 1; i <= 4; i++) {
      float t = i / 4.0f;
      col.push_back({s.x, s.y, s.rf + (zCorner - s.rf) * t});
    }
    col.push_back({s.x, s.y, GZ_OUT});
    // 3. Upper vertical wall: GZ_OUT .. zCeilStart (4 rows, matches goal header)
    for (int i = 1; i <= 4; i++) {
      float t = i / 4.0f;
      col.push_back({s.x, s.y, GZ_OUT + (zCeilStart - GZ_OUT) * t});
    }
    // 4. Ceiling ramp: ceilSteps intervals (0 .. pi/2)
    for (int i = 1; i <= ceilSteps; i++) {
      float t = (PI * 0.5f) * i / ceilSteps;
      float inset = R_CEIL * (1.0f - std::cos(t));
      float z = zCeilStart + R_CEIL * std::sin(t);
      col.push_back({s.x + s.nx * inset, s.y + s.ny * inset, z});
    }
  };

  for (float xSign : {1.0f, -1.0f}) {
    auto strip = buildSideStrip(xSign);
    std::vector<Vec3> colA, colB;
    for (size_t i = 0; i + 1 < strip.size(); i++) {
      evalColumn(strip[i], colA);
      evalColumn(strip[i + 1], colB);
      for (size_t j = 0; j + 1 < colA.size(); j++) {
        MeshPart part = PART_WALL;
        if ((int)j < floorSteps) part = PART_FLOOR_RAMP;
        else if ((int)j >= floorSteps + 9) part = PART_CEIL_RAMP;
        // Skip duplicate flat side-wall triangles? No — keep them in for
        // continuous btInternalEdgeInfo across ramp->wall->corner, identical to
        // real RocketSim .cmf meshes (and boundary edges get angle 0).
        B.addQuad(colA[j], colB[j], colA[j + 1], colB[j + 1], part, true);
      }
    }
  }
}

static GeneratedArena buildSoccarArena() {
  Builder B;
  buildMainShell(B);
  buildGoalAndHeader(B, 1.0f);  // Orange (+Y)
  buildGoalAndHeader(B, -1.0f); // Blue (-Y)

  // Serialize to RocketSim CollisionMeshFile format (little-endian):
  //   int32 numTris, int32 numVerts,
  //   int32[numTris * 3] indices,
  //   float[numVerts * 3] vertices (in Bullet units = UU / 50)
  int32_t numTris = (int32_t)B.out.colTris.size();
  int32_t numVerts = (int32_t)B.out.colVerts.size();
  size_t totalBytes = 8 + (size_t)numTris * 12 + (size_t)numVerts * 12;
  B.out.cmfBytes.resize(totalBytes);
  uint8_t* ptr = B.out.cmfBytes.data();
  std::memcpy(ptr, &numTris, 4); ptr += 4;
  std::memcpy(ptr, &numVerts, 4); ptr += 4;
  std::memcpy(ptr, B.out.colTris.data(), (size_t)numTris * 12); ptr += (size_t)numTris * 12;
  for (int32_t i = 0; i < numVerts; i++) {
    float xyz[3] = {
      B.out.colVerts[i].x * UU_TO_BT_SCALE,
      B.out.colVerts[i].y * UU_TO_BT_SCALE,
      B.out.colVerts[i].z * UU_TO_BT_SCALE,
    };
    std::memcpy(ptr, xyz, 12);
    ptr += 12;
  }
  return std::move(B.out);
}

} // namespace OpenLeagueMesh
