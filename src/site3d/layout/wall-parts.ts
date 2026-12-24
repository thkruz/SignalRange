/**
 * @file wall-parts - What goes along when a wall or a ceiling moves
 * @description The model of a room carries its own shelves and benches; this moves the parts that hang on a wall, hang from
 * the ceiling, or stand on a bench that is built in. What stands on the floor stays.
 */
import { add } from './pose';
import type { Problem } from './problems';
import type { PartsCatalog, PlacedItem, RoomBox, RoomShape, SiteLayout, Vec3 } from './site-layout';

/** A part whose place is this near to a wall or the ceiling hangs on it, meters */
const NEAR = 0.15;
/** The built-in benches: how deep they are, and between which heights their tops are */
const BENCH = 0.75;
const TOPS: readonly [number, number] = [0.6, 1.1];
const ON_FLOOR = 0.05;
/** Models that have no place but on a wall or the ceiling */
const HANGS_ON_WALL = /^(?:clock|first-aid-box|fishing-floats|wall-.+)$/u;
const HANGS_FROM_CEILING = /^ceiling-panel/u;

const SIDES = [
  ['west', 0],
  ['east', 0],
  ['north', 2],
  ['south', 2],
] as const;

export const boxOfRoom = (shape: RoomShape, room: string): RoomBox => (room === 'equipment' ? shape.equipment : shape.ops);

/** Whether something that stands on the floor carries it, such as a box on a box */
function isCarried(layout: SiteLayout, catalog: PartsCatalog, item: PlacedItem): boolean {
  return layout.items.some((base) => {
    if (base === item || base.on !== undefined || base.room !== item.room || base.at[1] > ON_FLOOR || !Object.hasOwn(catalog, base.model)) return false;
    const [x, y, z] = catalog[base.model].size;
    const reach = Math.hypot(x, z) / 2;

    return Math.hypot(item.at[0] - base.at[0], item.at[2] - base.at[2]) < reach && Math.abs(item.at[1] - base.at[1] - y) < NEAR;
  });
}

/** Moves the parts of the walls that differ between the shape of `layout` and `next`, which becomes its shape */
export function withWallParts(layout: SiteLayout, catalog: PartsCatalog, next: RoomShape): SiteLayout {
  const { shape } = layout;
  if (!shape) return { ...layout, shape: next };
  const items = layout.items.map((item) => {
    if (item.on !== undefined || item.at[1] <= ON_FLOOR) return item;
    const [old, now] = [boxOfRoom(shape, item.room), boxOfRoom(next, item.room)];
    const by: [number, number, number] = [0, 0, 0];
    if (old.height - item.at[1] <= NEAR) by[1] = now.height - old.height;
    const isOnBench = item.at[1] >= TOPS[0] && item.at[1] <= TOPS[1];
    for (const [side, axis] of SIDES) {
      if (now[side] === old[side]) continue;
      const gap = Math.abs(item.at[axis] - old[side]);
      if (gap <= (isOnBench ? BENCH : NEAR) && !isCarried(layout, catalog, item)) by[axis] = now[side] - old[side];
    }

    return by.some((n) => n !== 0) ? { ...item, at: add(item.at, by).map((n) => Math.round(n * 1e5) / 1e5) as unknown as Vec3 } : item;
  });

  return { ...layout, shape: next, items };
}

/** Parts for a wall or a ceiling that hang free of it */
export function offWalls({ shape, items }: SiteLayout): Problem[] {
  if (!shape) return [];

  return items.flatMap((item): Problem[] => {
    const isForCeiling = HANGS_FROM_CEILING.test(item.model);
    if (item.on !== undefined || !(isForCeiling || HANGS_ON_WALL.test(item.model))) return [];
    const box = boxOfRoom(shape, item.room);
    const gap = isForCeiling ? Math.abs(box.height - item.at[1]) : Math.min(...SIDES.map(([side, axis]) => Math.abs(item.at[axis] - box[side])));

    return gap > NEAR ? [{ code: 'off-wall', subject: item.part, where: isForCeiling ? 'ceiling' : 'wall' }] : [];
  });
}
