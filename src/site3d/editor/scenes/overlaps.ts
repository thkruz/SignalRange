/** @file overlaps - Pieces of one mission that are in the same place. Pure; a piece is a box that stands upright. */

import type { PartKey, PartsCatalog, SiteLayout, Vec3 } from '../../layout/site-layout';
import { partTransform } from '../../layout/transform';
import type { SceneView } from './scene-site';

/** The space of a thing around its origin, before it is placed */
export interface Extent {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface Overlap {
  readonly a: PartKey;
  readonly b: PartKey;
  /** How far they are in each other, meters: the shortest way out */
  readonly depth: number;
  readonly at: Vec3;
  readonly views: readonly SceneView[];
}

/** The box is a little larger than the thing in most places, so less than this is not reported */
const ENOUGH = 0.004;

interface Block {
  readonly part: PartKey;
  readonly room: string;
  readonly low: number;
  readonly high: number;
  readonly middle: readonly [number, number];
  /** Its two sides on the floor plan, unit length, and half its size along each */
  readonly sides: readonly (readonly [number, number])[];
  readonly half: readonly [number, number];
}

function blockOf(layout: SiteLayout, catalog: PartsCatalog, part: PartKey, { min, max }: Extent): Block | undefined {
  const placed = partTransform(layout, catalog, part);
  if (placed.ok === false) return undefined;
  const { at, turn, room } = placed;
  const [mx, mz] = [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2];

  return {
    part,
    room,
    low: at[1] + min[1],
    high: at[1] + max[1],
    middle: [at[0] + turn[0][0] * mx + turn[0][2] * mz, at[2] + turn[2][0] * mx + turn[2][2] * mz],
    sides: [
      [turn[0][0], turn[2][0]],
      [turn[0][2], turn[2][2]],
    ],
    half: [(max[0] - min[0]) / 2, (max[2] - min[2]) / 2],
  };
}

const reach = ({ sides, half }: Block, [x, z]: readonly [number, number]): number =>
  half[0] * Math.abs(sides[0][0] * x + sides[0][1] * z) + half[1] * Math.abs(sides[1][0] * x + sides[1][1] * z);

/** The shortest way out of each other; none or less where they are apart */
function depthOf(a: Block, b: Block): number {
  const flat = [...a.sides, ...b.sides].map((side) => {
    const apart = Math.abs((a.middle[0] - b.middle[0]) * side[0] + (a.middle[1] - b.middle[1]) * side[1]);

    return reach(a, side) + reach(b, side) - apart;
  });

  return Math.min(Math.min(a.high, b.high) - Math.max(a.low, b.low), ...flat);
}

/** Two things that hold each other touch on purpose */
function areJoined(layout: SiteLayout, a: PartKey, b: PartKey): boolean {
  const on = (part: PartKey): PartKey | undefined => layout.items.find((i) => i.part === part)?.on;

  return on(a) === b || on(b) === a;
}

export function overlapsOf(layout: SiteLayout, catalog: PartsCatalog, views: readonly SceneView[], extents: ReadonlyMap<PartKey, Extent>): Overlap[] {
  const blocks = new Map([...extents].flatMap(([part, extent]) => (layout.items.some((i) => i.part === part) ? [[part, blockOf(layout, catalog, part, extent)] as const] : [])));
  const found = new Map<string, Overlap>();
  for (const view of views) {
    const here = view.parts.flatMap((part) => blocks.get(part) ?? []);
    for (const [i, a] of here.entries()) {
      for (const b of here.slice(i + 1)) {
        const depth = a.room === b.room ? depthOf(a, b) : 0;
        if (depth < ENOUGH || areJoined(layout, a.part, b.part)) continue;
        const key = `${a.part} ${b.part}`;
        const [x, z] = [(a.middle[0] + b.middle[0]) / 2, (a.middle[1] + b.middle[1]) / 2];
        const before = found.get(key)?.views ?? [];
        found.set(key, { a: a.part, b: b.part, depth, at: [x, (Math.max(a.low, b.low) + Math.min(a.high, b.high)) / 2, z], views: [...before, view] });
      }
    }
  }

  return [...found.values()].sort((p, q) => q.depth - p.depth);
}
