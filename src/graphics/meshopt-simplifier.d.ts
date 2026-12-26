/** three.js ships this file, but its types do not know it */
declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    ready: Promise<void>;
    /** Returns the new index and the error */
    simplifyWithAttributes(
      index: Uint32Array,
      points: Float32Array,
      stride: number,
      attributes: Float32Array,
      attributeStride: number,
      weights: number[],
      locked: Uint8Array | null,
      indexCount: number,
      error: number,
      flags?: ('ErrorAbsolute' | 'Prune')[]
    ): [Uint32Array, number];
    simplify(index: Uint32Array, points: Float32Array, stride: number, indexCount: number, error: number, flags?: 'ErrorAbsolute'[]): [Uint32Array, number];
  };
}
