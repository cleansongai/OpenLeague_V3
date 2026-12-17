export interface RocketSimWasmModule {
  HEAPF32: Float32Array;
  HEAP32: Int32Array;
  HEAPU8: Uint8Array;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  _rsim_init(): number;
  _rsim_get_col_tri_count(): number;
  _rsim_get_col_vert_count(): number;
  _rsim_verify_mesh(outDiagPtr: number): number;
  _rsim_get_mesh_verts_ptr(part: number): number;
  _rsim_get_mesh_vert_count(part: number): number;
  _rsim_get_mesh_indices_ptr(part: number): number;
  _rsim_get_mesh_index_count(part: number): number;
  _rsim_get_preset_info(presetIdx: number, out16Ptr: number): void;
  _rsim_create_arena(tickRate: number): number;
  _rsim_destroy_arena(h: number): void;
  _rsim_set_infinite_boost(h: number, enabled: number): void;
  _rsim_set_unlimited_flips(h: number, enabled: number): void;
  _rsim_add_car(h: number, team: number, presetIdx: number, dodgeDeadzone: number): number;
  _rsim_remove_car(h: number, carId: number): void;
  _rsim_clear_cars(h: number): void;
  _rsim_set_car_deadzone(h: number, carId: number, dodgeDeadzone: number): void;
  _rsim_set_controls(
    h: number,
    carId: number,
    throttle: number,
    steer: number,
    pitch: number,
    yaw: number,
    roll: number,
    jump: number,
    boost: number,
    handbrake: number,
  ): void;
  _rsim_reset_kickoff(h: number, seed: number): void;
  _rsim_reset_pads(h: number): void;
  _rsim_set_ball_state(
    h: number,
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    ax: number, ay: number, az: number,
  ): void;
  _rsim_set_car_pose(
    h: number,
    carId: number,
    px: number, py: number, pz: number,
    yaw: number, pitch: number, roll: number,
    vx: number, vy: number, vz: number,
    boost: number,
    isOnGround: number,
  ): void;
  _rsim_set_car_state_full(h: number, carId: number, ptr24: number): void;
  _rsim_step(h: number, ticks: number): void;
  _rsim_get_events_ptr(h: number): number;
  _rsim_get_event_count(h: number): number;
  _rsim_write_snapshot(h: number, outPtr: number): number;
  _rsim_raycast_world(
    h: number,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    maxDist: number,
    out7Ptr: number,
  ): number;
}

declare function createRocketSim(opts?: Record<string, unknown>): Promise<RocketSimWasmModule>;
export default createRocketSim;
