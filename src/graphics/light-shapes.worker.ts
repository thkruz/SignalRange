/**
 * @file light-shapes.worker - Takes triangles out of shapes that `LightShapes` sends. It needs seconds for a furnished
 * room on a slow computer, so it is not done on the main thread.
 */
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import type { ShapeToThin, ThinIndex } from './light-shapes';

/** A normal turned right round counts like a surface moved this far. Without it, light smears across flat faces next to round edges. */
const NORMALS = 0.03;

/** The largest side of the box around the points. The simplifier takes the weights for a shape of size 1. */
function sizeOf(points: Float32Array): number {
  const [low, high] = [
    [Infinity, Infinity, Infinity],
    [-Infinity, -Infinity, -Infinity],
  ];
  for (let i = 0; i < points.length; i++) {
    low[i % 3] = Math.min(low[i % 3], points[i]);
    high[i % 3] = Math.max(high[i % 3], points[i]);
  }

  return Math.max(...high.map((v, i) => v - low[i]));
}

const scope = self as unknown as { onmessage: ((e: MessageEvent<ShapeToThin>) => void) | null; postMessage(answer: ThinIndex, transfer: Transferable[]): void };

scope.onmessage = async ({ data: { id, index, points, normals, error } }) => {
  await MeshoptSimplifier.ready;
  const weight = NORMALS / sizeOf(points);
  const [less] = MeshoptSimplifier.simplifyWithAttributes(index, points, 3, normals, 3, [weight, weight, weight], null, 0, error, ['ErrorAbsolute', 'Prune']);
  const thin = Uint32Array.from(less);
  scope.postMessage({ id, index: thin }, [thin.buffer]);
};
