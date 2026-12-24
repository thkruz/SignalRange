/**
 * @file blocker - Is something in front of a cable
 * @description Three looks at every triangle of a mesh that a ray passes near. Here each geometry gets, once, a box
 * around every run of its triangles, so that only the runs the ray goes through are looked at.
 */
import { BackSide, Box3, type BufferGeometry, DoubleSide, type Material, Matrix4, Mesh, Ray, type Raycaster, Vector3 } from 'three';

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
const hit = new Vector3();
const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];

/** True if the ray meets the mesh before its `far`. The same answer as `ray.intersectObject(mesh, false)` gives. */
export function isMet(ray: Raycaster, mesh: Mesh): boolean {
  const material = mesh.material as Material | Material[];
  // Instances, bones, morphs and several materials are left to three
  if (Object.getPrototypeOf(mesh) !== Mesh.prototype || Array.isArray(material) || mesh.geometry.morphAttributes.position) {
    return ray.intersectObject(mesh, false).length > 0;
  }
  const g = mesh.geometry;
  back.copy(mesh.matrixWorld).invert();
  local.copy(ray.ray).applyMatrix4(back);
  if (!g.boundingSphere) {
    g.computeBoundingSphere();
  }
  if (!local.intersectsSphere(g.boundingSphere as NonNullable<typeof g.boundingSphere>)) {
    return false;
  }
  const far = Number.isFinite(ray.far) ? local.origin.distanceTo(end.copy(ray.ray.origin).addScaledVector(ray.ray.direction, ray.far).applyMatrix4(back)) : ray.far;

  return boxesOf(g).some((box, run) => {
    if (!local.intersectsBox(box) || box.distanceToPoint(local.origin) > far) {
      return false;
    }
    for (let i = run * RUN * 3; i < Math.min((run + 1) * RUN * 3, corners(g)); i += 3) {
      vertex(g, i, a);
      vertex(g, i + 1, b);
      vertex(g, i + 2, c);
      const [p, q] = material.side === BackSide ? [c, a] : [a, c];
      if (local.intersectTriangle(p, b, q, material.side !== DoubleSide, hit) && local.origin.distanceTo(hit) <= far) {
        return true;
      }
    }

    return false;
  });
}
