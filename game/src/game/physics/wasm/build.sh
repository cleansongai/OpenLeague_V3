#!/usr/bin/env bash
set -euo pipefail
# Rebuilds src/game/physics/rocketsim_wasm.js from RocketSim (v2.2.1 + PR #86)
# and Bullet Physics 3.24 using Emscripten (em++).
# Usage: ROCKETSIM_DIR=/path/to/RocketSim bash src/game/physics/wasm/build.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../../.." && pwd)"
ROCKETSIM_DIR="${ROCKETSIM_DIR:-/tmp/RocketSim}"
BUILD_DIR="${BUILD_DIR:-/tmp/rsim_build}"
OUT_FILE="$ROOT_DIR/src/game/physics/rocketsim_wasm.js"

mkdir -p "$BUILD_DIR"
find "$ROCKETSIM_DIR/src" "$ROCKETSIM_DIR/libsrc" -name "*.cpp" | sort | xargs -P "${JOBS:-2}" -I{} bash -c '
  f="$1"; out="$2/$(echo "$f" | tr "/." "__").o"
  if [ ! -f "$out" ]; then
    em++ -O3 -std=c++20 -DRS_DONT_LOG -I"$3/src" -I"$3/libsrc/bullet3-3.24" -w -c "$f" -o "$out"
  fi
' _ {} "$BUILD_DIR" "$ROCKETSIM_DIR"

em++ -O3 -std=c++20 -DRS_DONT_LOG \
  -I"$ROCKETSIM_DIR/src" -I"$ROCKETSIM_DIR/libsrc/bullet3-3.24" -I"$SCRIPT_DIR" \
  -c "$SCRIPT_DIR/bridge.cpp" -o "$BUILD_DIR/bridge.o"

em++ -O3 -std=c++20 \
  $(find "$BUILD_DIR" -name "*.o" | sort) \
  -s WASM=1 \
  -s SINGLE_FILE=1 \
  -s MODULARIZE=1 \
  -s EXPORT_ES6=1 \
  -s EXPORT_NAME=createRocketSim \
  -s ENVIRONMENT=web,worker,node \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=33554432 \
  -s STACK_SIZE=1048576 \
  -s FILESYSTEM=0 \
  -s NO_EXIT_RUNTIME=1 \
  -s ASSERTIONS=0 \
  -s EXPORTED_FUNCTIONS='["_malloc","_free","_rsim_init","_rsim_get_col_tri_count","_rsim_get_col_vert_count","_rsim_verify_mesh","_rsim_get_mesh_verts_ptr","_rsim_get_mesh_vert_count","_rsim_get_mesh_indices_ptr","_rsim_get_mesh_index_count","_rsim_get_preset_info","_rsim_create_arena","_rsim_destroy_arena","_rsim_set_infinite_boost","_rsim_set_unlimited_flips","_rsim_add_car","_rsim_remove_car","_rsim_clear_cars","_rsim_set_car_deadzone","_rsim_set_controls","_rsim_reset_kickoff","_rsim_reset_pads","_rsim_set_ball_state","_rsim_set_car_pose","_rsim_set_car_state_full","_rsim_step","_rsim_get_events_ptr","_rsim_get_event_count","_rsim_write_snapshot","_rsim_raycast_world"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPF32","HEAP32","HEAPU8"]' \
  -o "$OUT_FILE"

echo "Built $OUT_FILE ($(du -h "$OUT_FILE" | cut -f1))"
