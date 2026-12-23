/**
 * @file connector-shapes - Small modeling kit for the connector view: turned parts, plates, pins, threads
 * @description Lengths are centimeters. A connector's own axis is z: +z points out of the mating face.
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Finish } from './connector-materials';

export type Point2 = readonly [number, number];
/** A share from 0 to 1, for the whole piece or by place */
export type Amount = number | ((at: THREE.Vector3) => number);

const CREASE = 0.36;

/** Cut every sharp corner of an outline, so that edges catch the light */
function eased(line: readonly Point2[], cut: number): Point2[] {
  const out: Point2[] = [line[0]];
  for (let i = 1; i < line.length - 1; i++) {
    const [a, b, c] = [line[i - 1], line[i], line[i + 1]];
    const [ab, bc] = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1])];
    const straight = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (ab * bc);
    if (straight > 0.9 || cut === 0) {
      out.push(b);
      continue;
    }
    const [p, q] = [Math.min(cut, ab * 0.4) / ab, Math.min(cut, bc * 0.4) / bc];
    const from: Point2 = [b[0] + (a[0] - b[0]) * p, b[1] + (a[1] - b[1]) * p];
    const to: Point2 = [b[0] + (c[0] - b[0]) * q, b[1] + (c[1] - b[1]) * q];
    out.push(from, [(from[0] + to[0] + 2 * b[0]) / 4, (from[1] + to[1] + 2 * b[1]) / 4], to);
  }
  out.push(line[line.length - 1]);

  return out;
}

/** A turned part from [radius, z] points, traced with the material on the left; `rough` moves the radius by angle and z */
export function turned(
  line: readonly Point2[],
  opts: { cut?: number; around?: number; step?: number; rough?: (angle: number, z: number, r: number) => number } = {}
): THREE.BufferGeometry {
  const { cut = 0.03, around = 72, step, rough } = opts;
  let points = eased(line, cut);
  if (step) {
    points = points.flatMap((p, i) => {
      const next = points[i + 1];
      if (!next) {
        return [p];
      }
      const n = Math.max(1, Math.ceil(Math.abs(next[1] - p[1]) / step));

      return Array.from({ length: n }, (_, k): Point2 => [p[0] + ((next[0] - p[0]) * k) / n, p[1] + ((next[1] - p[1]) * k) / n]);
    });
  }
  const g = new THREE.LatheGeometry(
    points.map(([r, z]) => new THREE.Vector2(Math.max(r, 0), z)),
    around
  );
  g.rotateX(Math.PI / 2);
  if (rough) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const r = Math.hypot(x, y);
      const k = r > 1e-6 ? (r + rough(Math.atan2(y, x), z, r)) / r : 1;
      p.setXY(i, x * k, y * k);
    }
  }

  return g;
}

/** Thread for `rough`: height along a helix */
export const thread =
  (from: number, to: number, pitch: number, depth: number) =>
  (angle: number, z: number): number =>
    z > from && z < to ? -depth * Math.abs(((((z / pitch + angle / (2 * Math.PI)) % 1) + 1.5) % 1) - 0.5) * 2 : 0;

export function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const [x, y] = [w / 2, h / 2];
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, 1.5 * Math.PI, false);

  return s;
}

export function polygon(points: readonly Point2[]): THREE.Shape {
  return new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
}

export function disc(r: number, x = 0, y = 0): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(x, y, r, 0, 2 * Math.PI, false);

  return s;
}

/** A flat part with holes, its front at z = `front` */
export function plate(shape: THREE.Shape, holes: readonly THREE.Path[], front: number, depth: number, edge = 0.03): THREE.BufferGeometry {
  shape.holes.push(...holes);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * edge,
    bevelEnabled: edge > 0,
    bevelSize: edge,
    bevelOffset: -edge,
    bevelThickness: edge,
    bevelSegments: 2,
    curveSegments: 40,
  });
  g.translate(0, 0, front - depth + edge);

  return g;
}

export const block = (w: number, h: number, d: number, r: number, x = 0, y = 0, z = 0): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 4, r).translate(x, y, z);

/** Bend a part over at its foot, by `degrees` toward `angle` */
export function leaned(g: THREE.BufferGeometry, foot: THREE.Vector3, degrees: number, angle: number): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const axis = new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).sub(foot);
    if (v.z > 0) {
      v.applyAxisAngle(axis, THREE.MathUtils.degToRad(degrees) * Math.min(1, 0.35 + v.z * 5));
    }
    v.add(foot);
    p.setXYZ(i, v.x, v.y, v.z);
  }

  return g;
}

interface Piece {
  geometry: THREE.BufferGeometry;
  finish: Finish;
}

/** Collects the pieces of one body; `group` joins them into a mesh for each finish */
export class Kit {
  private readonly pieces_: Piece[] = [];

  add(source: THREE.BufferGeometry, finish: Finish, prone: Amount = 0, damp: Amount = 0): this {
    const g = toCreasedNormals(source.index ? source.toNonIndexed() : source, CREASE);
    const p = g.getAttribute('position');
    const at = new THREE.Vector3();
    const fill = (amount: Amount): THREE.BufferAttribute => {
      const a = new Float32Array(p.count);
      for (let i = 0; i < p.count; i++) {
        a[i] = typeof amount === 'number' ? amount : amount(at.fromBufferAttribute(p, i));
      }

      return new THREE.BufferAttribute(a, 1);
    };
    const kept = new THREE.BufferGeometry();
    kept.setAttribute('position', p);
    kept.setAttribute('normal', g.getAttribute('normal'));
    kept.setAttribute('prone', fill(prone));
    kept.setAttribute('damp', fill(damp));
    this.pieces_.push({ geometry: kept, finish });

    return this;
  }

  /** Everything as one surface, for placing water and crust on it */
  surface(): THREE.BufferGeometry {
    return mergeGeometries(this.pieces_.map((p) => p.geometry));
  }

  group(materials: Record<Finish, THREE.Material>): THREE.Group {
    const group = new THREE.Group();
    for (const finish of new Set(this.pieces_.map((p) => p.finish))) {
      const mesh = new THREE.Mesh(mergeGeometries(this.pieces_.filter((p) => p.finish === finish).map((p) => p.geometry)), materials[finish]);
      mesh.name = finish;
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }

    return group;
  }
}
