# CONTEXT.md — OpenLeague handoff

_Last updated: Dec 18, 2026. Read this first, then `AGENT-THOUGHTS-SCRATCHPAD.md`
for the deep physics notes and measured constants._

---

## What this project is

**OpenLeague** — an open-source Rocket-League-style car soccer game.
The manager (the person you work for) is a **non-coder**: they never edit code.
They playtest, take screenshots, and describe what feels wrong ("too low",
"can't dodge", "goofy"). You do all the coding. Keep replies short, plain, and
free of jargon.

Legality is a hard rule: **original code/visuals only**, never Rocket League
assets (meshes, textures, sounds, names, logos). The physics reimplementation
follows RocketSim (MIT, © ZealanL) and Bullet 3.24 (zlib) with attribution in
`NOTICE.md`. The game is called OpenLeague, described as "Rocket-League-style",
and the menu footer says it is not affiliated with Psyonix or Epic Games.

## Where everything lives

```
New_OpenLeague/
├─ game/                     THE GAME (React + three.js + RocketSim WASM)
│  ├─ src/game/engine.ts     game engine: tick loop, camera, modes, SIDESWIPE
│  ├─ src/game/carVisual.ts  car body/wheels visual builder (shared w/ garage)
│  ├─ src/game/bindings.ts   rebindable keyboard/mouse controls
│  ├─ src/game/physics/      RocketSim WASM wrapper + constants + presetTable
│  ├─ src/components/        MainMenu, HUD, Garage, ModelLab, Sculptor, ...
│  ├─ src/App.tsx            screens: menu / match; touch UI; settings state
│  ├─ src/modeler.tsx        standalone Model Lab page entry
│  ├─ modeler.html           -> dist/modeler.html (own page)
│  ├─ public/CARS_MODELS/    drop-in custom car/wheel GLBs + manifest.json
│  └─ dist/                  BUILT OUTPUT (committed; what gets served)
├─ bridge/rlbot_bridge.py    RLBot v5 -> JSON/WS bridge + recorder
│                            serves project ROOT at http://localhost:8123
├─ viewer/index.html         live-match analysis cockpit (not the game)
├─ physics/                  our own validated JS physics engine (legacy;
│                            still powers the viewer sandbox/comparison)
├─ tools/                    validators, analyzers, auto-tuner
├─ captures/                 ground-truth recordings (.gz) - NOT in git
├─ AGENT-THOUGHTS-SCRATCHPAD.md   project memory: conventions, measurements
├─ NOTICE.md                 third-party licenses (RocketSim/Bullet/airdojo)
└─ CONTEXT.md                this file
```

## How to run / build / test

- **Build the game:** `cd game; npm.cmd run build` → writes `game/dist/`.
  (PowerShell blocks `npm.ps1`; always use `npm.cmd`.)
- **Play locally:** double-click `Start OpenLeague.bat` (starts the bridge and
  opens the game), or with the bridge running open
  `http://localhost:8123/game/dist/index.html`
  (Model Lab: `http://localhost:8123/game/dist/modeler.html`).
- **Bridge:** `python bridge/rlbot_bridge.py`. It serves the project root on
  :8123 (HTTP) and :8124 (WebSocket) and retries RLBotServer forever if
  Rocket League isn't running. Single-instance lock at `bridge/bridge.lock`:
  if the bridge crashed, delete it (an empty lock makes startup crash with
  WinError 87).
- **Live real-game data:** only when the manager starts Rocket League + the
  RLBot GUI (RLBotServer listens on TCP 23234).
- **Deploy:** Vercel builds nothing and serves `game/dist` as the site root
  (`vercel.json`: `{ "framework": null, "outputDirectory": "game/dist" }`).
  The live site: openleague-v3.vercel.app.
- **Git:** repo `https://github.com/cleansongai/OpenLeague_V3.git`, branch
  `main`. Identity is configured; push works; there is no `gh` CLI. Commit and
  push after every finished change.

## Axis & coordinate facts (these caused bugs twice)

- RocketSim: field length is **Y** (goals at y=±5120, half-length 5120),
  width **X** (±4096), **Z** up.
- Three.js scene mapping: `scene = (rs.x, rs.z, -rs.y) * UU` (UU = 0.01 m).
  So the **field length runs along three.js X**, width along Z.
- SIDESWIPE camera must look along **three Z** (the width axis) so the field
  length + goals run left-right on screen. Looking along X faces a goal
  head-on (the manager will call it out).
- RLBot v5 `av` (angular velocity) is world-frame with x/y sign-flipped.

## The game's debug/automation API (window.OpenLeague)

`getSnapshot()`, `setControls(carId, controls)`, `setActionIndex(carId, i)`
(Nexto action table), `clearControls`, `setManualStep(bool)`, `step(ticks)`,
`setTouchControls({throttle,steer,pitch,jump,boost,handbrake})`,
`_scene`, `_camera`, `_sideCam()`, `_state()` (phase/paused/playerId/mode),
`_lastCtrl()` (controls the player car received), `presets` (hitbox data).
Add `?touch=1` to the URL to force touch UI on desktop.

## Testing workflow (learned the hard way)

- After every build: **reload the page with cache bypass** before testing.
  (A stale build once cost an hour of fake-bug hunting.)
- Verify with the browser tools (snapshot / evaluate / screenshot). Never
  claim a fix without exercising it: dispatch real or synthetic input and
  read the state back via the debug API.
- The browser tab in the desktop app auto-pauses the game on focus changes,
  and background tabs throttle requestAnimationFrame. For deterministic
  tests use `setManualStep(true)` + `step(n)` and the `_state`/`_lastCtrl`
  probes. Wait for the kickoff countdown (it's sim-time driven now).
- Powershell mangles inline python with quotes: write a `.py` script file and
  run it instead.
- Prefer small python patch scripts over manual multi-file edits, and always
  assert the anchor text exists before replacing.

## Controls (defaults; all rebindable in Settings)

WASD drive · **RMB jump/dodge** · **LMB boost** · Shift powerslide (+A/D air
roll) · Q/E (Z/C) directional air roll · Space/F ball cam · R reset ball ·
H hitbox x-ray · 1-7 free-play setups · Esc pause · Tab scoreboard.
Touch devices: analog thumbstick (X drive/steer, Y air pitch) + BOOST/JUMP
buttons.

## What was just built (Dec 17-18)

- The manager supplied `open-source-rocket-league-replica.zip` (their own
  code, AI-generated) as the game foundation: React + three.js + RocketSim
  2.2.1 (+PR #86) WASM. The compiled engine was missing; it was built from
  source with emscripten (see `game/src/game/physics/wasm/README.md`).
- Rebindable controls, pointer lock while driving, garage with per-chassis
  turntable previews, 6 distinct car silhouettes, size-adaptive wheels.
- SIDESWIPE mode: same engine, orthographic side camera, lateral axis pinned
  each tick, walls/ceiling hidden, green pitch, car arrow + ball ring,
  dynamic zoom that always frames car and ball.
- Mobile: scrollable menu, touch stick + buttons, compact HUD on touch.
- Model Lab (own page `modeler.html`): parts-based mini modeler with
  primitives and imports, drag-to-transform (no sliders), scroll zoom,
  right-drag orbit, mirror/duplicate/delete, and a voxel SCULPT mode
  (carve/add from a solid hitbox block, mirror-X, GLB export).
- CARS_MODELS drop-in pipeline: custom body/wheel GLBs per chassis via
  `manifest.json`, loaded at runtime, procedural fallback.

## Known rough edges / good next steps

1. **Sideswipe feel:** air control authority and jump weight still under
   judgement ("jumping is a little weird" was reported). Stick mapping is
   now: absolute drive direction, car turns to face motion, stick Y owns air
   pitch (respects Invert Air Pitch), second jump always dodges, jump hold
   capped at 90 ms. Tune from playtest feedback.
2. **Car visuals:** the manager wants them "even better". The current car is
   a flat-shaded lofted hull + glasshouse (carVisual.ts). Iterate with
   screenshots from the garage turntable.
3. **Sideswipe arena:** currently the full Soccar arena viewed side-on with a
   follow camera. A dedicated short 2D arena (custom collision mesh via the
   bridge's shape API) would match real Sideswipe framing.
4. **RLBot ghost overlay inside the game** (race your recorded real car) -
   planned, not started. The bridge already streams live data.
5. **Phase 4: RL bot** trained on this exact RocketSim engine (PPO + CUDA
   available; Nexto action table is exposed via setActionIndex).
6. **Model Lab:** undo/redo, snap-to-ghost, more sculpt brushes.
7. Two-player sandbox mode (arrow keys) for bump playtesting.

## Manager preferences (observed)

- Short, plain-English replies; no jargon dumps.
- Everything via double-click .bat files.
- They push quality hard ("COOK UP", "keep working till it's perfect") and
  will roast bad visuals - that's useful signal, not discouragement.
- They like being shown one honest caveat with every "done".
