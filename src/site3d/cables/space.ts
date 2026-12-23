import { gapSquared, type P } from './path';

/** A solid box in the room, mm */
export interface Body {
  readonly key: string;
  readonly low: P;
  readonly high: P;
}

export interface Tube {
  readonly id: string;
  readonly radius: number;
  readonly points: readonly P[];
  /** Places where it may touch others: connectors that two cables share */
  readonly shared: readonly P[];
}

const CELL = 80;
const SHARED = 75;
const key = (x: number, y: number, z: number): number => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;

/** Cables that are in place, found by where they are */
export class Space {
  private readonly cells_ = new Map<number, number[]>();
  private readonly from_: P[] = [];
  private readonly to_: P[] = [];
  private readonly tube_: Tube[] = [];
  /** Smallest box around each piece, radius included: six numbers each */
  private readonly box_: number[] = [];
  private readonly seen_: number[] = [];
  private readonly gone_ = new Set<Tube>();
  private stamp_ = 0;

  add(tube: Tube): void {
    for (let i = 1; i < tube.points.length; i++) {
      const n = this.from_.length;
      this.from_.push(tube.points[i - 1]);
      this.to_.push(tube.points[i]);
      this.tube_.push(tube);
      this.seen_.push(0);
      const [a, b, r] = [tube.points[i - 1], tube.points[i], tube.radius];
      for (const k of [0, 1, 2] as const) {
        this.box_.push(Math.min(a[k], b[k]) - r, Math.max(a[k], b[k]) + r);
      }
      cellsOf(tube.points[i - 1], tube.points[i], tube.radius, (k) => {
        const list = this.cells_.get(k);
        if (list) {
          list.push(n);
        } else {
          this.cells_.set(k, [n]);
        }
      });
    }
  }

  remove(tube: Tube): void {
    this.gone_.add(tube);
  }

  /** Cables that a piece from p to q would run into */
  touching(p: P, q: P, radius: number, shared: readonly P[], found: Set<string>): number {
    const before = found.size;
    const stamp = ++this.stamp_;
    const box = this.box_;
    const [x0, x1] = p[0] < q[0] ? [p[0] - radius, q[0] + radius] : [q[0] - radius, p[0] + radius];
    const [y0, y1] = p[1] < q[1] ? [p[1] - radius, q[1] + radius] : [q[1] - radius, p[1] + radius];
    const [z0, z1] = p[2] < q[2] ? [p[2] - radius, q[2] + radius] : [q[2] - radius, p[2] + radius];
    cellsOf(p, q, radius, (k) => {
      const list = this.cells_.get(k);
      if (!list) {
        return;
      }
      for (const n of list) {
        const b = n * 6;
        if (box[b] >= x1 || box[b + 1] <= x0 || box[b + 2] >= y1 || box[b + 3] <= y0 || box[b + 4] >= z1 || box[b + 5] <= z0) {
          continue;
        }
        if (this.seen_[n] === stamp) {
          continue;
        }
        this.seen_[n] = stamp;
        const t = this.tube_[n];
        const near = radius + t.radius;
        if (found.has(t.id) || this.gone_.has(t) || gapSquared(p, q, this.from_[n], this.to_[n]) >= near * near) {
          continue;
        }
        if (shared.some((s) => t.shared.some((o) => near2(s, o, 30)) && near2(s, p, SHARED + 60) && gapSquared(p, q, s, s) < SHARED * SHARED)) {
          continue;
        }
        found.add(t.id);
      }
    });

    return found.size - before;
  }
}

const near2 = (a: P, b: P, d: number): boolean => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 < d * d;

/** Cells along a straight piece. Long slanted ones are cut, so that they do not fill a whole block. */
function cellsOf(p: P, q: P, r: number, use: (key: number) => void): void {
  const [dx, dy, dz] = [Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1]), Math.abs(q[2] - p[2])];
  const longest = Math.max(dx, dy, dz);
  const slanted = dx + dy + dz - longest > CELL / 2;
  const parts = slanted ? Math.ceil(longest / CELL) : 1;
  for (let i = 0; i < parts; i++) {
    const at = (k: 0 | 1 | 2, t: number): number => p[k] + (q[k] - p[k]) * t;
    const range = (k: 0 | 1 | 2): [number, number] => {
      const [a, b] = [at(k, i / parts), at(k, (i + 1) / parts)];

      return [Math.floor((Math.min(a, b) - r) / CELL), Math.floor((Math.max(a, b) + r) / CELL)];
    };
    const [[x0, x1], [y0, y1], [z0, z1]] = [range(0), range(1), range(2)];
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          use(key(x, y, z));
        }
      }
    }
  }
}

/** True when the straight piece goes into the box */
export function enters({ low, high }: Body, p: P, q: P, r: number): boolean {
  if ((p[0] <= low[0] - r && q[0] <= low[0] - r) || (p[0] >= high[0] + r && q[0] >= high[0] + r)) {
    return false;
  }
  if ((p[1] <= low[1] - r && q[1] <= low[1] - r) || (p[1] >= high[1] + r && q[1] >= high[1] + r)) {
    return false;
  }
  if ((p[2] <= low[2] - r && q[2] <= low[2] - r) || (p[2] >= high[2] + r && q[2] >= high[2] + r)) {
    return false;
  }
  let near = 0;
  let far = 1;
  for (let k = 0; k < 3; k++) {
    const d = q[k] - p[k];
    const [least, most] = [low[k] - r, high[k] + r];
    if (Math.abs(d) < 1e-9) {
      if (p[k] <= least || p[k] >= most) {
        return false;
      }
      continue;
    }
    const [a, b] = [(least - p[k]) / d, (most - p[k]) / d];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near >= far) {
      return false;
    }
  }

  return true;
}
