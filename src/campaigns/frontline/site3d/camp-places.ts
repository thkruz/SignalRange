/**
 * @file camp-places - Where the things of the Campaign 6 camp stand
 * @description camp.json is what the build in Blender wrote: every mark and cable as it was built. camp.layout.json is what the
 * level editor changes, and camp-built.json is where each thing of it was built. The difference moves a thing with its marks, its plugs
 * and the ends of its cables. Where nothing was moved, all values are those of the build.
 */
import type { PartKey, PartsCatalog, SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { partTransform } from '@app/site3d/layout/transform';
import built from './camp.json';
import file from './camp.layout.json';
import origins from './camp-built.json';
import parts from './camp-parts.json';

export const campLayout = file as unknown as SiteLayout;
export const campCatalog = parts as unknown as PartsCatalog;
export const campOrigins = origins as unknown as Readonly<Record<PartKey, Vec3>>;

type CampBuild = typeof built;
/** The way from where a thing was built to where it stands: turned about the point `from`, which goes to `to` */
interface Move {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly turn: readonly [Vec3, Vec3, Vec3];
}
export type Moves = ReadonlyMap<PartKey, Move>;

/** A place that a cable is held at, and the thing that takes this place along. Without one it stays. */
interface Anchor {
  readonly at: Vec3;
  readonly part?: PartKey;
}

/** In a file of numbers with three decimals, less than this is no move */
const SAME = 1e-6;
/** A cable goes along whole for this far from each of its ends, m, so that its plugs keep their form */
const STIFF = 0.35;

/** What a mark is on, by the first word of its name; for a cable by its whole name */
const DEVICES: Readonly<Record<string, PartKey>> = {
  'led:router': 'skylink-router',
  'led:modem': 'vsat-modem',
  'vsat-feed': 'vsat-lnb',
  'skylink-cable:dish': 'skylink-dish',
  'skylink-cable:router': 'skylink-router',
  'vsat-ifl:lnb': 'vsat-lnb',
  'vsat-ifl:modem': 'vsat-modem',
  router: 'skylink-router',
  modem: 'vsat-modem',
  generator: 'generator',
  ps: 'power-station',
  strip: 'power-strip',
};
export const deviceOf = (mark: string): PartKey | undefined => DEVICES[mark] ?? DEVICES[mark.split(':')[0]];

/** What the two ends of each measured cable are plugged into. The other end of each is in the wall of the tent. */
const ENDS: Readonly<Record<string, readonly [PartKey | undefined, PartKey | undefined]>> = {
  'skylink-cable': ['skylink-dish', undefined],
  'skylink-cable-inside': [undefined, 'skylink-router'],
  'vsat-ifl': ['vsat-lnb', undefined],
  'vsat-ifl-inside': [undefined, 'vsat-modem'],
  'generator-lead': ['generator', undefined],
};

const toWorld = ([x, y, z]: readonly number[]): Vec3 => [x, z, -y];
const toBuild = ([x, y, z]: Vec3): number[] => [x, -z, y];

const apply = ({ from, to, turn }: Move, at: Vec3): Vec3 => {
  const d = [at[0] - from[0], at[1] - from[1], at[2] - from[2]];

  return turn.map((row, i) => row[0] * d[0] + row[1] * d[1] + row[2] * d[2] + to[i]) as unknown as Vec3;
};
const applyTurn = ({ turn }: Move, dir: Vec3): Vec3 => turn.map((row) => row[0] * dir[0] + row[1] * dir[1] + row[2] * dir[2]) as unknown as Vec3;

/** Only the things that do not stand where they were built */
export function movesOf(layout: SiteLayout): Moves {
  const moves = new Map<PartKey, Move>();
  for (const { part } of layout.items) {
    const from = campOrigins[part];
    const now = partTransform(layout, campCatalog, part);
    if (!from || now.ok === false) continue;
    const isTurned = now.turn.some((row, i) => row.some((n, k) => Math.abs(n - (i === k ? 1 : 0)) > SAME));
    if (isTurned || now.at.some((n, i) => Math.abs(n - from[i]) > SAME)) moves.set(part, { from, to: now.at, turn: now.turn as Move['turn'] });
  }

  return moves;
}

const moved = (moves: Moves, part: PartKey | undefined, at: Vec3): Vec3 => {
  const move = part === undefined ? undefined : moves.get(part);

  return move ? apply(move, at) : at;
};

const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A bend of space along a measured cable: whole at an end, and less and less toward the other */
function alongCable(moves: Moves, cable: string): ((at: Vec3) => Vec3) | undefined {
  const [first, last] = ENDS[cable] ?? [];
  if (!(first && moves.has(first)) && !(last && moves.has(last))) return undefined;
  const path = (built.marks.cables as Record<string, number[][]>)[cable].map(toWorld);
  const run = [0];
  for (let i = 1; i < path.length; i++) run.push(run[i - 1] + distance(path[i - 1], path[i]));
  const loose = Math.max(0.01, run[run.length - 1] - 2 * STIFF);

  return (at) => {
    let [near, runAt] = [Infinity, 0];
    for (let i = 1; i < path.length; i++) {
      const [p, q, leg] = [path[i - 1], path[i], run[i] - run[i - 1]];
      const on = [0, 1, 2].reduce((sum, k) => sum + (at[k] - p[k]) * (q[k] - p[k]), 0) / Math.max(1e-9, leg * leg);
      const t = Math.min(1, Math.max(0, on));
      const gap = Math.hypot(...[0, 1, 2].map((k) => p[k] + (q[k] - p[k]) * t - at[k]));
      if (gap < near) [near, runAt] = [gap, run[i - 1] + t * leg];
    }
    const share = Math.min(1, Math.max(0, (runAt - STIFF) / loose));
    const [a, b] = [moved(moves, first, at), moved(moves, last, at)];

    return a.map((n, i) => n + (b[i] - n) * share) as unknown as Vec3;
  };
}

const { points: POINTS, boxes: BOXES } = built.marks as unknown as { points: Record<string, number[]>; boxes: Record<string, number[][]> };
const middle = (corners: readonly number[][]): Vec3 => toWorld([0, 1, 2].map((i) => corners.reduce((sum, c) => sum + c[i], 0) / corners.length));
const plug = (mark: string): Anchor => ({ at: middle(BOXES[mark]), part: deviceOf(mark) });

/** The short leads without a measured way: held at every plug, and where they leave the wall or go up to the lamps */
const HELD: Readonly<Record<string, readonly Anchor[]>> = {
  'generator-lead-inside': [{ at: [-1.7, 0.21, -0.04] }, plug('ps:in')],
  'skylink-power': [plug('strip:router'), plug('router:dc')],
  'table-wiring': [
    ...Object.keys(BOXES)
      .filter((k) => /^(?:router|modem|ps:(?:ac|dc)|strip)/u.test(k))
      .map(plug),
    { at: [-2.95, 1.6, -2] },
    { at: [0, 2.8, -1.2] },
  ],
};

function betweenPlugs(moves: Moves, cable: string): ((at: Vec3) => Vec3) | undefined {
  const anchors = HELD[cable];
  if (!anchors?.some(({ part }) => part !== undefined && moves.has(part))) return undefined;

  return (at) => {
    const weights = anchors.map((a) => 1 / (distance(a.at, at) ** 4 + 1e-9));
    const total = weights.reduce((sum, w) => sum + w, 0);
    const sum = [0, 0, 0];
    for (const [i, { part }] of anchors.entries()) {
      const to = moved(moves, part, at);
      for (let k = 0; k < 3; k++) sum[k] += (to[k] - at[k]) * (weights[i] / total);
    }

    return [at[0] + sum[0], at[1] + sum[1], at[2] + sum[2]];
  };
}

/** Where a point of the model `name` goes, or nothing when the model stays as built. World axes. */
export function follow(moves: Moves, name: string): { point(at: Vec3): Vec3; direction(dir: Vec3): Vec3 } | undefined {
  const move = moves.get(name);
  if (move) return { point: (at) => apply(move, at), direction: (dir) => applyTurn(move, dir) };
  const point = ENDS[name] ? alongCable(moves, name) : betweenPlugs(moves, name);

  return point && { point, direction: (dir) => dir };
}

/** The same record as the build wrote, with the marks and the places of the things where the layout has them */
export function placedCamp(moves: Moves): CampBuild {
  if (moves.size === 0) return built;
  const place = <T extends number[]>(part: PartKey, at: T): T => {
    const to = toBuild(moved(moves, part, toWorld([at[0], at[1], at[2] ?? 0])));

    return to.slice(0, at.length) as T;
  };
  const mark = (id: string, at: number[]): number[] => (moves.has(deviceOf(id) ?? '') ? place(deviceOf(id) ?? '', at) : at);
  const truck = moves.get('truck');
  const cables = Object.entries(built.marks.cables as Record<string, number[][]>).map(([id, path]) => {
    const bend = follow(moves, id);

    return [id, bend ? path.map((at) => toBuild(bend.point(toWorld(at)))) : path];
  });

  return {
    ...built,
    skylink: { ...built.skylink, at: place('skylink-stand', built.skylink.at) },
    vsat: { ...built.vsat, at: place('vsat-mount', built.vsat.at), cases: place('vsat-cases', built.vsat.cases) },
    generator: { ...built.generator, at: place('generator', built.generator.at) },
    truck: { at: place('truck', built.truck.at), turn: built.truck.turn + (truck ? (Math.atan2(truck.turn[0][2], truck.turn[0][0]) * 180) / Math.PI : 0) },
    marks: {
      ...built.marks,
      points: Object.fromEntries(Object.entries(POINTS).map(([id, at]) => [id, mark(id, at)])) as CampBuild['marks']['points'],
      boxes: Object.fromEntries(Object.entries(BOXES).map(([id, corners]) => [id, corners.map((c) => mark(id, c))])) as CampBuild['marks']['boxes'],
      cables: Object.fromEntries(cables) as CampBuild['marks']['cables'],
    },
  };
}

interface HangPlace {
  pieces: number[][];
  end: number[];
  face: number[];
  out: number[];
  side: number[];
  path: number[][];
  turn: number[];
}

/** a then b, as x, y, z, w */
const turnBoth = ([x, y, z, w]: readonly number[], [p, q, r, s]: readonly number[]): number[] => [
  s * x + p * w + q * z - r * y,
  s * y - p * z + q * w + r * x,
  s * z + p * y - q * x + r * w,
  s * w - p * x - q * y - r * z,
];

/** A turn as x, y, z, w, of a thing that stands upright or is tilted a little */
const quaternion = ([[a, b, c], [d, e, f], [g, h, i]]: Move['turn']): number[] => {
  if (1 + a + e + i < 0.4) {
    // Nearly half way round
    const y = Math.sqrt(1 - a + e - i) / 2;

    return [(b + d) / (4 * y), y, (f + h) / (4 * y), (c - g) / (4 * y)];
  }
  const w = Math.sqrt(1 + a + e + i) / 2;

  return [(h - f) / (4 * w), (c - g) / (4 * w), (d - b) / (4 * w), w];
};

/** Where each plug is while it is in, and hangs while it is out: it goes with what it is plugged into */
export function placedHangs<T extends HangPlace>(moves: Moves, hangs: Readonly<Record<string, T>>): Readonly<Record<string, T>> {
  if (moves.size === 0) return hangs;

  return Object.fromEntries(
    Object.entries(hangs).map(([id, hang]) => {
      const move = moves.get(deviceOf(id) ?? '');
      if (!move) return [id, hang];
      const point = (at: number[]): number[] => [...apply(move, at as unknown as Vec3)];
      const way = (dir: number[]): number[] => [...applyTurn(move, dir as unknown as Vec3)];

      return [
        id,
        {
          ...hang,
          pieces: hang.pieces.map(point),
          end: point(hang.end),
          face: point(hang.face),
          out: way(hang.out),
          side: way(hang.side),
          path: hang.path.map(point),
          turn: turnBoth(hang.turn, quaternion(move.turn)),
        },
      ];
    })
  );
}

/** What the game shows */
export const campMoves = movesOf(campLayout);
export const camp = placedCamp(campMoves);
/** A place to stand, in the axes of the build */
export function campStand(id: string): { from: Vec3; to: Vec3 } {
  const spot = campLayout.spots.find((s) => s.id === id);
  if (!spot) throw new Error(`the camp has no camera spot ${id}`);

  return { from: toBuild(spot.eye) as unknown as Vec3, to: toBuild(spot.look) as unknown as Vec3 };
}
