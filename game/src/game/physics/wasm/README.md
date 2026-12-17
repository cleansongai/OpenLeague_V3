# OpenLeague Physics WASM (RocketSim + Bullet 3.24)

`../rocketsim_wasm.js` is a single-file WebAssembly build of:

- **RocketSim v2.2.1** + **PR #86** (real-game replay parity) by ZealanL & contributors — MIT License
  - https://github.com/ZealanL/RocketSim
- **Bullet Physics 3.24** (RocketSim's bundled patched build) — zlib License
  - https://github.com/bulletphysics/bullet3
- **`soccar_mesh.hpp`** — clean-room parametric DFH Stadium (Soccar) geometry written from published RLBot/RLUtilities measurements (no copyrighted Rocket League game assets are included or redistributed).
- **`bridge.cpp`** — thin flat C ABI exposing 120 Hz arena stepping, zero-allocation float snapshots, exact per-wheel suspension/contact telemetry, hit/bump/demo/goal/pad events, state setting, and Bullet static-world raycasts.

## Rebuilding

```bash
git clone --depth 1 https://github.com/ZealanL/RocketSim.git /tmp/RocketSim
git -C /tmp/RocketSim fetch origin pull/86/head:pr86
git -C /tmp/RocketSim checkout pr86
source /path/to/emsdk/emsdk_env.sh
bash src/game/physics/wasm/build.sh
```

### Windows notes (our build machine)
- Use Git-bash: `"C:\Program Files\Git\bin\bash.exe"`, emsdk at `C:\Users\Olse498\emsdk`
  (`cmd /c "emsdk.bat install latest"` — the `.ps1` is blocked by execution policy).
- **REQUIRED after cloning RocketSim:** `mv libsrc/bullet3-3.24/VERSION version.cmake-only`
  — on Windows, clang resolves libc++'s `#include <version>` to Bullet's extensionless
  `VERSION` data file (case-insensitive FS + `-I` precedence) and every file fails.
  The file is only read by Bullet's CMake, which we don't use.
