// TypeScript bindings for emscripten-generated code.  Automatically generated at compile time.
declare var RuntimeExports: {
    /** @type {!Float32Array} */
    HEAPF32: Float32Array;
};
interface WasmModule {
}

export interface ClassHandle {
  isAliasOf(other: ClassHandle): boolean;
  delete(): void;
  deleteLater(): this;
  isDeleted(): boolean;
  // @ts-ignore - If targeting lower than ESNext, this symbol might not exist.
  [Symbol.dispose](): void;
  clone(): this;
}
export interface PhysicsWorld extends ClassHandle {
  resetBoostPads(): void;
  resetBall(): void;
  setInfiniteBoost(_0: boolean): void;
  setBoostPadsSuspended(_0: boolean): void;
  setBallEnabled(_0: boolean): void;
  isBallEnabled(): boolean;
  setBallImpactCapture(_0: boolean): void;
  setCarSurfaceImpactCapture(_0: boolean): void;
  setTriangleMeshInternalEdges(_0: boolean): void;
  spawnCarOctane(): number;
  removeCar(_0: number): boolean;
  getCarSlotCount(): number;
  getActiveCarCount(): number;
  getBoostPadCount(): number;
  isBoostPadActive(_0: number): boolean;
  step(_0: number): void;
  getTelemetryFloatsPerCar(): number;
  getBallTelemetryFloatCount(): number;
  getBallImpactCount(): number;
  getBallImpactStride(): number;
  getBallImpactDropped(): number;
  getCarSurfaceImpactCount(): number;
  getCarSurfaceImpactStride(): number;
  getCarSurfaceImpactDropped(): number;
  ensureScratchFloats(_0: number): void;
  addShapeConvexHull(_0: number): number;
  addCompoundShape(_0: number): number;
  getBoostPadActiveMask(_0: number): number;
  getTelemetryPtr(): number;
  getBallTelemetryPtr(): number;
  getBallImpactPtr(): number;
  getCarSurfaceImpactPtr(): number;
  getScratchPtr(): number;
  setCarState(_0: number, _1: number, _2: number, _3: number, _4: number, _5: number, _6: number, _7: number, _8: number, _9: number, _10: number, _11: number, _12: number, _13: number, _14: number, _15: number, _16: number, _17: number, _18: number, _19: number): void;
  setCarControls(_0: number, _1: number, _2: number, _3: number, _4: number, _5: number, _6: boolean, _7: boolean, _8: boolean): void;
  setCarDodgeDeadzone(_0: number, _1: number): void;
  addBoostPad(_0: number, _1: number, _2: number, _3: boolean): number;
  getBoostPadCooldown(_0: number): number;
  setBallState(_0: number, _1: number, _2: number, _3: number, _4: number, _5: number, _6: number, _7: number, _8: number, _9: number, _10: number, _11: number, _12: number, _13: number, _14: number, _15: number, _16: number, _17: number): void;
  getBallRadius(): number;
  addShapeBox(_0: number, _1: number, _2: number): number;
  addShapeTriangleMesh(_0: number, _1: number, _2: number, _3: number, _4: number, _5: number, _6: number, _7: number, _8: number, _9: number, _10: number, _11: number, _12: number, _13: number): number;
  addStaticBody(_0: number, _1: number, _2: number, _3: number, _4: number, _5: number, _6: number, _7: number, _8: number, _9: number, _10: number, _11: number, _12: number, _13: number, _14: number): number;
  addKinematicBody(_0: number, _1: number, _2: number, _3: number, _4: number, _5: number, _6: number, _7: number, _8: number, _9: number, _10: number, _11: number, _12: number, _13: number, _14: number): number;
  setKinematicTransform(_0: number, _1: number, _2: number, _3: number, _4: number, _5: number, _6: number, _7: number, _8: number, _9: number, _10: number, _11: number, _12: number): void;
}

interface EmbindModule {
  PhysicsWorld: {
    new(_0: number): PhysicsWorld;
    new(_0: number, _1: boolean, _2: number, _3: number, _4: number, _5: number, _6: number, _7: number, _8: boolean, _9: number, _10: number): PhysicsWorld;
  };
}

export type MainModule = WasmModule & typeof RuntimeExports & EmbindModule;
export default function MainModuleFactory (options?: unknown): Promise<MainModule>;
