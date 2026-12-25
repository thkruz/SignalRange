/**
 * @file blocker - Is something in front of a cable
 * @description Three looks at every triangle of a mesh that a ray passes near. Here each geometry gets, once, a box
 * around every run of its triangles, so that only the runs the ray goes through are looked at.
 */
import { BackSide, Box3, type BufferGeometry, DoubleSide, type Material, Matrix3, Matrix4, Mesh, type Object3D, Ray, type Raycaster, Vector3 } from 'three';

/** Triangles that share a box. Triangles that follow each other in a model lie near each other. */
const RUN = 32;

const boxes = new WeakMap<BufferGeometry, Box3[]>();

const vertex = (g: BufferGeometry, corner: number, out: Vector3): Vector3 => out.fromBufferAttribute(g.getAttribute('position'), g.index ? g.index.getX(corner) : corner);
const corners = (g: BufferGeometry): number => g.index?.count ?? g.getAttribute('position').count;

function boxesOf(g: BufferGeometry): Box3[] {
  let made = boxes.get(g);
  if (made) {
    return made;
  }
  made = [];
  const at = new Vector3();
  for (let start = 0; start < corners(g); start += RUN * 3) {
    const box = new Box3();
    for (let i = start; i < Math.min(start + RUN * 3, corners(g)); i++) {
      box.expandByPoint(vertex(g, i, at));
    }
    // A flat run has no thickness; the ray must not slip past it by rounding
    made.push(box.expandByScalar(1e-5));
  }
  boxes.set(g, made);

  return made;
}

const local = new Ray();
const back = new Matrix4();
const end = new Vector3();
const turn = new Matrix3();
const hit = new Vector3();
const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];

/** Makes the boxes now, while the room is loading, and not when the player first points at the mesh */
export const boxUp = (g: BufferGeometry): void => void boxesOf(g);

/** Three has to look itself: instances, bones, morphs and several materials */
const isForThree = (mesh: Mesh): boolean => Object.getPrototypeOf(mesh) !== Mesh.prototype || Array.isArray(mesh.material) || !!mesh.geometry.morphAttributes.position;

/** Tells the distance of each triangle that the ray meets before its `far`. Stops when `met` says so. */
function meet(ray: Raycaster, mesh: Mesh, met: (distance: number) => boolean): void {
  const { side } = mesh.material as Material;
  const g = mesh.geometry;
  back.copy(mesh.matrixWorld).invert();
  local.copy(ray.ray).applyMatrix4(back);
  if (!g.boundingSphere) {
    g.computeBoundingSphere();
  }
  if (!local.intersectsSphere(g.boundingSphere as NonNullable<typeof g.boundingSphere>)) {
    return;
  }
  // Distances are those of the room, which the mesh may stand in larger or smaller
  const scale = 1 / end.copy(ray.ray.direction).applyMatrix3(turn.setFromMatrix4(back)).length();
  let far = ray.far / scale;
  for (const [run, box] of boxesOf(g).entries()) {
    if (!local.intersectsBox(box) || box.distanceToPoint(local.origin) > far) {
      continue;
    }
    for (let i = run * RUN * 3; i < Math.min((run + 1) * RUN * 3, corners(g)); i += 3) {
      vertex(g, i, a);
      vertex(g, i + 1, b);
      vertex(g, i + 2, c);
      const [p, q] = side === BackSide ? [c, a] : [a, c];
      const distance = local.intersectTriangle(p, b, q, side !== DoubleSide, hit) ? local.origin.distanceTo(hit) : Number.POSITIVE_INFINITY;
      if (distance > far || !Number.isFinite(distance)) {
        continue;
      }
      if (met(distance * scale)) {
        return;
      }
      far = distance;
    }
  }
}

/** True if the ray meets the mesh before its `far`. The same answer as `ray.intersectObject(mesh, false)` gives. */
export function isMet(ray: Raycaster, mesh: Mesh): boolean {
  if (isForThree(mesh)) {
    return ray.intersectObject(mesh, false).length > 0;
  }
  let is = false;
  meet(ray, mesh, () => {
    is = true;

    return true;
  });

  return is;
}

/** How far the ray gets until it meets something. The same answer as the first of `ray.intersectObject(object, true)` gives. */
export function firstMet(ray: Raycaster, object: Object3D): number | undefined {
  const { far } = ray;
  let first: number | undefined;
  object.traverse((o) => {
    if (!o.layers.test(ray.layers)) {
      return;
    }
    if (!(o instanceof Mesh) || isForThree(o)) {
      first = ray.intersectObject(o, false)[0]?.distance ?? first;
    } else {
      meet(ray, o, (distance) => {
        first = distance;

        return false;
      });
    }
    ray.far = first ?? far;
  });
  ray.far = far;

  return first;
}
