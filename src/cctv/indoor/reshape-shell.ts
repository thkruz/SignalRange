/**
 * @file reshape-shell - Bends the model of a room to the walls and openings of its layout
 * @description The model stays as it was made. Its walls stretch, and whatever hangs on them goes with them in one piece.
 */
import type { Bend } from '@app/site3d/layout/shell-bend';
import { type BufferGeometry, Matrix4, type Object3D, Vector3 } from 'three';
import { isMesh } from '../scene/load-model';

/** A piece of a model that is larger than this along an axis is stretched along it, meters */
const STRETCHES = 0.7;

/** Changes the meshes of `shell`, which must be its own copy; the geometry it shares with others is left as it is */
export function reshapeShell(shell: Object3D, bend: Bend): void {
  shell.updateMatrixWorld(true);
  const back = shell.matrixWorld.clone().invert();
  shell.traverse((o) => {
    if (!isMesh(o)) return;
    o.geometry = bent(o.geometry, new Matrix4().multiplyMatrices(back, o.matrixWorld), bend);
  });
}

function bent(source: BufferGeometry, toRoom: Matrix4, bend: Bend): BufferGeometry {
  const geometry = source.clone();
  const position = geometry.getAttribute('position');
  const toOwn = toRoom.clone().invert();
  const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(toRoom));
  for (const piece of piecesOf(geometry, points)) {
    const low = new Vector3(Infinity, Infinity, Infinity);
    const high = low.clone().negate();
    for (const i of piece) {
      low.min(points[i]);
      high.max(points[i]);
    }
    const half = high.clone().sub(low).multiplyScalar(0.5);
    const middle = low.clone().add(half);
    const isWhole = (['x', 'y', 'z'] as const).map((axis) => half[axis] * 2 < STRETCHES);
    for (const i of piece) {
      const p = points[i];
      const at = [isWhole[0] ? middle.x : p.x, isWhole[1] ? middle.y : p.y, isWhole[2] ? middle.z : p.z] as const;
      const by = bend(at, [isWhole[0] ? half.x : 0, isWhole[1] ? half.y : 0, isWhole[2] ? half.z : 0]);
      p.add(new Vector3(...by));
    }
  }
  const own = new Vector3();
  for (const [i, p] of points.entries()) {
    own.copy(p).applyMatrix4(toOwn);
    position.setXYZ(i, own.x, own.y, own.z);
  }
  position.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return geometry;
}

/** The connected pieces, as lists of points. Points at one place count as one: the packed models split them at edges. */
function piecesOf(geometry: BufferGeometry, points: readonly Vector3[]): number[][] {
  const up = points.map((_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (up[r] !== r) {
      up[r] = up[up[r]];
      r = up[r];
    }

    return r;
  };
  const seen = new Map<string, number>();
  for (const [i, p] of points.entries()) {
    const key = `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`;
    const other = seen.get(key);
    if (other === undefined) seen.set(key, i);
    else up[root(i)] = root(other);
  }
  const corner = (k: number): number => geometry.index?.getX(k) ?? k;
  const corners = geometry.index?.count ?? points.length;
  for (let k = 0; k + 2 < corners; k += 3) {
    up[root(corner(k))] = root(corner(k + 1));
    up[root(corner(k + 1))] = root(corner(k + 2));
  }
  const pieces = new Map<number, number[]>();
  for (const i of up.keys()) {
    const piece = pieces.get(root(i));
    if (piece) piece.push(i);
    else pieces.set(root(i), [i]);
  }

  return [...pieces.values()];
}
