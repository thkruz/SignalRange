/**
 * @file pick-areas - Turns a picture of "which thing is in front at each pixel" into clickable outlines
 * @description Whole things keep what is seen of them. Thin and small things grow a few pixels, but only onto pixels that
 * belong to nobody (or to the thing they are plugged into), and every pixel goes to the nearest one. Pure.
 */

import type { Point2 } from './projection';

/** A number for each pixel */
type Numbers = Uint8Array | Uint16Array;

/** One thing that can be picked. In the picture it is its place in the list plus one; 0 is everything else. */
export interface Claim {
  key: string;
  /** exact: only what is seen, a little more when it is tiny. cable: always grows by the reach. plug: grows as far as it is too small to hit. */
  kind: 'exact' | 'cable' | 'plug';
  /** Things a plug may grow onto: its device and its own cable */
  over?: readonly string[];
}

export interface Area {
  /** One closed line around everything, holes included (fill rule nonzero); fractions of the picture */
  outline: Point2[];
  /** A place well inside what is seen */
  anchor: Point2;
  /** Visible size in pixels, across and down */
  size: Point2;
}

/** Something this many pixels across is easy to hit, so it does not grow */
const EASY = 28;
/** The part of the reach that a whole thing may grow when it is tiny */
const TINY = 0.4;
/** Specks smaller than this many pixels are left out */
const SPECK = 10;
/** The same for the loose pieces of something larger */
const CRUMB = 4;
/** How far a simplified outline may be off, in pixels; less for small things */
const SLACK = 0.8;
const SLACK_SMALL = 0.45;
const SMALL = 8000;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  n: number;
}

function boxesOf(ids: Numbers, w: number, count: number): Box[] {
  const boxes = Array.from({ length: count + 1 }, (): Box => ({ x0: w, y0: Number.POSITIVE_INFINITY, x1: -1, y1: -1, n: 0 }));
  for (let p = 0, x = 0, y = 0; p < ids.length; p++) {
    const id = ids[p];
    if (id) {
      const b = boxes[id];
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
      b.n++;
    }
    if (++x === w) {
      x = 0;
      y++;
    }
  }

  return boxes;
}

/** Who gets each pixel once the small things have grown by up to `reach` pixels */
export function grow(ids: Numbers, w: number, h: number, claims: readonly Claim[], reach: number, held?: ReadonlySet<number>, boxes = boxesOf(ids, w, claims.length)): Numbers {
  const owner = ids.slice();
  const near = new Uint16Array(ids.length).fill(0xffff);
  // A reserved pixel already has a winner at distance zero.
  if (held) for (const pixel of held) near[pixel] = 0;
  claims.forEach((claim, i) => {
    const id = i + 1;
    const b = boxes[id];
    const wanting = Math.max(0, (EASY * reach) / 10 - Math.sqrt(b.n)) / 2;
    const r = claim.kind === 'cable' ? reach : Math.min(claim.kind === 'plug' ? reach : reach * TINY, wanting);
    if (b.n < SPECK || r < 0.5) {
      return;
    }
    const free = new Uint8Array(claims.length + 1);
    free[0] = 1;
    claims.forEach((c, k) => {
      if (claim.over?.includes(c.key)) free[k + 1] = 1;
    });
    // One horizontal span per row of the same disc. Clip each span once.
    const radius = Math.floor(r);
    const spans = new Int32Array(radius + 1);
    for (let dy = 0; dy <= radius; dy++) spans[dy] = Math.floor(Math.sqrt(r * r - dy * dy));
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = b.x0; x <= b.x1; x++) {
        const p = y * w + x;
        if (ids[p] !== id || (ids[p - 1] === id && ids[p + 1] === id && ids[p - w] === id && ids[p + w] === id)) {
          continue;
        }
        const bottom = Math.min(h - 1, y + radius);
        for (let qy = Math.max(0, y - radius); qy <= bottom; qy++) {
          const dy = qy - y;
          const half = spans[Math.abs(dy)];
          const right = Math.min(w - 1, x + half);
          const row = qy * w;
          for (let qx = Math.max(0, x - half); qx <= right; qx++) {
            const q = row + qx;
            const d = (qx - x) * (qx - x) + dy * dy;
            if (d > 0 && d < near[q] && free[ids[q]]) {
              near[q] = d;
              owner[q] = id;
            }
          }
        }
      }
    }
  });

  return owner;
}

/** A part that others lie over keeps a round patch of this radius, as a part of the reach */
const CORE = 0.8;

/**
 * A small part can be hidden whole behind the click areas of its own connectors. It gets back a patch in the middle of
 * what is seen of it without those areas (`bare`), and each thing lying over it keeps at least half of what it had.
 */
export function keepCore(ids: Numbers, bare: Numbers, w: number, h: number, claims: readonly Claim[], reach: number, held?: Set<number>): Numbers {
  const r = reach * CORE;
  const owner = ids.slice();
  const boxes = boxesOf(ids, w, claims.length);
  const whole = boxesOf(bare, w, claims.length);
  claims.forEach(({ key }, i) => {
    const id = i + 1;
    const over = claims.flatMap((c, k) => (c.over?.includes(key) && c.kind !== 'cable' ? [k + 1] : []));
    if (over.length === 0 || boxes[id].n >= Math.PI * r * r || whole[id].n < SPECK) {
      return;
    }
    const [cx, cy] = deepest(bare, w, id, whole[id]);
    const left = boxes.map((b) => b.n);
    const near: number[][] = [];
    for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(h - 1, cy + r); y++) {
      for (let x = Math.max(0, Math.ceil(cx - r)); x <= Math.min(w - 1, cx + r); x++) {
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (d <= r * r && bare[y * w + x] === id) near.push([d, y * w + x]);
      }
    }
    for (const [, p] of near.sort((a, b) => a[0] - b[0])) {
      const from = owner[p];
      if (over.includes(from) && left[from] > boxes[from].n / 2) {
        left[from]--;
        owner[p] = id;
      }
      // Nothing that grows afterwards takes the patch away again
      if (owner[p] === id) held?.add(p);
    }
  });

  return owner;
}

const STEP = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

/** The lines around one thing, along the pixel edges with the thing on the right hand; holes run the other way round */
function loopsOf(owner: Numbers, w: number, h: number, id: number, b: Box): Point2[][] {
  const has = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && owner[y * w + x] === id;
  const width = b.x1 - b.x0 + 1;
  const done = new Uint8Array(width * (b.y1 - b.y0 + 1));
  const loops: Point2[][] = [];
  for (let sy = b.y0; sy <= b.y1; sy++) {
    for (let sx = b.x0; sx <= b.x1; sx++) {
      if (owner[sy * w + sx] !== id || has(sx, sy - 1) || done[(sy - b.y0) * width + sx - b.x0]) {
        continue;
      }
      const loop: Point2[] = [];
      let [x, y, dir] = [sx, sy, 0];
      do {
        if (dir === 0) done[(y - b.y0) * width + x - b.x0] = 1;
        x += STEP[dir][0];
        y += STEP[dir][1];
        // The two pixels ahead of this corner
        const [left, right] = [
          [has(x, y - 1), has(x, y)],
          [has(x, y), has(x - 1, y)],
          [has(x - 1, y), has(x - 1, y - 1)],
          [has(x - 1, y - 1), has(x, y - 1)],
        ][dir];
        const turn = right ? (left ? 3 : 0) : 1;
        if (turn) {
          loop.push([x, y]);
          dir = (dir + turn) % 4;
        }
      } while (x !== sx || y !== sy || dir !== 0);
      loops.push(loop);
    }
  }

  return loops;
}

const cross = (a: Point2, b: Point2): number => a[0] * b[1] - b[0] * a[1];
const areaOf = (loop: Point2[]): number => Math.abs(loop.reduce((s, p, i) => s + cross(p, loop[(i + 1) % loop.length]), 0)) / 2;

/** Douglas-Peucker on a closed line */
function simplify(loop: Point2[], slack: number): Point2[] {
  const keep = new Uint8Array(loop.length);
  let far = 0;
  loop.forEach((p, i) => {
    if (Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1]) > Math.hypot(loop[far][0] - loop[0][0], loop[far][1] - loop[0][1])) far = i;
  });
  keep[0] = keep[far] = 1;
  const todo = [
    [0, far],
    [far, loop.length],
  ];
  for (let span = todo.pop(); span; span = todo.pop()) {
    const [i, j] = span;
    const [a, b] = [loop[i], loop[j % loop.length]];
    const d: Point2 = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(...d) || 1;
    let [worst, at] = [slack, -1];
    for (let k = i + 1; k < j; k++) {
      const off = Math.abs(cross(d, [loop[k][0] - a[0], loop[k][1] - a[1]])) / long;
      if (off > worst) [worst, at] = [off, k];
    }
    if (at > 0) {
      keep[at] = 1;
      todo.push([i, at], [at, j]);
    }
  }

  return loop.filter((_, i) => keep[i]);
}

/** A place deep inside what is seen, as near the middle as that allows */
function deepest(ids: Numbers, w: number, id: number, b: Box): Point2 {
  const step = Math.max(1, Math.floor(Math.sqrt(((b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1)) / 40_000)));
  const [nx, ny] = [Math.floor((b.x1 - b.x0) / step) + 1, Math.floor((b.y1 - b.y0) / step) + 1];
  const deep = new Uint16Array((nx + 2) * (ny + 2));
  const row = nx + 2;
  let [cx, cy, n] = [0, 0, 0];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (ids[(b.y0 + j * step) * w + b.x0 + i * step] === id) {
        const k = (j + 1) * row + i + 1;
        deep[k] = Math.min(deep[k - 1], deep[k - row], deep[k - row - 1], deep[k - row + 1]) + 1;
        cx += i;
        cy += j;
        n++;
      }
    }
  }
  let best = Number.NEGATIVE_INFINITY;
  let found: Point2 = [b.x0, b.y0];
  for (let j = ny - 1; j >= 0; j--) {
    for (let i = nx - 1; i >= 0; i--) {
      const k = (j + 1) * row + i + 1;
      if (deep[k]) {
        deep[k] = Math.min(deep[k], Math.min(deep[k + 1], deep[k + row], deep[k + row + 1], deep[k + row - 1]) + 1);
        const score = Math.min(deep[k] * step, 12) - Math.hypot(i - cx / n, j - cy / n) * step * 0.04;
        if (score > best) {
          best = score;
          found = [b.x0 + i * step, b.y0 + j * step];
        }
      }
    }
  }

  return found;
}

/** The clickable area of every claim that is seen in the picture (rows from the top) */
export function areasOf(front: Numbers, w: number, h: number, claims: readonly Claim[], reach = 10, bare?: Numbers): Map<string, Area> {
  const held = new Set<number>();
  const ids = bare ? keepCore(front, bare, w, h, claims, reach, held) : front;
  const seen = boxesOf(ids, w, claims.length);
  const owner = grow(ids, w, h, claims, reach, held, seen);
  const grown = boxesOf(owner, w, claims.length);
  const areas = new Map<string, Area>();
  claims.forEach(({ key }, i) => {
    const id = i + 1;
    if (seen[id].n < SPECK || grown[id].n < SPECK) {
      return;
    }
    const outline: Point2[] = [];
    for (const loop of loopsOf(owner, w, h, id, grown[id])) {
      const line = areaOf(loop) >= CRUMB ? simplify(loop, grown[id].n < SMALL ? SLACK_SMALL : SLACK) : [];
      if (line.length > 2) {
        // To the next loop and back along the same line, which adds no area
        outline.push(...line, line[0], ...(outline.length > 0 ? [outline[0]] : []));
      }
    }
    if (outline.length > 0) {
      const [ax, ay] = deepest(ids, w, id, seen[id]);
      areas.set(key, {
        outline: outline.map(([x, y]): Point2 => [x / w, y / h]),
        anchor: [(ax + 0.5) / w, (ay + 0.5) / h],
        size: [seen[id].x1 - seen[id].x0 + 1, seen[id].y1 - seen[id].y0 + 1],
      });
    }
  });

  return areas;
}
