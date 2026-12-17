# OpenLeague — Open-Source Rocket-League-Style Game

**OpenLeague** is an open-source rocket-powered car soccer game that runs in your
browser, with physics powered by **RocketSim** (the community's reference
reimplementation of the game's physics) compiled to WebAssembly, rendered with
three.js — plus a live "cockpit" for validating simulation against the real game
via RLBot v5.

> **Legal note:** this project reimplements publicly-known game *mechanics* with
> 100% original code, visuals and assets. No Rocket League game files, textures,
> models, names or audio are used or redistributed. See [NOTICE.md](NOTICE.md)
> for third-party licenses (RocketSim — MIT, Bullet Physics — zlib).

---

## Quick start (no coding needed)

| Double-click | What it does |
|---|---|
| **`Start OpenLeague.bat`** | Launches the game in your browser (starts the data bridge automatically) |
| **`Start Viewer.bat`** | Live 3D mirror of a real Rocket League match (via RLBot) + capture recorder |
| **`Start AutoTune.bat`** | Live auto-tuner for the legacy physics engine |

**Game controls:** WASD drive · Shift boost · Space jump · F ball cam ·
R reset ball · 1-7 kickoff setups · H hitbox x-ray.

Requires: [Node.js](https://nodejs.org) (for the bridge/tuner) and Python for
the RLBot bridge. The game itself is a single HTML file
(`game/dist/index.html`) — you can even open it directly.

## What's inside

```
game/          the game — React + three.js on RocketSim 2.2.1 (+PR #86) WASM
  src/game/physics/wasm/   bridge.cpp + clean-room arena mesh + build script
  dist/index.html          prebuilt single-file game (playable as-is)
bridge/        RLBot v5 → WebSocket/HTTP bridge + 120 Hz tick recorder
viewer/        analysis cockpit: live view, ghost overlay, per-axis graphs
physics/       our own validated JS physics engine (sandbox/comparison)
tools/         validators, analyzers, auto-tuner
captures/      local ground-truth recordings (not committed)
NOTICE.md      third-party licenses and credits
```

## Building the physics WASM

Only needed if you change `bridge.cpp` or the RocketSim version — the compiled
module is committed at `game/src/game/physics/rocketsim_wasm.js`. Instructions:
[`game/src/game/physics/wasm/README.md`](game/src/game/physics/wasm/README.md).

## Accuracy

The game simulation is RocketSim at 120 Hz — the same simulator used by the
competitive bot community, tick-accurate to the real game (kickoffs, pinches,
wall/ceiling driving, demos, boost pads, supersonic hysteresis and all).
Our own JS engine in `physics/` was validated against real captures first
(ball flight 0.02 uu error) and remains in the viewer for teaching/comparison.

## Roadmap

- [x] RocketSim-WASM game shell (menus, bots, HUD, garage, free play)
- [ ] RLBot ghost overlay inside the game (race your recorded real car)
- [ ] Two-player sandbox (arrow keys)
- [ ] Phase 4: RL bot trained on this exact simulator (PPO + CUDA)
