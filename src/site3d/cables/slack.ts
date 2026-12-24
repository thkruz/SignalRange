/**
 * The slack in a desk cable, for drawing only: a span that nothing carries hangs a little, lies on the desk
 * where it reaches it, and drops past the edge. Routing, lengths and lanes are those of the taut cable.
 */
import { gapSquared, type P } from './path';
import type { RoutedRun } from './route-cables';
import { type Body, enters } from './space';

/** A span shorter than this over the floor is left as it is, mm */
const LEAST_SPAN = 120;
/** How far beside a desk its cables still count as desk cables, mm */
const NEAR = 350;
/** Most a span hangs, mm, and as a part of its length */
const DEEPEST = 120;
const PART = 0.2;
/** Over how much height a cable settles onto the desk, so that it does not crease there, mm */
const EASE = 30;
/** Most a cable lying on the desk wanders to the side, mm, and as a part of its length */
const WIDEST = 25;
const WANDER = 0.06;
const STEP = 25;

/** The work surfaces: thin, wide parts of the desks */
export const deskTops = (bodies: readonly Body[]): Body[] =>
  bodies.filter((b) => b.key.includes('desk') && b.high[1] - b.low[1] <= 40 && b.high[0] - b.low[0] > 800 && b.high[2] - b.low[2] > 400);

const isBeside = (top: Body, p: P): boolean => [0, 2].every((k) => p[k] > top.low[k] - NEAR && p[k] < top.high[k] + NEAR);

const isOver = (top: Body, p: P): boolean => [0, 2].every((k) => p[k] >= top.low[k] && p[k] <= top.high[k]);

/** How far a point is beside the top, mm */
const outside = (top: Body, p: P): number => Math.hypot(...[0, 2].map((k) => Math.max(0, top.low[k] - p[k], p[k] - top.high[k])));

/** The higher of the hanging cable and what it rests on, rounded where they meet */
const settled = (hangs: number, rest: number): number => {
  const above = hangs - rest;

  if (Math.abs(above) >= EASE) {
    return rest + Math.max(above, 0);
  }

  return rest + (above + EASE) ** 2 / (4 * EASE);
};

function hung(p: P, q: P, radius: number, tops: readonly Body[], depth: number, wander: number): P[] {
  const parts = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / STEP);
  const flat = Math.hypot(q[0] - p[0], q[2] - p[2]);
  const side = [-(q[2] - p[2]) / flat, (q[0] - p[0]) / flat];
  const out: P[] = [];
  for (let i = 1; i < parts; i++) {
    const t = i / parts;
    const at: P = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    // The desk under this point, where the taut cable is above it. Past the edge it lets go gradually.
    const rest = tops.filter((b) => at[1] >= b.high[1]).reduce((y, b) => Math.max(y, b.high[1] + radius - outside(b, at)), radius);
    const y = Math.min(at[1], settled(at[1] - depth * Math.sin(Math.PI * t) ** 2, rest));
    const lies = rest > radius ? Math.max(0, 1 - (y - rest) / EASE) : 0;
    const bow = lies * wander * Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t);
    out.push([at[0] + side[0] * bow, y, at[2] + side[1] * bow]);
  }

  return out;
}

/** True when the line goes into something that the straight span stays out of */
function isBlocked(line: readonly P[], p: P, q: P, radius: number, bodies: readonly Body[]): boolean {
  return bodies.some((b) => !enters(b, p, q, radius - 1) && line.some((at, i) => i > 0 && enters(b, line[i - 1], at, radius - 1)));
}

type Piece = readonly [P, P];

const piecesOf = (line: readonly P[]): Piece[] => line.slice(1).map((q, i) => [line[i], q]);

interface Other {
  readonly radius: number;
  pieces: Piece[];
}

/** True when the line goes into a cable that the straight span stays clear of */
function isTouching(line: readonly P[], p: P, q: P, radius: number, others: Iterable<Other>): boolean {
  const mine = piecesOf(line);
  for (const other of others) {
    const least = (radius + other.radius - 0.5) ** 2;
    const comes = (a: Piece): boolean => other.pieces.some(([c, d]) => gapSquared(a[0], a[1], c, d) < least);
    if (!comes([p, q]) && mine.some(comes)) {
      return true;
    }
  }

  return false;
}

/** The drawn line of one run of a cable, mm */
function slackened(points: readonly P[], radius: number, bodies: readonly Body[], tops: readonly Body[], others: readonly Other[]): P[] {
  const out: P[] = points.slice(0, 1);
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]];
    const flat = Math.hypot(q[0] - p[0], q[2] - p[2]);
    // Under a desk top the cable is in its clips or tray
    const isFree = flat >= LEAST_SPAN && tops.some((b) => isBeside(b, p) && isBeside(b, q)) && !tops.some((b) => [p, q].some((e) => isOver(b, e) && e[1] < b.low[1]));
    if (isFree) {
      for (const share of [1, 0.6, 0.35, 0.15]) {
        const line = [p, ...hung(p, q, radius, tops, Math.min(DEEPEST, flat * PART) * share, Math.min(WIDEST, flat * WANDER) * share), q];
        if (!isBlocked(line, p, q, radius, bodies) && !isTouching(line, p, q, radius, others)) {
          out.push(...line.slice(1, -1));
          break;
        }
      }
    }
    out.push(q);
  }

  return out;
}

const mm = (v: readonly [number, number, number]): P => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
const metres = (v: P): [number, number, number] => [v[0] / 1000, v[1] / 1000, v[2] / 1000];

/**
 * The cables as they are drawn. The same taut cables among the same bodies always give the same lines; a cable that
 * is drawn as it was before stays the same object, which `drawn` remembers.
 */
export function hang(taut: readonly RoutedRun[], bodies: readonly Body[], drawn: Map<string, { run: RoutedRun; text: string }>): RoutedRun[] {
  const tops = deskTops(bodies);
  const lines = taut.map((c): Other => ({ radius: c.radiusM * 1000, pieces: c.runs.flatMap((r) => piecesOf(r.points.map(mm))) }));
  // Only what comes near a desk can be in the way of its cables
  const isNear = ([a, b]: Piece): boolean => tops.some((t) => [0, 2].every((k) => Math.max(a[k], b[k]) > t.low[k] - NEAR && Math.min(a[k], b[k]) < t.high[k] + NEAR));
  const near = lines.map((l): Other => ({ radius: l.radius, pieces: l.pieces.filter(isNear) }));

  return taut.map((c, n) => {
    const mine = near[n];
    let run = c;
    if (mine.pieces.length && c.kind !== 'waveguide') {
      const others = near.filter((o) => o !== mine && o.pieces.length);
      const runs = c.runs.map((r) => ({ ...r, points: slackened(r.points.map(mm), mine.radius, bodies, tops, others).map(metres) }));
      // Those laid after it keep clear of where it now is
      mine.pieces = runs.flatMap((r) => piecesOf(r.points.map(mm))).filter(isNear);
      run = { ...c, runs, points: runs.flatMap((r) => r.points) };
    }
    const text = JSON.stringify(run);
    const old = drawn.get(c.id);
    if (old?.text === text) {
      return old.run;
    }
    drawn.set(c.id, { run, text });

    return run;
  });
}
