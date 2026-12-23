/**
 * @file hanging-plugs - A plug that is out leaves its socket and hangs or lies beside it on the end of its own cable
 * @description In the site models a plug is a few pieces of a larger mesh, and its cable is a tube with a ring of points at every
 * step. For a plug that is out, those pieces and the last rings are left out of the mesh and drawn again where the plug came to
 * rest. The resting places in hanging.json were worked out by scripts/site3d-hanging.mts. Nothing here runs per frame.
 */

import type { Vec3 } from '@app/site3d/interaction/projection';
import * as THREE from 'three';
import { CONNECTIONS, piecesOf, type Triangle, trianglesOf } from './connectors';
import { type Shape, SOCKETS, TIPS } from './hanging-shapes';

/** How one plug hangs, world meters */
export interface Hang {
  /** Model with the cable */
  cable: string;
  /** Model with the pieces of the plug, when that is another one */
  plug?: string;
  /** Middle of each piece of the plug while it is in */
  pieces: number[][];
  /** How far the front of the plug is inside the face of the socket, when it is not level with it */
  tip?: number;
  /** Where the cable meets the plug while it is in */
  end: number[];
  /** Middle of the socket's face, the way out of it, and the way an angled cord leaves */
  face: number[];
  out: number[];
  side: number[];
  /** Rings of the cable that move with the plug */
  rings: number;
  /** The cable from the last ring that stays to the plug */
  path: number[][];
  /** Turn of the plug against how it sits in the socket (quaternion) */
  turn: number[];
}

type Item = THREE.Object3D;
type Solid = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;

const v3 = (p: readonly number[]): THREE.Vector3 => new THREE.Vector3(p[0], p[1], p[2]);
const meshesOf = (item: Item | undefined): Solid[] => (item?.children ?? []).filter((c): c is Solid => c instanceof THREE.Mesh && !c.userData.hanging);
/** Sides of the drawn cable stay this long at most */
const STEP = 0.005;
/** How far around the plug the light of its surroundings is taken from */
const LIGHT_REACH = 0.3;
const LIGHTS = ['_light', '_dull'];

/** The last rings of the cable that ends at `end`: which triangles they are, and the points of every ring */
export function cableEnd(triangles: readonly Triangle[], end: THREE.Vector3, rings: number): { taken: Set<number>; rings: THREE.Vector3[][] } | null {
  const ids = new Map<string, number>();
  const points: THREE.Vector3[] = [];
  const next: Set<number>[] = [];
  const corners = triangles.map((t) => {
    const abc = t.map((p) => {
      const key = `${Math.round(p.x * 2e4)},${Math.round(p.y * 2e4)},${Math.round(p.z * 2e4)}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = points.push(p) - 1;
        ids.set(key, id);
        next.push(new Set());
      }

      return id;
    });
    for (const a of abc) for (const b of abc) if (a !== b) next[a].add(b);

    return abc;
  });
  const far = points.map((p) => p.distanceTo(end));
  const nearest = far.reduce((s, d) => Math.min(s, d), Number.POSITIVE_INFINITY);
  if (nearest > 0.02) {
    return null;
  }
  const layer = new Map<number, number>();
  let ring = far.flatMap((d, i) => (d < nearest + 3e-4 ? [i] : []));
  const found: THREE.Vector3[][] = [];
  for (let k = 0; k <= rings && ring.length > 0; k++) {
    for (const i of ring) layer.set(i, k);
    found.push(ring.map((i) => points[i]));
    ring = [...new Set(ring.flatMap((i) => [...next[i]]))].filter((i) => !layer.has(i));
  }
  const taken = new Set(corners.flatMap((abc, t) => (abc.every((i) => layer.has(i)) ? [t] : [])));

  return found.length > rings ? { taken, rings: found } : null;
}

const middleOf = (points: readonly THREE.Vector3[]): THREE.Vector3 => points.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(points.length);

/** A tube along `path` that starts as the ring `from` (its points in any order) */
export function tubeOf(from: readonly THREE.Vector3[], path: readonly number[][]): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path.map(v3), false, 'centripetal');
  const steps = Math.ceil(curve.getLength() / STEP);
  const middle = middleOf(from);
  let along = curve.getTangent(0);
  const x = from[0].clone().sub(middle).normalize();
  const y = along.clone().cross(x);
  const angle = (d: THREE.Vector3): number => Math.atan2(d.dot(y), d.dot(x));
  let ring = from.map((p) => p.clone().sub(middle)).sort((a, b) => angle(a) - angle(b));
  const [position, normal, index]: number[][] = [[], [], []];
  const n = ring.length;
  for (let i = 0; i <= steps; i++) {
    const [at, to] = [curve.getPointAt(i / steps), curve.getTangentAt(i / steps)];
    const turn = new THREE.Quaternion().setFromUnitVectors(along, to);
    along = to;
    ring = ring.map((d) => d.applyQuaternion(turn));
    for (const d of ring) {
      position.push(at.x + d.x, at.y + d.y, at.z + d.z);
      const m = d.clone().normalize();
      normal.push(m.x, m.y, m.z);
    }
    if (i > 0) {
      for (let k = 0; k < n; k++) {
        const [a, b, c, d] = [(i - 1) * n + k, (i - 1) * n + ((k + 1) % n), i * n + ((k + 1) % n), i * n + k];
        index.push(a, b, c, a, c, d);
      }
    }
  }

  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    .setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
    .setIndex(index);
}

/** The turn from the plug's own axes (see hanging-shapes) to the scene, while the plug is in */
export function socketFrame(hang: Pick<Hang, 'face' | 'out' | 'side'>): THREE.Matrix4 {
  const z = v3(hang.out).negate().normalize();
  const x = v3(hang.side);
  x.addScaledVector(z, -x.dot(z)).normalize();

  return new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(v3(hang.face));
}

/** From where the plug sits while it is in to where it hangs */
export function hangMatrix(hang: Pick<Hang, 'end' | 'path' | 'turn'>): THREE.Matrix4 {
  const [x, y, z, w] = hang.turn;

  return new THREE.Matrix4()
    .makeTranslation(v3(hang.path[hang.path.length - 1]))
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(x, y, z, w)))
    .multiply(new THREE.Matrix4().makeTranslation(v3(hang.end).negate()));
}

/** The triangles (by number) of the pieces whose middle is at one of `middles` */
export function piecesAt(triangles: readonly Triangle[], middles: readonly number[][]): number[][] {
  const wanted = middles.map(v3);
  const near = new THREE.Box3().setFromPoints(wanted).expandByScalar(0.12);
  const close = triangles.flatMap((t, i) => (near.containsPoint(t[0]) ? [i] : []));
  const number = new Map(close.map((i) => [triangles[i], i]));

  return piecesOf([...number.keys()])
    .filter((piece) => {
      const middle = new THREE.Box3().setFromPoints(piece.flat()).getCenter(new THREE.Vector3());

      return wanted.some((p) => p.distanceTo(middle) < 0.001);
    })
    .map((piece) => piece.map((t) => number.get(t) as number));
}

/** Some triangles of a mesh as a geometry of their own, with everything the shader reads */
function copyOf(g: THREE.BufferGeometry, numbers: readonly number[]): THREE.BufferGeometry {
  const corner = (i: number): number => (g.index ? g.index.getX(i) : i);
  const from = numbers.flatMap((t) => [corner(t * 3), corner(t * 3 + 1), corner(t * 3 + 2)]);
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const values = from.flatMap((i) => Array.from({ length: a.itemSize }, (_, k) => a.getComponent(i, k)));
    out.setAttribute(name, new THREE.Float32BufferAttribute(values, a.itemSize));
  }

  return out;
}

/** Leaves triangles out of a mesh and puts them back, in the same buffer */
class Gaps {
  private readonly full_ = new Map<THREE.BufferGeometry, ArrayLike<number>>();

  constructor(private readonly meshes_: () => Iterable<Solid>) {}

  /** `gone` has the numbers of the triangles to leave out; a mesh that is not in it is whole again */
  leaveOut(gone: ReadonlyMap<Solid, ReadonlySet<number>>): void {
    for (const mesh of this.meshes_()) {
      const g = mesh.geometry;
      const without = gone.get(mesh);
      const index = g.index;
      if (!index || (!without && !this.full_.has(g))) {
        continue;
      }
      const full = this.full_.get(g) ?? index.array.slice();
      this.full_.set(g, full);
      let to = 0;
      for (let t = 0; t < full.length / 3; t++) {
        if (without?.has(t)) continue;
        for (let k = 0; k < 3; k++) index.array[to++] = full[t * 3 + k];
      }
      g.setDrawRange(0, without ? to : Number.POSITIVE_INFINITY);
      index.needsUpdate = true;
      if (!without) this.full_.delete(g);
    }
  }
}

interface Sample {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  values: number[][];
}

interface Prepared {
  gone: Map<Solid, Set<number>>;
  meshes: { item: string; mesh: Solid }[];
}

export class HangingPlugs {
  private readonly made_ = new Map<string, Prepared>();
  private readonly gaps_: Gaps;
  private shown_: string[] = [];
  /** Plugs whose pieces are not in the models as expected */
  private readonly unknown_ = new Set<string>();

  constructor(
    private readonly items_: ReadonlyMap<string, Item>,
    private readonly hangs_: Readonly<Record<string, Hang>>
  ) {
    this.gaps_ = new Gaps(() => [...this.items_.values()].flatMap(meshesOf));
  }

  /** Show exactly these plugs out; returns the ones that changed */
  apply(out: readonly string[]): string[] {
    const wanted = out.filter((id) => this.prepare_(id));
    const changed = [...wanted.filter((id) => !this.shown_.includes(id)), ...this.shown_.filter((id) => !wanted.includes(id))];
    if (changed.length === 0) {
      return changed;
    }
    for (const id of this.shown_.filter((s) => !wanted.includes(s))) this.drop_(id);
    this.shown_ = wanted;
    const gone = new Map<Solid, Set<number>>();
    for (const id of wanted) {
      const made = this.made_.get(id) as Prepared;
      for (const [mesh, numbers] of made.gone) gone.set(mesh, new Set([...(gone.get(mesh) ?? []), ...numbers]));
      for (const { item, mesh } of made.meshes) this.items_.get(item)?.add(mesh);
    }
    this.gaps_.leaveOut(gone);

    return changed;
  }

  /** The corners of all triangles of the plug that hangs for a connection and the face of its socket (not the cable), by the model they belong to; null while it is in */
  pieces(id: string): Map<string, THREE.Vector3[]> | null {
    if (!this.shown_.includes(id)) {
      return null;
    }
    const found = new Map<string, THREE.Vector3[]>();
    const { meshes } = this.made_.get(id) as Prepared;
    for (const item of new Set(meshes.map((m) => m.item))) {
      const points = meshes.filter((m) => m.item === item && m.mesh.userData.hanging !== 'cable').flatMap((m) => trianglesOf(m.mesh.geometry).flat());
      if (points.length > 0) found.set(item, points);
    }

    return found;
  }

  /** The plug that hangs for a connection and the end of its cable, by the model they belong to; empty while it is in */
  lead(id: string): Map<string, Triangle[]> {
    const found = new Map<string, Triangle[]>();
    for (const { item, mesh } of this.shown_.includes(id) ? (this.made_.get(id) as Prepared).meshes : []) {
      if (mesh.userData.hanging !== 'socket') found.set(item, [...(found.get(item) ?? []), ...trianglesOf(mesh.geometry)]);
    }

    return found;
  }

  /** Where a spot on the plug is now */
  moved(id: string, at: Vec3): Vec3 {
    return this.shown_.includes(id) ? (v3(at).applyMatrix4(hangMatrix(this.hangs_[id])).toArray() as Vec3) : at;
  }

  dispose(): void {
    for (const id of [...this.made_.keys()]) this.drop_(id);
    this.shown_ = [];
  }

  private drop_(id: string): void {
    for (const { mesh } of this.made_.get(id)?.meshes ?? []) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.made_.delete(id);
  }

  private prepare_(id: string): boolean {
    const hang = this.hangs_[id];
    if (!hang || this.unknown_.has(id) || this.made_.has(id)) {
      return this.made_.has(id);
    }
    const gone = new Map<Solid, Set<number>>();
    const meshes: Prepared['meshes'] = [];
    const plugItem = hang.plug ?? hang.cable;
    // The buffer may have gaps of other plugs at the moment: count triangles in the whole mesh
    this.gaps_.leaveOut(new Map());
    const add = (item: string, geometry: THREE.BufferGeometry, like: Solid, kind: string): void => {
      const mesh = new THREE.Mesh(geometry, like.material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.hanging = kind;
      meshes.push({ item, mesh });
    };
    const move = hangMatrix(hang);
    let pieces = 0;
    for (const mesh of meshesOf(this.items_.get(plugItem))) {
      if (mesh.material.name === 'Cable') continue;
      const found = piecesAt(trianglesOf(mesh.geometry), hang.pieces);
      if (found.length === 0) continue;
      pieces += found.length;
      gone.set(mesh, new Set(found.flat()));
      add(plugItem, copyOf(mesh.geometry, found.flat()).applyMatrix4(move), mesh, 'plug');
    }
    const cord = meshesOf(this.items_.get(hang.cable)).find((m) => m.material.name === 'Cable');
    const last = cord && cableEnd(trianglesOf(cord.geometry), v3(hang.end), hang.rings);
    if (!cord || !last || pieces !== hang.pieces.length) {
      // Not the models these places were worked out for: leave the plug as it is
      for (const { mesh } of meshes) mesh.geometry.dispose();
      this.unknown_.add(id);
      this.again_();

      return false;
    }
    gone.set(cord, last.taken);
    add(hang.cable, tubeOf(last.rings[hang.rings], hang.path), cord, 'cable');
    const frame = socketFrame(hang);
    const shape = (item: string, { material, geometry }: Shape, to: THREE.Matrix4, kind: string): void => {
      const like = this.like_(material, item) ?? cord;
      add(item, geometry.applyMatrix4(to), like, kind);
    };
    const front = move
      .clone()
      .multiply(frame)
      .multiply(new THREE.Matrix4().makeTranslation(0, 0, hang.tip ?? 0));
    for (const s of TIPS[id]?.() ?? []) shape(plugItem, s, front, 'plug');
    for (const s of SOCKETS[id]?.() ?? []) shape(CONNECTIONS[id].device, s, frame, 'socket');
    this.light_(hang, meshes);
    this.made_.set(id, { gone, meshes });
    this.again_();

    return true;
  }

  /** Put the gaps back of what is shown now */
  private again_(): void {
    const gone = new Map<Solid, Set<number>>();
    for (const id of this.shown_) {
      for (const [mesh, numbers] of this.made_.get(id)?.gone ?? []) gone.set(mesh, new Set([...(gone.get(mesh) ?? []), ...numbers]));
    }
    this.gaps_.leaveOut(gone);
  }

  /** A mesh with this material that is lit the same way (inside the tent or outside) */
  private like_(material: string, item: string): Solid | undefined {
    const zone = this.items_.get(item)?.userData.within;
    const all = [...this.items_.values()].filter((o) => o.userData.within === zone).flatMap(meshesOf);

    return all.find((m) => m.material.name === material) ?? all.find((m) => m.material.name === 'Chrome');
  }

  /** The light in the models is worked out in advance per point: take it from nearby surfaces that face the same way */
  private light_(hang: Hang, meshes: Prepared['meshes']): void {
    const middle = v3(hang.path[hang.path.length - 1]);
    const samples: Sample[] = [];
    const [p, n] = [new THREE.Vector3(), new THREE.Vector3()];
    for (const item of this.items_.values()) {
      if (item.userData.within !== this.items_.get(hang.cable)?.userData.within) continue;
      for (const { geometry: g } of meshesOf(item)) {
        const lights = LIGHTS.map((name) => g.getAttribute(name));
        if (lights.some((a) => !a) || !g.getAttribute('position')) continue;
        if (!g.boundingBox) g.computeBoundingBox();
        if ((g.boundingBox as THREE.Box3).distanceToPoint(middle) > LIGHT_REACH) continue;
        for (let i = 0; i < g.getAttribute('position').count; i += 3) {
          p.fromBufferAttribute(g.getAttribute('position'), i);
          if (p.distanceTo(middle) > LIGHT_REACH) continue;
          n.fromBufferAttribute(g.getAttribute('normal'), i);
          samples.push({ at: p.clone(), normal: n.clone(), values: lights.map((a) => [a.getX(i), a.getY(i), a.getZ(i)]) });
        }
      }
    }
    const every = Math.max(1, Math.floor(samples.length / 1500));
    const some = samples.filter((_, i) => i % every === 0);
    for (const { mesh } of meshes) {
      const g = mesh.geometry;
      const at = g.getAttribute('position');
      const facing = g.getAttribute('normal');
      const light = LIGHTS.map(() => new Float32Array(at.count * 4).fill(1));
      for (let i = 0; i < at.count; i++) {
        p.fromBufferAttribute(at, i);
        n.fromBufferAttribute(facing, i);
        const sum = LIGHTS.map(() => [0, 0, 0]);
        let total = 1e-9;
        for (const s of some) {
          const same = n.dot(s.normal);
          if (same <= 0.2) continue;
          const weight = same ** 3 * Math.exp(-s.at.distanceToSquared(p) / 0.006);
          total += weight;
          s.values.forEach((rgb, k) => {
            for (let c = 0; c < 3; c++) sum[k][c] += rgb[c] * weight;
          });
        }
        sum.forEach((rgb, k) => {
          for (let c = 0; c < 3; c++) light[k][i * 4 + c] = rgb[c] / total;
        });
      }
      LIGHTS.forEach((name, k) => {
        g.setAttribute(name, new THREE.BufferAttribute(light[k], 4));
      });
      if (!g.hasAttribute('color')) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(at.count * 4).fill(1), 4));
    }
  }
}
