/** A thing as triangles, and how deep one is in another. Meters in, millimeters out. */
import type { Matrix4 } from 'three';

export type Point = readonly [number, number, number];
export interface Hit {
  /** Millimeters that one has to move to be clear of the other, at the worst place; along an axis or a face, so at most a little too large */
  readonly depth: number;
  readonly at: Point;
  /** The way out for the first of the two */
  readonly out: Point;
}
export type Role = 'shell' | 'rack' | 'unit' | 'mounted' | 'free';

const LEAF = 6;
/** Largest distance between the places on a surface that are tested, meters */
const STEP = 0.012;
/** Corners closer than this count as one, meters */
const GRAIN = 0.003;
const AXES = [0, 1, 2] as const;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Point): Point => {
  const long = Math.hypot(...a) || 1;

  return [a[0] / long, a[1] / long, a[2] / long];
};
type Three = readonly [Point, Point, Point];

export class Body {
  readonly low: [number, number, number] = [Infinity, Infinity, Infinity];
  readonly high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  readonly count: number;
  private readonly t_: Float64Array;
  /** Boxes of a tree over the triangles, six numbers each: node n has the children 2n + 1 and 2n + 2 */
  private readonly boxes_: Float64Array;
  private readonly order_: Uint32Array;
  private readonly depth_: number;

  constructor(
    readonly name: string,
    readonly role: Role,
    triangles: Float32Array,
    place?: Matrix4
  ) {
    this.count = triangles.length / 9;
    this.t_ = new Float64Array(triangles.length);
    const e = place?.elements;
    const isFlipped = (place?.determinant() ?? 1) < 0;
    for (let i = 0; i < triangles.length; i += 3) {
      const corner = (i / 3) % 3;
      const to = isFlipped && corner ? i + (corner === 1 ? 3 : -3) : i;
      const [x, y, z] = [triangles[i], triangles[i + 1], triangles[i + 2]];
      for (const k of AXES) {
        const v = e ? e[k] * x + e[k + 4] * y + e[k + 8] * z + e[k + 12] : [x, y, z][k];
        this.t_[to + k] = v;
        this.low[k] = Math.min(this.low[k], v);
        this.high[k] = Math.max(this.high[k], v);
      }
    }
    this.order_ = Uint32Array.from({ length: this.count }, (_, i) => i);
    this.depth_ = Math.max(0, Math.ceil(Math.log2(Math.max(1, this.count / LEAF))));
    this.boxes_ = new Float64Array((2 ** (this.depth_ + 1) - 1) * 6);
    this.build_(0, 0, this.count, 0);
  }

  private build_(node: number, from: number, to: number, level: number): void {
    const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = from; i < to; i++) {
      for (let c = 0; c < 9; c++) {
        const v = this.t_[this.order_[i] * 9 + c];
        low[c % 3] = Math.min(low[c % 3], v);
        high[c % 3] = Math.max(high[c % 3], v);
      }
    }
    this.boxes_.set([...low, ...high], node * 6);
    if (level === this.depth_) return;
    const k = AXES.reduce<number>((best, a) => (high[a] - low[a] > high[best] - low[best] ? a : best), 0);
    const middle = (t: number): number => this.t_[t * 9 + k] + this.t_[t * 9 + 3 + k] + this.t_[t * 9 + 6 + k];
    this.order_.subarray(from, to).sort((a, b) => middle(a) - middle(b));
    const half = (from + to) >> 1;
    this.build_(node * 2 + 1, from, half, level + 1);
    this.build_(node * 2 + 2, half, to, level + 1);
  }

  corners(t: number): Three {
    const v = this.t_;
    const i = t * 9;

    return [
      [v[i], v[i + 1], v[i + 2]],
      [v[i + 3], v[i + 4], v[i + 5]],
      [v[i + 6], v[i + 7], v[i + 8]],
    ];
  }

  private meets_(i: number, low: Point, high: Point): boolean {
    const v = this.t_;
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [v[i + k], v[i + 3 + k], v[i + 6 + k]];
      if ((a > high[k] && b > high[k] && c > high[k]) || (a < low[k] && b < low[k] && c < low[k])) return false;
    }

    return true;
  }

  /** The triangles whose boxes meet this box */
  within(low: Point, high: Point): number[] {
    const found: number[] = [];
    const visit = (node: number, from: number, to: number, level: number): void => {
      const b = this.boxes_;
      const n = node * 6;
      if (from === to || b[n] > high[0] || b[n + 1] > high[1] || b[n + 2] > high[2] || b[n + 3] < low[0] || b[n + 4] < low[1] || b[n + 5] < low[2]) return;
      if (level < this.depth_) {
        const half = (from + to) >> 1;
        visit(node * 2 + 1, from, half, level + 1);
        visit(node * 2 + 2, half, to, level + 1);

        return;
      }
      for (let i = from; i < to; i++) {
        const t = this.order_[i];
if (this.meets_(t * 9, low, high)) found.push(t);
      }
    };
    visit(0, 0, this.count, 0);

    return found;
  }

  /** Where a line along an axis from `p` goes through the surface: distance, and 1 where it leaves the body, -1 where it enters */
  along(p: Point, k: 0 | 1 | 2, way: 1 | -1, far = Infinity): { t: number; way: number }[] {
    const [low, high] = [[...p], [...p]] as [number, number, number][];
    if (way > 0) high[k] = Math.min(p[k] + far, this.high[k]);
    else low[k] = Math.max(p[k] - far, this.low[k]);
    if (low[k] > high[k]) return [];
    const [u, v] = [(k + 1) % 3, (k + 2) % 3];
    const met: { t: number; way: number }[] = [];
    for (const n of this.within(low, high)) {
      const [a, b, c] = this.corners(n);
      const area = (b[u] - a[u]) * (c[v] - a[v]) - (b[v] - a[v]) * (c[u] - a[u]);
      if (Math.abs(area) < 1e-12) continue;
      const s = ((p[u] - a[u]) * (c[v] - a[v]) - (p[v] - a[v]) * (c[u] - a[u])) / area;
      const r = ((b[u] - a[u]) * (p[v] - a[v]) - (b[v] - a[v]) * (p[u] - a[u])) / area;
      if (s < 0 || r < 0 || s + r > 1) continue;
      const t = (a[k] + s * (b[k] - a[k]) + r * (c[k] - a[k]) - p[k]) * way;
      if (t >= 0 && t <= far) met.push({ t, way: Math.sign(area) * way });
    }

    return met.sort((x, y) => x.t - y.t);
  }

  /** How far `p` is inside, and the shortest way out along an axis; undefined outside and in things that are not closed */
  inside(p: Point): { depth: number; out: Point } | undefined {
    let best: { depth: number; out: Point } | undefined;
    // The shortest look first: it tells most often that the place is outside
    const looks = AXES.flatMap((k) => [{ k, way: 1 as const, far: this.high[k] - p[k] }, { k, way: -1 as const, far: p[k] - this.low[k] }]).sort((a, b) => a.far - b.far);
    if (looks[0].far < 0) return undefined;
    for (const { k, way } of looks) {
      const met = this.along(p, k, way);
      let layers = met.reduce((n, m) => n + m.way, 0);
      if (layers < 1) return undefined;
      const last = met.find((m) => {
        layers -= m.way;

        return layers <= 0;
      });
      if (last && (!best || last.t < best.depth)) best = { depth: last.t, out: AXES.map((a) => (a === k ? way : 0)) as unknown as Point };
    }

    return best;
  }

  /** Places on the surface inside a box: corners, and points between them where the triangles are large */
  *places(low: Point, high: Point): Generator<Point> {
    const seen = new Set<number>();
    const isIn = (p: Point): boolean => AXES.every((k) => p[k] >= low[k] && p[k] <= high[k]);
    for (const t of this.within(low, high)) {
      const three = this.corners(t);
      const long = Math.max(Math.hypot(...sub(three[0], three[1])), Math.hypot(...sub(three[1], three[2])), Math.hypot(...sub(three[2], three[0])));
      for (const p of three) {
        if (!isIn(p)) continue;
        const key = (Math.round(p[0] / GRAIN) * 73856093) ^ (Math.round(p[1] / GRAIN) * 19349663) ^ (Math.round(p[2] / GRAIN) * 83492791);
        if (seen.has(key)) continue;
        seen.add(key);
        yield p;
      }
      if (long > STEP) yield* between(three, low, high);
    }
  }
}

/** Points on a triangle in the grid of the box, along the axis it faces most: few, however large the triangle is */
function* between([a, b, c]: Three, low: Point, high: Point): Generator<Point> {
  const n = cross(sub(b, a), sub(c, a));
  const k = AXES.reduce<0 | 1 | 2>((best, i) => (Math.abs(n[i]) > Math.abs(n[best]) ? i : best), 0);
  if (Math.abs(n[k]) < 1e-12) return;
  const [u, v] = [(k + 1) % 3, (k + 2) % 3];
  const span = (i: number): [number, number] => [Math.max(low[i], Math.min(a[i], b[i], c[i])), Math.min(high[i], Math.max(a[i], b[i], c[i]))];
  const [[u0, u1], [v0, v1]] = [span(u), span(v)];
  const step = (d: number): number => Math.max(STEP, d / 60);
  for (let x = u0 + STEP / 3; x < u1; x += step(u1 - u0)) {
    for (let y = v0 + STEP / 3; y < v1; y += step(v1 - v0)) {
      const s = ((x - a[u]) * (c[v] - a[v]) - (y - a[v]) * (c[u] - a[u])) / n[k];
      const r = ((b[u] - a[u]) * (y - a[v]) - (b[v] - a[v]) * (x - a[u])) / n[k];
      if (s < 0 || r < 0 || s + r > 1) continue;
      const z = a[k] + s * (b[k] - a[k]) + r * (c[k] - a[k]);
      if (z >= low[k] && z <= high[k]) yield AXES.map((i) => (i === k ? z : i === u ? x : y)) as unknown as Point;
    }
  }
}

/** Whether a triangle is all on one side of a plane */
function isBeside([a, b, c]: Three, on: Point, n: Point): boolean {
  const d = dot(on, n);
  const [x, y, z] = [dot(a, n) - d, dot(b, n) - d, dot(c, n) - d];

  return (x > -1e-6 && y > -1e-6 && z > -1e-6) || (x < 1e-6 && y < 1e-6 && z < 1e-6);
}

/** Whether two triangles cross: no direction in which they are apart */
function doCross(s: Three, t: Three, ns: Point, nt: Point): boolean {
  if (isBeside(s, t[0], nt) || isBeside(t, s[0], ns)) return false;
  const [es, et] = [s, t].map((q) => [sub(q[1], q[0]), sub(q[2], q[1]), sub(q[0], q[2])]);
  for (const axis of [...es.flatMap((e) => et.map((f) => unit(cross(e, f))))]) {
    if (dot(axis, axis) < 0.5) continue;
    const [a, b] = [s.map((p) => dot(p, axis)), t.map((p) => dot(p, axis))];
    if (Math.max(...a) <= Math.min(...b) + 1e-6 || Math.max(...b) <= Math.min(...a) + 1e-6) return false;
  }

  return true;
}

/** How far a triangle is on both sides of the plane of another: the smaller of the two, and the way back */
function overshoot(t: Three, on: Point, n: Point): { depth: number; way: number } {
  const d = t.map((p) => dot(sub(p, on), n));
  const [up, down] = [Math.max(...d), -Math.min(...d)];

  return up < down ? { depth: up, way: -1 } : { depth: down, way: 1 };
}

/** How deep two things are in each other; undefined when they are clear by `free` meters of touch */
export function overlap(a: Body, b: Body, free = 0.0005): Hit | undefined {
  const low = AXES.map((k) => Math.max(a.low[k], b.low[k])) as unknown as Point;
  const high = AXES.map((k) => Math.min(a.high[k], b.high[k])) as unknown as Point;
  if (AXES.some((k) => high[k] - low[k] < free)) return undefined;
  let worst: Hit | undefined;
  const note = (depth: number, at: Point, out: Point): void => {
    if (depth > free && depth * 1000 > (worst?.depth ?? 0)) worst = { depth: depth * 1000, at, out };
  };
  const [few, many, way] = a.count < b.count ? [a, b, 1] : [b, a, -1];
  for (const i of few.within(low, high)) {
    const s = few.corners(i);
    const box = [Math.min, Math.max].map((f) => AXES.map((k) => f(s[0][k], s[1][k], s[2][k])) as unknown as Point);
    const near = many.within(box[0], box[1]);
    if (!near.length) continue;
    const ns = unit(cross(sub(s[1], s[0]), sub(s[2], s[0])));
    for (const j of near) {
      const t = many.corners(j);
      const nt = unit(cross(sub(t[1], t[0]), sub(t[2], t[0])));
      if (!doCross(s, t, ns, nt)) continue;
      const [x, y] = [overshoot(s, t[0], nt), overshoot(t, s[0], ns)];
      const small = [s, t].sort((p, q) => Math.hypot(...sub(p[0], p[1])) - Math.hypot(...sub(q[0], q[1])))[0];
      const at = AXES.map((k) => Math.min(high[k], Math.max(low[k], (small[0][k] + small[1][k] + small[2][k]) / 3))) as unknown as Point;
      const out = x.depth < y.depth ? nt.map((v) => v * x.way * way) : ns.map((v) => -v * y.way * way);
      note(Math.min(x.depth, y.depth), at, out as unknown as Point);
    }
  }
  for (const [p, q, side] of [
    [a, b, 1],
    [b, a, -1],
  ] as const) {
    for (const at of p.places(low, high)) {
      const deep = q.inside(at);
      if (deep) note(deep.depth, at, deep.out.map((v) => v * side) as unknown as Point);
    }
  }

  return worst;
}

/** Whether a straight piece goes through a triangle of the body, and where */
export function pierced(body: Body, from: Point, to: Point): Point | undefined {
  const low = AXES.map((k) => Math.min(from[k], to[k])) as unknown as Point;
  const high = AXES.map((k) => Math.max(from[k], to[k])) as unknown as Point;
  const d = sub(to, from);
  for (const t of body.within(low, high)) {
    const [a, b, c] = body.corners(t);
    const [e, f] = [sub(b, a), sub(c, a)];
    const h = cross(d, f);
    const area = dot(e, h);
    if (Math.abs(area) < 1e-15) continue;
    const s = sub(from, a);
    const u = dot(s, h) / area;
    const q = cross(s, e);
    const v = dot(d, q) / area;
    const w = dot(f, q) / area;
    if (u >= 0 && v >= 0 && u + v <= 1 && w >= 0 && w <= 1) return [from[0] + d[0] * w, from[1] + d[1] * w, from[2] + d[2] * w];
  }

  return undefined;
}
