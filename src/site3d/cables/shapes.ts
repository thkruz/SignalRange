import { BufferAttribute, BufferGeometry } from 'three';
import { along, cross, dist, dot, type P, sub, unit } from './path';

/** Collects the triangles of one cable for one material. Takes millimeters, gives meters. */
export class Shape {
  private readonly at_: number[] = [];
  private readonly normal_: number[] = [];
  private readonly uv_: number[] = [];
  private readonly index_: number[] = [];

  get isEmpty(): boolean {
    return this.index_.length === 0;
  }

  private point_(p: P, n: P, u: number, v: number): number {
    this.at_.push(p[0] / 1000, p[1] / 1000, p[2] / 1000);
    this.normal_.push(n[0], n[1], n[2]);
    // The textures of the shared materials repeat every 100 mm
    this.uv_.push(u / 100, v / 100);

    return this.at_.length / 3 - 1;
  }

  private quad_(a: number, b: number, c: number, d: number): void {
    this.index_.push(a, b, c, a, c, d);
  }

  tube(points: readonly P[], radius: number, sides = 8): void {
    let side = sideways(unit(sub(points[1], points[0])));
    let before: number[] = [];
    let far = 0;
    for (const [i, p] of points.entries()) {
      const d = unit(sub(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)]));
      side = unit(along(side, d, -dot(side, d)));
      const up = cross(d, side);
      if (i) {
        far += dist(p, points[i - 1]);
      }
      const ring: number[] = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const n = along([side[0] * Math.cos(a), side[1] * Math.cos(a), side[2] * Math.cos(a)], up, Math.sin(a));
        ring.push(this.point_(along(p, n, radius), n, a * radius, far));
      }
      for (let k = 0; k < sides && i; k++) {
        this.quad_(before[k], before[k + 1], ring[k + 1], ring[k]);
      }
      before = ring;
    }
  }

  /** A round piece along an axis, closed at both ends; six sides make a nut */
  round(f: Frame, r0: number, r1: number, z0: number, z1: number, sides = 14, x = 0, y = 0): void {
    const isNut = sides < 8;
    const rings: number[][] = [[], []];
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const n = f.way(Math.cos(a), Math.sin(a), 0);
      for (const [e, r, z] of [
        [0, r0, z0],
        [1, r1, z1],
      ] as const) {
        if (isNut && k > 0) {
          const m = ((k - 0.5) / sides) * Math.PI * 2;
          rings[e].push(this.point_(f.at(x + r * Math.cos(a), y + r * Math.sin(a), z), f.way(Math.cos(m), Math.sin(m), 0), a * r, z));
        }
        if (!isNut || k < sides) {
          const m = ((k + 0.5) / sides) * Math.PI * 2;
          rings[e].push(this.point_(f.at(x + r * Math.cos(a), y + r * Math.sin(a), z), isNut ? f.way(Math.cos(m), Math.sin(m), 0) : n, a * r, z));
        }
      }
    }
    for (let k = 0; k < sides; k++) {
      const [i, j] = isNut ? [k * 2, k * 2 + 1] : [k, k + 1];
      this.quad_(rings[0][i], rings[0][j], rings[1][j], rings[1][i]);
    }
    for (const [r, z, s] of [
      [r0, z0, -1],
      [r1, z1, 1],
    ]) {
      const n = f.way(0, 0, s);
      const middle = this.point_(f.at(x, y, z), n, 0, 0);
      const rim = Array.from({ length: sides }, (_, k) => {
        const a = (k / sides) * Math.PI * 2;

        return this.point_(f.at(x + r * Math.cos(a), y + r * Math.sin(a), z), n, r * Math.cos(a), r * Math.sin(a));
      });
      for (let k = 0; k < sides; k++) {
        const j = (k + 1) % sides;
        if (s > 0) {
          this.index_.push(middle, rim[k], rim[j]);
        } else {
          this.index_.push(middle, rim[j], rim[k]);
        }
      }
    }
  }

  /** A block, wide along the x and high along the y of the frame. `far` is its size at z1, for a hood that gets narrower. */
  block(f: Frame, wide: number, high: number, z0: number, z1: number, far: readonly [number, number] = [wide, high], x = 0, y = 0): void {
    const c = (sx: number, sy: number, z: 0 | 1): P => f.at(x + ((z ? far[0] : wide) / 2) * sx, y + ((z ? far[1] : high) / 2) * sy, z ? z1 : z0);
    const faces: readonly (readonly [P, P, P, P])[] = [
      [c(1, -1, 0), c(1, 1, 0), c(1, 1, 1), c(1, -1, 1)],
      [c(-1, 1, 0), c(-1, -1, 0), c(-1, -1, 1), c(-1, 1, 1)],
      [c(1, 1, 0), c(-1, 1, 0), c(-1, 1, 1), c(1, 1, 1)],
      [c(-1, -1, 0), c(1, -1, 0), c(1, -1, 1), c(-1, -1, 1)],
      [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)],
      [c(1, -1, 0), c(-1, -1, 0), c(-1, 1, 0), c(1, 1, 0)],
    ];
    for (const face of faces) {
      this.face(face);
    }
  }

  face([a, b, c, d]: readonly [P, P, P, P], uv?: readonly [number, number, number, number]): void {
    const n = unit(cross(sub(b, a), sub(d, a)));
    const [w, h] = [dist(a, b), dist(a, d)];
    const [u0, v0, u1, v1] = uv ? uv.map((k) => k * 100) : [0, 0, w, h];
    this.quad_(this.point_(a, n, u0, v0), this.point_(b, n, u1, v0), this.point_(c, n, u1, v1), this.point_(d, n, u0, v1));
  }

  /** A flat duct with sharp edges; `sides` is the direction of its wide side at every point */
  duct(points: readonly P[], sides: readonly P[], wide: number, narrow: number): void {
    const corner = (i: number, a: number, b: number): P => {
      const d = unit(sub(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)]));

      return along(along(points[i], sides[i], (a * wide) / 2), cross(d, sides[i]), (b * narrow) / 2);
    };
    for (let i = 1; i < points.length; i++) {
      const edges = [
        [1, -1, 1, 1],
        [1, 1, -1, 1],
        [-1, 1, -1, -1],
        [-1, -1, 1, -1],
      ];
      for (const [a, b, c, d] of edges) {
        this.face([corner(i - 1, a, b), corner(i - 1, c, d), corner(i, c, d), corner(i, a, b)]);
      }
    }
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.at_), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal_), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv_), 2));
    g.setIndex(new BufferAttribute(new Uint32Array(this.index_), 1));

    return g;
  }
}

/** Position and directions of a plug: z out of the port, x level, y up */
export interface Frame {
  at(x: number, y: number, z: number): P;
  way(x: number, y: number, z: number): P;
}

export function frame(origin: P, out: P, level: P = sideways(out)): Frame {
  const up = cross(out, level);
  const way = (x: number, y: number, z: number): P => [level[0] * x + up[0] * y + out[0] * z, level[1] * x + up[1] * y + out[1] * z, level[2] * x + up[2] * y + out[2] * z];

  return {
    way,
    at: (x, y, z) => {
      const w = way(x, y, z);

      return [origin[0] + w[0], origin[1] + w[1], origin[2] + w[2]];
    },
  };
}

/** Level and square to a direction; to the right when looking against it */
export const sideways = (d: P): P => (Math.abs(d[1]) > 0.9 ? [1, 0, 0] : unit(cross([0, 1, 0], d)));

/** A shape as plain numbers, which can be given to another thread without a copy */
export interface Buffers {
  readonly position: Float32Array<ArrayBuffer>;
  readonly normal: Float32Array<ArrayBuffer>;
  readonly uv: Float32Array<ArrayBuffer>;
  readonly index: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
}

export const buffersOf = (g: BufferGeometry): Buffers =>
  ({ position: g.getAttribute('position').array, normal: g.getAttribute('normal').array, uv: g.getAttribute('uv').array, index: g.getIndex()?.array }) as Buffers;

export function geometryOf({ position, normal, uv, index }: Buffers): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(new BufferAttribute(index, 1));

  return g;
}
