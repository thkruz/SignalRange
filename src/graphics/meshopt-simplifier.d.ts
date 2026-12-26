/** three.js ships this file, but its types do not know it */
declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    ready: Promise<void>;
    /** Returns the new index and the error */
    simplify(index: Uint32Array, points: Float32Array, stride: number, indexCount: number, error: number): [Uint32Array, number];
  };
}
