# Third-party notices

OpenLeague includes and builds upon the following open-source projects. We are
grateful to their authors. This project's own code, models, sounds and artwork
are original work; no Rocket League game assets are included or redistributed.

## RocketSim — MIT License

- Upstream: https://github.com/ZealanL/RocketSim (© 2022 ZealanL)
- Used for: the gameplay physics simulation (compiled to WebAssembly for the
  browser game; referenced for exact mechanics constants).
- The WebAssembly build targets RocketSim v2.2.1 plus PR #86 (replay parity).
- RocketSim is a third-party reimplementation, not the original Rocket League
  engine. License text: https://github.com/ZealanL/RocketSim/blob/main/LICENSE

## Bullet Physics 3.24 — zlib License

- Upstream: https://github.com/bulletphysics/bullet3
- Used for: low-level collision/dynamics inside RocketSim's simulation
  (RocketSim's bundled patched build, `libsrc/bullet3-3.24`).

## AirDojo — MIT License (reference implementation)

- Upstream: https://github.com/SteeBono/airdojo.app (© 2026 Stefano Bono)
- Used for: study reference for embedding RocketSim in the browser
  (Embind bridge design, telemetry layout, prebuilt-module fallback under
  `physics/rocketsim/`). AirDojo's bridge design informed ours; OpenLeague's
  bridge and game code are written for this project.

## RLBot (protocol reference)

- https://github.com/RLBot — RLBot v5 network protocol used by our bridge to
  observe live gameplay for validation and replay capture.
