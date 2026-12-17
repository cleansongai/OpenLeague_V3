# AGENT-THOUGHTS-SCRATCHPAD

_OpenLeague — running notes for the coding agent (and curious manager)_
_Last updated: Dec 17, 2026 (day 4)_

---

## ★ THE PIVOT (Dec 17, 2026): example zip = new game foundation
Manager supplied `open-source-rocket-league-replica.zip` ("use this to start").
PROVENANCE (confirmed by manager Dec 17): the example is the MANAGER'S OWN
code, from their own git repo, AI-generated (arena.ai). Fully ours to use,
modify and relicense — no third-party claim on the game shell.
It is EXACTLY our project philosophy — even self-branded **OpenLeague**:
React + three.js + **RocketSim v2.2.1+PR86 compiled to WASM** (own flat C ABI
bridge `_rsim_*`: 120Hz step, zero-alloc float snapshots, per-wheel suspension
telemetry, hit/bump/demo/goal/pad events, kickoff resets, raycasts).
Clean-room parametric DFH mesh (soccar_mesh.hpp, RLBot/RLUtilities-derived —
legal like ours), menus/HUD/bot/settings, builds to a single HTML via
vite-plugin-singlefile. MIT-attributed throughout (README/NOTICE done).

Why this wins: our hand-rolled JS physics took days of tuning and still had
residuals; RocketSim IS the community-standard accurate sim. Game physics
question answered permanently. Our JS engine remains in viewer/ for
teaching/comparison; auto-tuner's job ends once RS is authoritative.

Layout:
- `game/`            → the example app (new OpenLeague game). Needs
  `src/game/physics/rocketsim_wasm.js` (built from source, in progress).
- `game/src/game/physics/wasm/` → bridge.cpp + soccar_mesh.hpp + build.sh
- emsdk 7.0.5 installed at `C:\Users\Olse498\emsdk` (emsdk.bat; .ps1 blocked
  by execution policy like npm.ps1). RocketSim clone (PR86) at
  `%TEMP%\opencode\RocketSim` — RE-CLONE if temp cleaned; see wasm/README.md.
- `physics/rocketsim/` → airdojo prebuilt rocketSim.{wasm,mjs,d.ts} (different
  Embind API — fallback/backup, NOT the game's module).
- `NOTICE.md` → RocketSim MIT + Bullet zlib + airdojo MIT attributions.

Merge plan (game shell = example; our strengths grafted in):
1. ✅ DONE — WASM built (704K single-file ES6), game built (game/dist/index.html
   1.77MB single file), boots clean, free play verified playable:
   engine string "RocketSim 2.2.1 + PR #86 (Bullet 3.24 WASM)", 11604 collision
   tris, ball rest z=93.15 (matches our measurement!), 6 hitbox presets,
   bots drive in attract mode. window.OpenLeague API: getSnapshot/setControls/
   setActionIndex(Nexto table)/setManualStep/step — graft points ready.
2. NEXT — graft RLBot live ghost into game scene (WS:8124 → ghost car mesh).
3. Sandbox 2P (arrow keys) on RS; Phase-4 RL bot (RS env / Nexto actions).
Windows build gotchas (also in game/src/game/physics/wasm/README.md):
- rename RocketSim libsrc/bullet3-3.24/VERSION after cloning (libc++ <version>
  shadowing); use emsdk.bat not .ps1; git-bash from "C:\Program Files\Git\bin".

Build commands (bash = "C:\Program Files\Git\bin\bash.exe"):
  source /c/Users/Olse498/emsdk/emsdk_env.sh
  ROCKETSIM_DIR=/c/Users/Olse498/AppData/Local/Temp/opencode/RocketSim \
  bash game/src/game/physics/wasm/build.sh
Then: npm.cmd run build (game/). Serve: bridge already serves ROOT at :8123
→ game/dist/index.html reachable at /game/dist/.

## Mission
Open-source Rocket-League-style physics: reimplement the PUBLIC game mechanics
(RocketSim approach) with 100% original code. Real RL is used only as ground
truth data via RLBot v5. Goal: physics so close that gameplay feels identical,
then: custom cars/arenas, physics presets, our own RL-trained bot (Phase 4).

## Architecture (what lives where)

```
Start Viewer.bat        → bridge (serves viewer + records + streams)
Start AutoTune.bat      → auto-tuner (tweaks constants against live play)
bridge/rlbot_bridge.py  → TCP:23234 (RLBotServer, flatbuffers) → JSON
                          → WS :8124 (viewer) + HTTP :8123 (serves ROOT)
                          → Recorder: 120Hz ticks → captures/cap_*.ndjson
viewer/index.html       → three.js scene, live view, sandbox, ghost, panels
physics/constants.json  ← SINGLE SOURCE OF TRUTH (tuner writes it)
physics/ball.js         → stepBall: gravity/drag/roll/bounce/walls
physics/car.js          → stepCar: state machine (ground/jump/air/dodge/land)
                          quaternions, carAxes, angVelFromRecorded
physics/ballcar.js      → applyCarBallTouch (hybrid trigger, speed-table)
physics/curvature.js    → steering curvature table
tools/*.mjs|py          → validators/tuners/analyzers (see Tool inventory)
captures/               → tick recordings (auto-compress to .gz on close)
```

## CRITICAL CONVENTIONS (each of these caused a bug once — do not guess)
- **Field length is RL y-axis** (goals at y=±5120!). Width is x (±4096). z up.
- Scene mapping: `scene = (rl_x, rl_z, −rl_y)`, scale 1/100 (uu→m). Pure rotation, det+1.
- **RLBot v5 `av` is WORLD frame with x/y signs FLIPPED** vs our convention.
  Use `angVelFromRecorded(av) = (−x, −y, z)`. (Solved by brute-forcing 96 hypotheses.)
- **Steer sign**: RLBot v5 `s=+1` turns the car LEFT on our screen (verified by
  rendering). Sandbox maps D→s=−1. Physics `yaw_sign=+1` is correct for data.
- Rotator Euler: R = Rz(yaw)·Ry(pitch)·Rx(roll); forward=(cp·cy, cp·sy, −sp).
  Pitch + = nose DOWN (in our convention). Quaternion round-trip verified.
- Land snap: `rot = [yaw, 0, 0]` — RL snaps to wheels on landing.

## MEASURED FACTS (from real captures — do not re-derive by guessing)
- Gravity −650 uu/s²; ball drag **exponential 0.0305/s** (tuner refined to 0.0307)
- Ball flight match: **0.04uu over 0.63s** (effectively exact)
- Ball rest height **93.2uu** (NOT geometric 91.25); roll drag ~13%/s
- Ball bounce restitution ~0.53-0.547; micro-bounces at rest (dribble contact)
- Touch impulse: **speed-dependent!** slow ~2.6×, mid ~1.4×, fast shots ~1.1×
  (see ball.touch_response table). Direction: fitted center-to-center beats
  OBB normal on aggregate (128 vs 155uu), but OBB handles slow dribbles better
  (c2c normal degenerates to vertical under the ball). Current: c2c + speed
  table + momentum-alignment blend for speed>2000. ~133uu mean residual.
- Touch trigger is CONTINUOUS (CCD): impulse fires while ball is still
  ~10-20uu OUTSIDE the hitbox. Never gate on dist ≤ R only.
- Jump: impulse 292 (measured 295.7) + hold accel 1458 max 0.2s
- Dodge: impulse ~500-576 horizontal, vz UNCHANGED; flip angular velocity
  PINNED at 5.50 rad/s for ~0.45s, then momentum decays (air damping ~2.5-3.5/s)
  - flip axis ⊥ dodge dir in local plane; flip_sign=−1 (fitted + confirmed by av frame)
  - dodge direction uses STICK MEMORY (direction held before the press —
    Nexto releases throttle at the dodge tick)
- Double jump: +292 vz; input effects lag ~1 tick (recorded input at state N
  applies to step N→N+1 for discrete presses)
- Car ground: throttle cap 1410 (measured 1404), boost cap 2300, supersonic 2200,
  boost burn exactly 33.33/s, curvature table × 0.85, lateral friction ~15-22
- Boost pads: 34 (6 big); goals reported by FieldInfo: 1920×752, depth 880
- Kickoff spawns exist at (±256, ∓3840) etc. — field length on y confirmed

## GOTCHAS (burned once, remember)
- **Recorder strips `pads` from most lines** (delta encoding) — viewer/tools
  must guard `s.pads || []`.
- Ball can be `null` during goal explosions; cars TELEPORT on respawn/kickoff.
  Validators must filter: null ball, jumps >100uu/tick, phase!=Active windows.
- Browsers PAUSE rAF in hidden tabs → sandbox needs catch-up bursts (240 cap);
  transforms for LIVE data are applied in the message handler, not rAF.
- HTTP server serves PROJECT ROOT → viewer at /viewer/, physics importable as
  ../physics/*.js. Module caching: force-reload (Ctrl+F5) after physics edits.
- findCapture prefers newest-mtime .ndjson → live recording wins over
  decompressed archives. Beware analyzing the wrong file (scripts must accept
  an explicit path arg).
- Multiple tuner instances fight over constants.json — ONE only (check `node`
  process count before starting another).
- The big decompressed capture (500MB) may be on disk during analysis —
  re-compress with tools/compress_captures.py when finished.

## OPEN QUESTIONS / HYPOTHESES (the queue, with my thinking)

### 1. Touch residual structure — ANALYZED (329 impulses, analyze_touch_structure.py)
Findings (residual mean 356 / median 283 uu/s):
  - flipping car at touch: residual 524 vs 255 (2x worse!) → dodge hits carry
    extra momentum beyond the center-based impulse law
  - aerial (not grounded) car: 476 vs 249 → rotational surface velocity matters
  - ball spin change correlates monotonically (242 / 377 / 565 for 0-2/2-6/6+)
  - residual rises with approach speed (200 → 810)
  IMPLEMENTED so far: surface-relative contact velocity (v + ω×r on BOTH
  bodies), ball spin transfer from off-centre impulse (Δω = 5/(2R²)·(r×Δv)).
  Aggregate unchanged (~133uu) — expected: the K table was fitted on CENTRE
  velocity so it absorbed the average effect. NEXT: refit the K speed-table
  using SURFACE-relative velocities (analyze_touch_speed.py needs the same
  vrelSurf), then re-validate. Also test "dodge-hit special impulse" for
  flipping cars explicitly.
### 2. Flip rotation completeness — PARTIALLY DONE: flip_time 0.45→0.65
   (documented dodge-torque duration; tuner is insensitive on aggregate but
   direct dump measured the 5.5 pin — kept). Per-dodge orientation check still
   TODO with fresh captures.
### 3. Corner chamfer planes for cars — DONE (v1): 45° chamfer at
   |x|+|y| = 8064 (cut 1152), verified in sandbox (car slides along diagonal).
   RL's corners may be curved — refine with capture data later.
### 4. Car wall-riding — DONE (v1!): sticky force (325, supersonic 525) +
   curve redirect: driving into a wall at an angle (needs tangential speed
   >300 + pressing in >100) converts the into-wall speed to up-the-wall speed
   (RL's floor-wall CURVE does this). Car climbs, stalls under gravity, slides
   back, lands level. Jump off wall = impulse along surface normal.
   - FOUND+FIXED another handedness bug: basis→quaternion must use
     right = up × forward (was forward × up → det -1 mirrored rotations).
   - TODO: validate against real captures (wall-ride segments); ceiling
     driving (sticky 325 < gravity 650 → brief ceiling stick then peel).
### 5. Car-vs-car bumps + demolition — DONE (v1, physics/carcar.js):
   - soft contacts (vrelN > -300): separation constraint, no restitution
     (matches data: most bumps are sustained nudges, dv≈0)
   - hard hits: bounce, bump_restitution 0.4 (tunable)
   - demolition: supersonic-flagged car touching another demolishes it
     (measured victims all supersonic-flagged); both-supersonic → both
   - respawn: 3 s later at spawn, boost 33 (documented)
   - verified: head-on bump conserves momentum exactly; demo + respawn work
   - TODO: validate against real capture sequences (once more bump-heavy
     captures exist — the current data has mostly gentle contacts); sandbox
     2-player mode (arrows for P2) to playtest bumps directly
### 6. Ghost divergence sources ranked (from live PHY bar): touches > aerials
   > everything else. Ball Δ@5s ≈ 140uu (was 8964 — 60x better), car ≈ 1200uu.

### TOUCH LAW: replaced by the EXACT RocketSim mechanic (day 3 evening)
Source: RocketSim Ball.cpp _OnHit (MIT) + RLConst.h constants:
  1. Base Bullet contact: friction 2.0, restitution 0.0 (NO bounce!)
  2. Extra impulse (once per 2 ticks, velocity-cache pattern):
     hitDir = normalize(relPos * (1,1,0.35))
     forwardAdjust = carForward * (hitDir·carForward) * (1-0.65)
     hitDir = normalize(hitDir - forwardAdjust)
     addedVel = hitDir * min(|relVel|, 4600) * CURVE(relSpeed)
     CURVE: 0→0.65, 500→0.65, 2300→0.55, 4600→0.30
  3. This EXPLAINS our measurements: the fitted 1.45× response = base + extra;
     the speed table = the curve; momentum alignment = the forward adjustment!
  → Our approximations were shadow measurements of this real mechanism.
  IMPLEMENT: replace the fitted table with this exact recipe.

### OTHER EXACT CONSTANTS ACQUIRED (RLConst.h) — to port:
  - Ball: drag 0.03, rest Z 93.15 (we measured 93.2!), max ang speed 6,
    friction 0.35, restitution 0.6
  - Boost: ground 991.67, AIR 1058.33 (we had ground-only!), burn 33.33,
    recharge 10/s after 0.25s delay
  - Jump: 291.67 + hold 1458.33 max 0.2s, double-jump window 1.25s
  - Flip: Z-damp 0.35 during 0.15-0.21s after dodge, torques X260/Y224,
    initial vel scale 500, pitch-lock 1s+0.3s
  - Air control: torque (130,95,400), damping (30,20,50)
  - Steering: STEER-ANGLE curve (0.5336 rad @0 → 0.0345 @3000) — wheels
    steer (geometry), not a yaw-rate hack; powerslide is ANALOG (rise 5/s,
    fall 2/s); lateral friction curve 1→0.2 by speed
  - Braking: torque 180×14.583 (verify application in Car.cpp); coasting:
    full-brake under 25 uu/s, 0.15 brake factor
  - Bumps: BUMP_VEL_AMOUNT curves (ground: 1100@1400, 1530@2200; air: 1390/
    1945; upward: 278/417), cooldown 0.25s, min forward dist 64.5
  - Supersonic: start 2200, maintain ≥2100 for 1s (hysteresis!)
  - Arena: friction 0.6, restitution 0.3, height 2048; goal threshold y
    5124.25; spawns/responses exact (respawn y ∓4608, boost 33? = BOOST_SPAWN
    AMOUNT MAX/3 ✓)
  - Car mass 180, ball mass 30 (=180/6)
- Refit with SURFACE velocities (tools/refit_touch_surface.py): response is
  ~FLAT in speed (1.3-1.6) — the old "2.6x slow" was an artifact of flipping
  cars (surface speed >> centre speed). Table updated in constants.json.
- Impulse residual: 353→314 mean / 285→238 median (~16% better). This is
  likely near the floor for single-tick instantaneous-impulse models; the
  remainder is RL's multi-tick contact solver behaviour.
- **DAY 3: replaced the heuristic trigger with CCD hard-surface contact**
  (applyCarBallTouch now takes prevBallPos; the ball's tick motion is swept
  in substeps capped at R/4 — tunnelling is geometrically IMPOSSIBLE):
  - ball placed EXACTLY on the hitbox surface at contact (hard constraint)
  - verified: 1000/2300/4000/6000 uu/s balls NEVER pass through a car,
    impulse fires on contact, ball bounces off like a hard surface
  - callers updated: sandbox, ghost (per-real-car), validator
  - aggregate after-touch error ~137uu (drift-dominated; the impulse law
    itself is at its floor)
- Deferred: explicit dodge-hit bonus test; refit table per OBB normal (obb
  table measured too, similar).

## TOOL INVENTORY
- validators: validate_ball, validate_bounce, validate_car, validate_carwall,
  validate_ballcar (all .mjs, take capture path)
- tuners: auto_tune (live, writes constants.json + tuning_log.jsonl),
  tune_bounce, tune_car, tune_air, tune_aircontrol
- analyzers: analyze_bounces, analyze_car, analyze_jumps, analyze_ballcar,
  analyze_touch_speed, fit_touch_model (numpy LSQ)
- debuggers: debug_dodge, debug_touch, diag_car, diag_bounce, inspect_event,
  inspect_dodge, test_av_frame2 (frame solver), check_gaps
- maintenance: compress_captures, decompress_capture, test_compaction,
  test_recorder_compress
- viewer debug hook: `window.__ol` = {sandbox, ghost, keys, stepSandbox,
  resetSandbox, ghostSync, PHYS}

## ACCURACY SCOREBOARD (evening day 2)
- Ball flight: 0.04uu/0.63s — EXACT
- Ball bounce: 3-26uu/0.5s (window-dependent; structural micro-contact)
- Car ground: 13-20uu/0.5s
- Touch: ~133uu/0.5s aggregate
- Live PHY bar after 5s sync: ball ~140uu, car ~1200uu (aerial gaps)

## LICENSING DECISION (day 3): RocketSim is MIT (© 2022 ZealanL)
- Verified from the repo LICENSE: use/port/modify freely WITH attribution.
- Decision: (a) port missing mechanics from RocketSim's C++ source into our
  JS framework (car-ball response, suspension) — attribution in credits;
  (b) use RocketSim (Python bindings) as the Phase-4 RL training engine —
  114k ticks/s/thread, proven SSL-level; (c) keep OUR JS engine for the game
  itself (browser needs it; already validated close).
- CAUTION: RocketSim's arena fidelity uses game-dumped collision meshes
  (RLArenaCollisionDumper) — do NOT ship those in OpenLeague; our analytic
  arena stays original.
- TODO: add a NOTICE/credits file (MIT attribution) when RocketSim-derived
  code lands in our tree.

## PHASE 4 (agreed direction): RL bot trained in OUR physics
- Stack: Node physics-server (batched env stepping over stdin/stdout JSON)
  + Python PPO (torch+CUDA available) + imitation warm-start from captures.
- Manager approved direction; not started yet. After physics phases.
- Note: manager asked "is the tuner like PPO?" → explained coordinate descent
  ≠ RL; RL is for policies, not 9 constants.
