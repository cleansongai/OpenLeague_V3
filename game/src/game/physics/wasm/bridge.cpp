/* OpenLeague C ABI bridge for RocketSim (v2.2.1 + PR #86 replay-parity patches)
 * and Bullet Physics 3.24, compiled to WebAssembly via Emscripten.
 *
 * All positions/velocities at this boundary are in native RocketSim Unreal Units
 * (uu: +X left from Blue, +Y Orange goal, +Z up; 1 uu = 1 cm). Angular velocities
 * are in rad/s (right-handed Bullet frame, matching RocketSim).
 */

#include "RocketSim.h"
#include "soccar_mesh.hpp"

#include "BulletCollision/CollisionDispatch/btCollisionWorld.h"
#include "BulletCollision/BroadphaseCollision/btBroadphaseProxy.h"

#include <cmath>
#include <cstdint>
#include <cstring>
#include <map>
#include <memory>
#include <unordered_map>
#include <vector>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define RS_EXPORT extern "C" EMSCRIPTEN_KEEPALIVE
#else
#define RS_EXPORT extern "C"
#endif

using namespace RocketSim;

namespace {

constexpr int EVENT_GOAL = 1;
constexpr int EVENT_BUMP = 2;
constexpr int EVENT_DEMO = 3;
constexpr int EVENT_BALL_HIT = 4;
constexpr int EVENT_BALL_BOUNCE = 5;
constexpr int EVENT_PAD_PICKUP = 6;

// Fixed 12-float event record for zero-allocation transfer to JS.
//   [0] type, [1] tick, [2..11] payload (see below)
//   GOAL:        [2]=scoringTeam (0=blue,1=orange)
//   BUMP/DEMO:   [2]=bumperId, [3]=victimId
//   BALL_HIT:    [2]=carId, [3]=speedDeltaUU, [4..6]=ballPosUU, [7..9]=relPosUU, [10..11]=extraSpeedUU, isExtra
//   BALL_BOUNCE: [2]=speedDeltaUU, [3..5]=ballPosUU
//   PAD_PICKUP:  [2]=padIndex, [3]=isBig, [4]=carId
constexpr int EVENT_STRIDE = 12;

constexpr int HEADER_FLOATS = 4;
constexpr int BALL_FLOATS = 20;
constexpr int CAR_FLOATS = 72;
constexpr int PAD_FLOATS = 6;
constexpr int MAX_CARS = 16;

struct ArenaSlot {
  Arena* arena = nullptr;
  bool infiniteBoost = false;
  std::unordered_map<uint32_t, int> carPreset;
  std::unordered_map<uint32_t, uint64_t> lastCarHitTick;
  std::vector<uint8_t> prevPadActive;
  std::vector<float> events;
  int lastScoredTeam = -1;
  bool goalEmittedSinceReset = false;

  void pushEvent(const float rec[EVENT_STRIDE]) {
    if (events.size() < 256 * EVENT_STRIDE) {
      events.insert(events.end(), rec, rec + EVENT_STRIDE);
    }
  }
};

bool g_initialized = false;
OpenLeagueMesh::GeneratedArena g_mesh;
int g_nextHandle = 1;
std::unordered_map<int, std::unique_ptr<ArenaSlot>> g_arenas;

const CarConfig& presetConfig(int idx) {
  switch (idx) {
    case 1: return CAR_CONFIG_DOMINUS;
    case 2: return CAR_CONFIG_PLANK;
    case 3: return CAR_CONFIG_BREAKOUT;
    case 4: return CAR_CONFIG_HYBRID;
    case 5: return CAR_CONFIG_MERC;
    default: return CAR_CONFIG_OCTANE;
  }
}

void syncCarBookkeeping(Car* car, const CarState& st) {
  car->_gameJumped = st.hasJumped;
  car->_gameDoubleJumped = st.hasDoubleJumped;
  car->_gameOnGround = st.isOnGround;
  car->_jumpInactiveTime = st.isJumping ? 0.0f : (st.hasJumped ? st.airTimeSinceJump : 10.0f);
  car->_prevWorldWheels = st.isOnGround ? 4 : 0;
  car->_prevWorldWheelNormalSum = btVector3(st.rotMat.up.x, st.rotMat.up.y, st.rotMat.up.z) * (float)car->_prevWorldWheels;
  for (int i = 0; i < 6; i++) car->_planeContacts[i].numPoints = 0;
  car->_planeContactsTick += 100;
}

void onGoalCallback(Arena* arena, Team scoringTeam, void* userInfo) {
  auto* slot = static_cast<ArenaSlot*>(userInfo);
  if (!slot) return;
  slot->lastScoredTeam = (scoringTeam == Team::BLUE) ? 0 : 1;
  if (!slot->goalEmittedSinceReset) {
    slot->goalEmittedSinceReset = true;
    float rec[EVENT_STRIDE] = {};
    rec[0] = (float)EVENT_GOAL;
    rec[1] = (float)arena->tickCount;
    rec[2] = (float)slot->lastScoredTeam;
    slot->pushEvent(rec);
  }
}

void onBumpCallback(Arena* arena, Car* bumper, Car* victim, bool isDemo, void* userInfo) {
  auto* slot = static_cast<ArenaSlot*>(userInfo);
  if (!slot) return;
  float rec[EVENT_STRIDE] = {};
  rec[0] = (float)(isDemo ? EVENT_DEMO : EVENT_BUMP);
  rec[1] = (float)arena->tickCount;
  rec[2] = (float)(bumper ? bumper->id : 0);
  rec[3] = (float)(victim ? victim->id : 0);
  slot->pushEvent(rec);
}

ArenaSlot* getSlot(int h) {
  auto it = g_arenas.find(h);
  return it == g_arenas.end() ? nullptr : it->second.get();
}



} // namespace

RS_EXPORT int rsim_init() {
  if (g_initialized) return 1;
  g_mesh = OpenLeagueMesh::buildSoccarArena();
  std::map<GameMode, std::vector<RocketSim::FileData>> meshMap;
  meshMap[GameMode::SOCCAR].push_back(g_mesh.cmfBytes);
  RocketSim::InitFromMem(meshMap, true);
  g_initialized = true;
  return 1;
}

RS_EXPORT int rsim_get_col_tri_count() { return (int)g_mesh.colTris.size(); }
RS_EXPORT int rsim_get_col_vert_count() { return (int)g_mesh.colVerts.size(); }

RS_EXPORT const float* rsim_get_mesh_verts_ptr(int part) {
  if (part < 0 || part >= OpenLeagueMesh::PART_COUNT) return nullptr;
  return g_mesh.parts[part].verts.data();
}
RS_EXPORT int rsim_get_mesh_vert_count(int part) {
  if (part < 0 || part >= OpenLeagueMesh::PART_COUNT) return 0;
  return (int)(g_mesh.parts[part].verts.size() / 3);
}
RS_EXPORT const int32_t* rsim_get_mesh_indices_ptr(int part) {
  if (part < 0 || part >= OpenLeagueMesh::PART_COUNT) return nullptr;
  return g_mesh.parts[part].indices.data();
}
RS_EXPORT int rsim_get_mesh_index_count(int part) {
  if (part < 0 || part >= OpenLeagueMesh::PART_COUNT) return 0;
  return (int)g_mesh.parts[part].indices.size();
}

// Verify collision mesh invariants: returns number of unexpected boundary edges
// (edges not shared by 2 triangles and not lying on z=0 floor or z=2048 ceiling),
// plus writes [nonManifold, badNormals, nanVerts] into outDiag (if non-null).
RS_EXPORT int rsim_verify_mesh(int32_t* outDiag) {
  int32_t nanVerts = 0, badNormals = 0, nonManifold = 0;
  for (const auto& v : g_mesh.colVerts) {
    if (!std::isfinite(v.x) || !std::isfinite(v.y) || !std::isfinite(v.z)) nanVerts++;
  }
  std::unordered_map<uint64_t, int> edgeCounts;
  edgeCounts.reserve(g_mesh.colTris.size() * 2);
  auto edgeKey = [](int32_t a, int32_t b) -> uint64_t {
    if (a > b) std::swap(a, b);
    return ((uint64_t)(uint32_t)a << 32) | (uint32_t)b;
  };
  for (const auto& t : g_mesh.colTris) {
    edgeCounts[edgeKey(t.a, t.b)]++;
    edgeCounts[edgeKey(t.b, t.c)]++;
    edgeCounts[edgeKey(t.c, t.a)]++;

    const auto& p0 = g_mesh.colVerts[t.a];
    const auto& p1 = g_mesh.colVerts[t.b];
    const auto& p2 = g_mesh.colVerts[t.c];
    float ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z;
    float vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
    float nx = uy * vz - uz * vy;
    float ny = uz * vx - ux * vz;
    float nz = ux * vy - uy * vx;
    float cx = (p0.x + p1.x + p2.x) / 3.0f;
    float cy = (p0.y + p1.y + p2.y) / 3.0f;
    float cz = (p0.z + p1.z + p2.z) / 3.0f;
    // Reference interior point: center of goal if inside goal, else center of field
    float rx = 0.0f, ry = 0.0f, rz = 1024.0f;
    if (std::fabs(cy) > OpenLeagueMesh::HY + OpenLeagueMesh::R_POST) {
      ry = (cy > 0 ? 1.0f : -1.0f) * (OpenLeagueMesh::HY + OpenLeagueMesh::GD * 0.5f);
      rz = OpenLeagueMesh::GZ * 0.5f;
    } else if (std::fabs(cy) > OpenLeagueMesh::HY - 1.0f && std::fabs(cx) < OpenLeagueMesh::GX_OUT + 1.0f && cz < OpenLeagueMesh::GZ_OUT + 1.0f) {
      // Rounded goal post / crossbar bevel: point directly at the mouth center
      ry = (cy > 0 ? 1.0f : -1.0f) * (OpenLeagueMesh::HY + OpenLeagueMesh::R_POST * 0.5f);
      rz = OpenLeagueMesh::GZ * 0.5f;
    }
    float dot = nx * (rx - cx) + ny * (ry - cy) + nz * (rz - cz);
    if (dot < -1e-2f) badNormals++;
  }
  int badBoundary = 0;
  for (const auto& kv : edgeCounts) {
    if (kv.second == 2) continue;
    if (kv.second > 2) { nonManifold++; continue; }
    int32_t a = (int32_t)(kv.first >> 32);
    int32_t b = (int32_t)(kv.first & 0xFFFFFFFFu);
    const auto& va = g_mesh.colVerts[a];
    const auto& vb = g_mesh.colVerts[b];
    bool onFloor = std::fabs(va.z) < 0.05f && std::fabs(vb.z) < 0.05f;
    bool onCeil = std::fabs(va.z - OpenLeagueMesh::HZ) < 0.05f && std::fabs(vb.z - OpenLeagueMesh::HZ) < 0.05f;
    if (!onFloor && !onCeil) badBoundary++;
  }
  if (outDiag) {
    outDiag[0] = nonManifold;
    outDiag[1] = badNormals;
    outDiag[2] = nanVerts;
  }
  return badBoundary;
}

// Writes 16 floats: hitboxSize(3), hitboxOffset(3), frontRad, frontRest, frontOff(3), backRad, backRest, backOff(3)
RS_EXPORT void rsim_get_preset_info(int presetIdx, float* out16) {
  const auto& c = presetConfig(presetIdx);
  out16[0] = c.hitboxSize.x; out16[1] = c.hitboxSize.y; out16[2] = c.hitboxSize.z;
  out16[3] = c.hitboxPosOffset.x; out16[4] = c.hitboxPosOffset.y; out16[5] = c.hitboxPosOffset.z;
  out16[6] = c.frontWheels.wheelRadius;
  out16[7] = c.frontWheels.suspensionRestLength;
  out16[8] = c.frontWheels.connectionPointOffset.x;
  out16[9] = c.frontWheels.connectionPointOffset.y;
  out16[10] = c.frontWheels.connectionPointOffset.z;
  out16[11] = c.backWheels.wheelRadius;
  out16[12] = c.backWheels.suspensionRestLength;
  out16[13] = c.backWheels.connectionPointOffset.x;
  out16[14] = c.backWheels.connectionPointOffset.y;
  out16[15] = c.backWheels.connectionPointOffset.z;
}

RS_EXPORT int rsim_create_arena(float tickRate) {
  if (!g_initialized) rsim_init();
  ArenaConfig cfg = {};
  cfg.memWeightMode = ArenaMemWeightMode::HEAVY;
  cfg.noBallRot = false;
  cfg.useCustomBroadphase = true;
  cfg.maxObjects = 64;
  auto slot = std::make_unique<ArenaSlot>();
  slot->arena = Arena::Create(GameMode::SOCCAR, cfg, tickRate);
  slot->arena->SetGoalScoreCallback(onGoalCallback, slot.get());
  slot->arena->SetCarBumpCallback(onBumpCallback, slot.get());
  slot->prevPadActive.assign(slot->arena->GetBoostPads().size(), 1);
  int h = g_nextHandle++;
  g_arenas.emplace(h, std::move(slot));
  return h;
}

RS_EXPORT void rsim_destroy_arena(int h) {
  auto it = g_arenas.find(h);
  if (it != g_arenas.end()) {
    delete it->second->arena;
    g_arenas.erase(it);
  }
}

RS_EXPORT void rsim_set_infinite_boost(int h, int enabled) {
  if (auto* slot = getSlot(h)) {
    slot->infiniteBoost = enabled != 0;
    auto mut = slot->arena->GetMutatorConfig();
    mut.boostUsedPerSecond = enabled ? 0.0f : RLConst::BOOST_USED_PER_SECOND;
    slot->arena->SetMutatorConfig(mut);
    if (enabled) {
      for (auto& kv : slot->arena->_carIDMap) kv.second->_internalState.boost = 100.0f;
    }
  }
}

RS_EXPORT void rsim_set_unlimited_flips(int h, int enabled) {
  if (auto* slot = getSlot(h)) {
    auto mut = slot->arena->GetMutatorConfig();
    mut.unlimitedFlips = enabled != 0;
    slot->arena->SetMutatorConfig(mut);
  }
}

RS_EXPORT int rsim_add_car(int h, int team, int presetIdx, float dodgeDeadzone) {
  auto* slot = getSlot(h);
  if (!slot || (int)slot->arena->_carIDMap.size() >= MAX_CARS) return -1;
  CarConfig cfg = presetConfig(presetIdx);
  if (dodgeDeadzone > 0.05f && dodgeDeadzone <= 1.0f) cfg.dodgeDeadzone = dodgeDeadzone;
  Car* car = slot->arena->AddCar(team == 0 ? Team::BLUE : Team::ORANGE, cfg);
  slot->carPreset[car->id] = presetIdx;
  slot->lastCarHitTick[car->id] = UINT64_MAX;
  return (int)car->id;
}

RS_EXPORT void rsim_remove_car(int h, int carId) {
  if (auto* slot = getSlot(h)) {
    slot->arena->RemoveCar((uint32_t)carId);
    slot->carPreset.erase((uint32_t)carId);
    slot->lastCarHitTick.erase((uint32_t)carId);
  }
}

RS_EXPORT void rsim_clear_cars(int h) {
  auto* slot = getSlot(h);
  if (!slot) return;
  std::vector<uint32_t> ids;
  for (auto& kv : slot->arena->_carIDMap) ids.push_back(kv.first);
  for (uint32_t id : ids) slot->arena->RemoveCar(id);
  slot->carPreset.clear();
  slot->lastCarHitTick.clear();
}

RS_EXPORT void rsim_set_car_deadzone(int h, int carId, float dodgeDeadzone) {
  if (auto* slot = getSlot(h)) {
    if (Car* car = slot->arena->GetCar((uint32_t)carId)) {
      car->config.dodgeDeadzone = OpenLeagueMesh::clampf(dodgeDeadzone, 0.05f, 1.0f);
    }
  }
}

RS_EXPORT void rsim_set_controls(
    int h, int carId,
    float throttle, float steer, float pitch, float yaw, float roll,
    int jump, int boost, int handbrake) {
  if (auto* slot = getSlot(h)) {
    if (Car* car = slot->arena->GetCar((uint32_t)carId)) {
      car->controls.throttle = throttle;
      car->controls.steer = steer;
      car->controls.pitch = pitch;
      car->controls.yaw = yaw;
      car->controls.roll = roll;
      car->controls.jump = jump != 0;
      car->controls.boost = boost != 0;
      car->controls.handbrake = handbrake != 0;
    }
  }
}

RS_EXPORT void rsim_reset_kickoff(int h, int seed) {
  auto* slot = getSlot(h);
  if (!slot) return;
  slot->arena->ResetToRandomKickoff(seed);
  slot->lastScoredTeam = -1;
  slot->goalEmittedSinceReset = false;
  slot->events.clear();
  for (auto& kv : slot->arena->_carIDMap) {
    Car* car = kv.second;
    CarState st = car->GetState();
    st.boost = slot->infiniteBoost ? 100.0f : RLConst::BOOST_SPAWN_AMOUNT;
    st.lastControls = CarControls();
    car->controls = CarControls();
    car->SetState(st);
    syncCarBookkeeping(car, st);
    slot->lastCarHitTick[car->id] = UINT64_MAX;
  }
  const auto& pads = slot->arena->GetBoostPads();
  slot->prevPadActive.assign(pads.size(), 1);
  for (auto* pad : pads) {
    BoostPadState ps = {};
    ps.isActive = true;
    pad->SetState(ps);
  }
}

RS_EXPORT void rsim_reset_pads(int h) {
  auto* slot = getSlot(h);
  if (!slot) return;
  const auto& pads = slot->arena->GetBoostPads();
  slot->prevPadActive.assign(pads.size(), 1);
  for (auto* pad : pads) {
    BoostPadState ps = {};
    ps.isActive = true;
    pad->SetState(ps);
  }
}

RS_EXPORT void rsim_set_ball_state(
    int h,
    float px, float py, float pz,
    float vx, float vy, float vz,
    float ax, float ay, float az) {
  auto* slot = getSlot(h);
  if (!slot) return;
  BallState st = BallState();
  st.pos = {px, py, pz};
  st.vel = {vx, vy, vz};
  st.angVel = {ax, ay, az};
  st.rotMat = RotMat::GetIdentity();
  slot->arena->ball->SetState(st);
  if (std::fabs(py) < RLConst::SOCCAR_GOAL_SCORE_BASE_THRESHOLD_Y) {
    slot->lastScoredTeam = -1;
    slot->goalEmittedSinceReset = false;
  }
}

RS_EXPORT void rsim_set_car_pose(
    int h, int carId,
    float px, float py, float pz,
    float yaw, float pitch, float roll,
    float vx, float vy, float vz,
    float boost, int isOnGround) {
  auto* slot = getSlot(h);
  if (!slot) return;
  Car* car = slot->arena->GetCar((uint32_t)carId);
  if (!car) return;
  CarState st = CarState();
  st.pos = {px, py, pz};
  st.rotMat = Angle(yaw, pitch, roll).ToRotMat();
  st.vel = {vx, vy, vz};
  st.angVel = {0, 0, 0};
  st.boost = slot->infiniteBoost ? 100.0f : boost;
  st.isOnGround = isOnGround != 0;
  car->SetState(st);
  syncCarBookkeeping(car, st);
}

// Full CarState setter for Nexto / external RLBot state setting.
// ptr layout (24 floats): pos(3), vel(3), angVel(3), rotMat(fwd3, right3, up3),
//   boost, isOnGround, hasJumped, hasDoubleJumped, hasFlipped, isDemoed
RS_EXPORT void rsim_set_car_state_full(int h, int carId, const float* p) {
  auto* slot = getSlot(h);
  if (!slot) return;
  Car* car = slot->arena->GetCar((uint32_t)carId);
  if (!car) return;
  CarState st = CarState();
  st.pos = {p[0], p[1], p[2]};
  st.vel = {p[3], p[4], p[5]};
  st.angVel = {p[6], p[7], p[8]};
  st.rotMat = RotMat({p[9], p[10], p[11]}, {p[12], p[13], p[14]}, {p[15], p[16], p[17]});
  st.boost = p[18];
  st.isOnGround = p[19] != 0;
  st.hasJumped = p[20] != 0;
  st.hasDoubleJumped = p[21] != 0;
  st.hasFlipped = p[22] != 0;
  st.isDemoed = p[23] != 0;
  car->SetState(st);
  syncCarBookkeeping(car, st);
}

RS_EXPORT void rsim_step(int h, int ticks) {
  auto* slot = getSlot(h);
  if (!slot || ticks <= 0) return;
  slot->events.clear();
  Arena* arena = slot->arena;

  for (int t = 0; t < ticks; t++) {
    Vec prevBallVel = arena->ball->GetState().vel;
    arena->Step(1);
    BallState bs = arena->ball->GetState();
    bool anyCarHit = false;

    for (auto& kv : arena->_carIDMap) {
      Car* car = kv.second;
      if (slot->infiniteBoost) car->_internalState.boost = 100.0f;
      const auto& hi = car->_internalState.ballHitInfo;
      if (hi.isValid && hi.tickCountWhenHit != slot->lastCarHitTick[car->id]) {
        slot->lastCarHitTick[car->id] = hi.tickCountWhenHit;
        anyCarHit = true;
        float dv = (bs.vel - prevBallVel).Length();
        float rec[EVENT_STRIDE] = {};
        rec[0] = (float)EVENT_BALL_HIT;
        rec[1] = (float)arena->tickCount;
        rec[2] = (float)car->id;
        rec[3] = dv;
        rec[4] = hi.ballPos.x; rec[5] = hi.ballPos.y; rec[6] = hi.ballPos.z;
        rec[7] = hi.relativePosOnBall.x; rec[8] = hi.relativePosOnBall.y; rec[9] = hi.relativePosOnBall.z;
        rec[10] = hi.extraHitVel.Length();
        rec[11] = (hi.tickCountWhenExtraImpulseApplied == hi.tickCountWhenHit) ? 1.0f : 0.0f;
        slot->pushEvent(rec);
      }
    }

    if (!anyCarHit) {
      // Subtract gravity delta over one tick to isolate wall/floor bounce delta
      Vec expected = prevBallVel + Vec(0, 0, arena->GetMutatorConfig().gravity.z * arena->tickTime);
      float dv = (bs.vel - expected).Length();
      if (dv > 140.0f) {
        float rec[EVENT_STRIDE] = {};
        rec[0] = (float)EVENT_BALL_BOUNCE;
        rec[1] = (float)arena->tickCount;
        rec[2] = dv;
        rec[3] = bs.pos.x; rec[4] = bs.pos.y; rec[5] = bs.pos.z;
        slot->pushEvent(rec);
      }
    }

    const auto& pads = arena->GetBoostPads();
    if (slot->prevPadActive.size() != pads.size()) slot->prevPadActive.assign(pads.size(), 1);
    for (size_t i = 0; i < pads.size(); i++) {
      uint8_t active = pads[i]->GetState().isActive ? 1 : 0;
      if (slot->prevPadActive[i] && !active) {
        float rec[EVENT_STRIDE] = {};
        rec[0] = (float)EVENT_PAD_PICKUP;
        rec[1] = (float)arena->tickCount;
        rec[2] = (float)i;
        rec[3] = pads[i]->config.isBig ? 1.0f : 0.0f;
        rec[4] = (float)(pads[i]->GetState().prevLockedCarID);
        slot->pushEvent(rec);
      }
      slot->prevPadActive[i] = active;
    }
  }
}

RS_EXPORT const float* rsim_get_events_ptr(int h) {
  auto* slot = getSlot(h);
  return (slot && !slot->events.empty()) ? slot->events.data() : nullptr;
}
RS_EXPORT int rsim_get_event_count(int h) {
  auto* slot = getSlot(h);
  return slot ? (int)(slot->events.size() / EVENT_STRIDE) : 0;
}

RS_EXPORT int rsim_write_snapshot(int h, float* out) {
  auto* slot = getSlot(h);
  if (!slot || !out) return 0;
  Arena* arena = slot->arena;
  int carCount = (int)arena->_carIDMap.size();
  const auto& pads = arena->GetBoostPads();
  int padCount = (int)pads.size();

  int o = 0;
  out[o++] = (float)arena->tickCount;
  out[o++] = (float)carCount;
  out[o++] = (float)padCount;
  out[o++] = (float)slot->lastScoredTeam;

  BallState bs = arena->ball->GetState();
  out[o++] = bs.pos.x; out[o++] = bs.pos.y; out[o++] = bs.pos.z;
  out[o++] = bs.vel.x; out[o++] = bs.vel.y; out[o++] = bs.vel.z;
  out[o++] = bs.angVel.x; out[o++] = bs.angVel.y; out[o++] = bs.angVel.z;
  out[o++] = bs.rotMat.forward.x; out[o++] = bs.rotMat.forward.y; out[o++] = bs.rotMat.forward.z;
  out[o++] = bs.rotMat.right.x; out[o++] = bs.rotMat.right.y; out[o++] = bs.rotMat.right.z;
  out[o++] = bs.rotMat.up.x; out[o++] = bs.rotMat.up.y; out[o++] = bs.rotMat.up.z;
  out[o++] = arena->ball->GetRadius();
  out[o++] = arena->ball->GetMass();

  for (auto& kv : arena->_carIDMap) {
    Car* car = kv.second;
    CarState cs = car->GetState();
    int base = o;
    uint32_t flags = 0;
    if (cs.isOnGround) flags |= 1u << 0;
    if (cs.hasJumped) flags |= 1u << 1;
    if (cs.hasDoubleJumped) flags |= 1u << 2;
    if (cs.hasFlipped) flags |= 1u << 3;
    if (cs.isFlipping) flags |= 1u << 4;
    if (cs.isJumping) flags |= 1u << 5;
    if (cs.isBoosting) flags |= 1u << 6;
    if (cs.isSupersonic) flags |= 1u << 7;
    if (cs.isAutoFlipping) flags |= 1u << 8;
    if (cs.isDemoed) flags |= 1u << 9;
    if (cs.HasFlipOrJump()) flags |= 1u << 10;
    if (cs.HasFlipReset()) flags |= 1u << 11;
    if (cs.GotFlipReset()) flags |= 1u << 12;
    if (cs.worldContact.hasContact) flags |= 1u << 13;

    out[o++] = (float)car->id;
    out[o++] = (car->team == Team::BLUE) ? 0.0f : 1.0f;
    out[o++] = (float)slot->carPreset[car->id];
    out[o++] = (float)flags;

    out[o++] = cs.pos.x; out[o++] = cs.pos.y; out[o++] = cs.pos.z;
    out[o++] = cs.vel.x; out[o++] = cs.vel.y; out[o++] = cs.vel.z;
    out[o++] = cs.angVel.x; out[o++] = cs.angVel.y; out[o++] = cs.angVel.z;
    out[o++] = cs.rotMat.forward.x; out[o++] = cs.rotMat.forward.y; out[o++] = cs.rotMat.forward.z;
    out[o++] = cs.rotMat.right.x; out[o++] = cs.rotMat.right.y; out[o++] = cs.rotMat.right.z;
    out[o++] = cs.rotMat.up.x; out[o++] = cs.rotMat.up.y; out[o++] = cs.rotMat.up.z;

    out[o++] = cs.boost;
    out[o++] = cs.handbrakeVal;
    out[o++] = cs.jumpTime;
    out[o++] = cs.flipTime;
    out[o++] = cs.airTime;
    out[o++] = cs.airTimeSinceJump;
    out[o++] = cs.boostingTime;
    out[o++] = cs.supersonicTime;
    out[o++] = cs.demoRespawnTimer;
    out[o++] = cs.autoFlipTimer;

    out[o++] = cs.worldContact.contactNormal.x;
    out[o++] = cs.worldContact.contactNormal.y;
    out[o++] = cs.worldContact.contactNormal.z;

    out[o++] = cs.flipRelTorque.x;
    out[o++] = cs.flipRelTorque.y;
    out[o++] = cs.flipRelTorque.z;

    for (int w = 0; w < 4; w++) {
      if (w < car->_bulletVehicle.m_wheelInfo.size()) {
        const auto& wi = car->_bulletVehicle.m_wheelInfo[w];
        out[o++] = wi.m_raycastInfo.m_isInContact ? 1.0f : 0.0f;
        out[o++] = wi.m_isInContactWithWorld ? 1.0f : 0.0f;
        out[o++] = wi.m_raycastInfo.m_suspensionLength * BT_TO_UU;
        out[o++] = wi.m_steerAngle;
        out[o++] = wi.m_raycastInfo.m_contactPointWS.x() * BT_TO_UU;
        out[o++] = wi.m_raycastInfo.m_contactPointWS.y() * BT_TO_UU;
        out[o++] = wi.m_raycastInfo.m_contactPointWS.z() * BT_TO_UU;
      } else {
        for (int k = 0; k < 7; k++) out[o++] = 0.0f;
      }
    }
    while (o < base + CAR_FLOATS) out[o++] = 0.0f;
  }

  for (auto* pad : pads) {
    BoostPadState ps = pad->GetState();
    out[o++] = pad->config.pos.x;
    out[o++] = pad->config.pos.y;
    out[o++] = pad->config.pos.z;
    out[o++] = pad->config.isBig ? 1.0f : 0.0f;
    out[o++] = ps.isActive ? 1.0f : 0.0f;
    out[o++] = ps.cooldown;
  }
  return o;
}

// Fast analytic camera-vs-arena signed distance (positive inside, in UU).
// Avoids firing long rays through RocketSim's btRSBroadphase (which warns on
// rays > 7.4 uu because it is tuned strictly for short wheel suspension rays).
static float cameraArenaSdf(float x, float y, float z) {
  using namespace OpenLeagueMesh;
  const float ax = std::fabs(x), ay = std::fabs(y);
  const float invS2 = 0.70710678f;
  const float dSide = HX - ax;
  const float dBack = HY - ay;
  const float dCham = (CHAMFER - ax - ay) * invS2;
  // Horizontal corner-filleted distance from wall
  const float a = std::min(dSide, std::min(dBack, dCham));
  const float rf = (dBack < dSide && ay > 4000.0f)
    ? RF_BACK * smoothstep(GX_OUT, GX_OUT + R_GOAL_TAPER, ax)
    : RF_SIDE;
  float dShell = std::min(a, std::min(z, HZ - z));
  if (rf > 0.0f && a < rf && z < rf) {
    float dx = rf - a, dz = rf - z;
    dShell = rf - std::sqrt(dx * dx + dz * dz);
  }
  if (a < R_CEIL && z > HZ - R_CEIL) {
    float dx = R_CEIL - a, dz = z - (HZ - R_CEIL);
    dShell = R_CEIL - std::sqrt(dx * dx + dz * dz);
  }
  // Union with both goal recesses (extending 200 uu inside the end wall)
  const float gMinY = HY - 200.0f;
  const float gMaxY = HY + GD;
  const float gx = GX - ax;
  const float gy = std::min(ay - gMinY, gMaxY - ay);
  const float gz = std::min(z, GZ - z);
  float dGoal;
  if (gx >= 0 && gy >= 0 && gz >= 0) {
    dGoal = std::min(gx, std::min(gy, gz));
  } else {
    float ox = gx < 0 ? -gx : 0, oy = gy < 0 ? -gy : 0, oz = gz < 0 ? -gz : 0;
    dGoal = -std::sqrt(ox * ox + oy * oy + oz * oz);
  }
  return std::max(dShell, dGoal);
}

// Raycast against static arena geometry (in UU) for smooth camera containment.
// Returns 1 on hit and writes [fraction, hx, hy, hz, nx, ny, nz] to out7.
RS_EXPORT int rsim_raycast_world(
    int /*h*/,
    float ox, float oy, float oz,
    float dx, float dy, float dz,
    float maxDist, float* out7) {
  if (!out7 || maxDist <= 0.0f) return 0;
  float t = 0.0f;
  for (int i = 0; i < 32; i++) {
    float px = ox + dx * t, py = oy + dy * t, pz = oz + dz * t;
    float d = cameraArenaSdf(px, py, pz);
    if (d <= 0.5f) {
      const float e = 1.0f;
      float nx = cameraArenaSdf(px + e, py, pz) - cameraArenaSdf(px - e, py, pz);
      float ny = cameraArenaSdf(px, py + e, pz) - cameraArenaSdf(px, py - e, pz);
      float nz = cameraArenaSdf(px, py, pz + e) - cameraArenaSdf(px, py, pz - e);
      float nl = std::sqrt(nx * nx + ny * ny + nz * nz);
      if (nl < 1e-6f) { nx = 0; ny = 0; nz = 1; nl = 1; }
      out7[0] = OpenLeagueMesh::clampf(t / maxDist, 0.0f, 1.0f);
      out7[1] = px; out7[2] = py; out7[3] = pz;
      out7[4] = nx / nl; out7[5] = ny / nl; out7[6] = nz / nl;
      return 1;
    }
    t += std::max(d * 0.9f, 1.0f);
    if (t > maxDist) return 0;
  }
  return 0;
}
