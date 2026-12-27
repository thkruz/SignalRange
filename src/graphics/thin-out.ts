import { BufferAttribute, BufferGeometry, type InstancedMesh, type Vector3 } from 'three';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

/** Each level begins this many meters away */
const FROM = [0, 3, 9];
/** The share of the triangles at each level. A blade of the scanned grass has 20 triangles; 7 are enough up close and 2 across the yard. Solid things keep their outline up close. */
const SHARES = { plant: [0.35, 0.2, 0.1], solid: [1, 0.35, 0.15] };
/** Small shapes keep at least this many triangles */
const FEWEST = 100;

/**
 * The same shape with fewer triangles. It shares the points with the first one, so it costs only an index. With `mostMoved`,
 * in meters, it stops before a surface moves farther: thin things such as posts would vanish otherwise.
 */
export function thinned(shape: BufferGeometry, share: number, mostMoved?: number): BufferGeometry {
  const position = shape.getAttribute('position');
  const index = shape.getIndex();
  const count = Math.max(FEWEST, Math.round(((index ?? position).count / 3) * share)) * 3;
  if (!index || count >= index.count) return shape;
  const points = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) points.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
  const [less] = MeshoptSimplifier.simplify(Uint32Array.from(index.array), points, 3, count, mostMoved ?? 1, mostMoved ? ['ErrorAbsolute'] : []);
  const thin = new BufferGeometry();
  for (const [name, attribute] of Object.entries(shape.attributes)) thin.setAttribute(name, attribute);
  thin.setIndex(new BufferAttribute(position.count > 65535 ? less : Uint16Array.from(less), 1));

  return thin;
}

/**
 * Draws patches of plants and stones with fewer triangles the farther away they are. Wait for `ready` before `add`, and add
 * them when their shapes are final: a corner color added later would reach only the level in use, and the others would be black.
 */
export class ThinOut {
  static readonly ready: Promise<void> = MeshoptSimplifier.ready;
  private readonly shapes_ = new Map<BufferGeometry, BufferGeometry[]>();
  private readonly patches_: Array<{ mesh: InstancedMesh; shapes: BufferGeometry[] }> = [];
  /** Below 1, the light levels begin closer to the eye: for slow graphics */
  reach = 1;

  /** The copies in `mesh` have their places already */
  add(mesh: InstancedMesh, kind: keyof typeof SHARES): void {
    // From the whole shape, for what is out of view
    mesh.computeBoundingSphere();
    let shapes = this.shapes_.get(mesh.geometry);
    if (!shapes) {
      const whole = mesh.geometry;
      shapes = SHARES[kind].map((share) => (share < 1 ? thinned(whole, share) : whole));
      this.shapes_.set(whole, shapes);
    }
    this.patches_.push({ mesh, shapes });
    mesh.geometry = shapes[shapes.length - 1];
  }

  /** Call it before drawing from `eye` */
  look(eye: Vector3): void {
    for (const { mesh, shapes } of this.patches_) {
      const away = mesh.boundingSphere ? mesh.boundingSphere.distanceToPoint(eye) : 0;
      mesh.geometry = shapes[FROM.findLastIndex((from) => away >= from * this.reach)] ?? shapes[0];
    }
  }

  dispose(): void {
    for (const shape of [...this.shapes_.values()].flat()) shape.dispose();
  }
}
