/**
 * @file mission-equipment - The equipment that is out only in the missions that use it
 * @description The layout files of the bench and the yard hold a place for every piece. A mission gets the bare room and the
 * pieces it uses; the level editor gets all of it. Pure; meters, in the axes of the room.
 */

import { EQUIPMENT } from '@app/ham/ui/bench3d/places';
import type { PartKey, PlacedItem, SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';

/** Items that show where the player can put the antenna he carries */
export const SEAT = 'seat-';

/** By model: the other pieces that come out with it, to hold it up or to feed it */
export type Companions = Readonly<Record<string, readonly PartKey[]>>;

const nameOf = (model: string, copy: number): PartKey => `${EQUIPMENT}${model}${copy ? `-${copy + 1}` : ''}`;
const itemOf = (layout: SiteLayout, part: PartKey | undefined): PlacedItem | undefined => layout.items.find((i) => i.part === part);
const tidy = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;

/** The room before a mission puts anything out */
export function bareRoom(file: SiteLayout, companions: Companions = {}): SiteLayout {
  const others = new Set(Object.values(companions).flat());

  return { ...file, items: file.items.filter(({ part }) => !part.startsWith(EQUIPMENT) && !part.startsWith(SEAT) && !others.has(part)) };
}

/** Degrees from over -180 to 180 */
const turnTo = (deg: number): number => {
  const turn = tidy(deg % 360);

  return turn > 180 ? turn - 360 : turn <= -180 ? turn + 360 : turn;
};

/** The item measured from the room, not from the thing it is on. What holds a piece up stands upright. */
export function inRoom(layout: SiteLayout, { on, ...item }: PlacedItem): PlacedItem {
  const base = itemOf(layout, on);
  if (!base) return item;
  const under = inRoom(layout, base);
  const yaw = (under.rot[1] * Math.PI) / 180;
  const [[x, y, z], [sin, cos]] = [item.at, [Math.sin(yaw), Math.cos(yaw)]];
  const at: Vec3 = [tidy(under.at[0] + x * cos + z * sin), tidy(under.at[1] + y), tidy(under.at[2] - x * sin + z * cos)];

  return { ...item, at, rot: [item.rot[0], turnTo(under.rot[1] + item.rot[1]), item.rot[2]] };
}

/** The pieces of the file for these models, one for each copy, in the order of the models */
export function piecesFor(file: SiteLayout, models: Iterable<string | null>, companions: Companions = {}): PartKey[] {
  const count = new Map<string, number>();

  return [...models].flatMap((model): PartKey[] => {
    if (!model) return [];
    const copy = count.get(model) ?? 0;
    const part = nameOf(model, copy);
    if (!itemOf(file, part)) return [];
    count.set(model, copy + 1);

    return [part, ...(copy ? [] : (companions[model] ?? []).filter((other) => itemOf(file, other)))];
  });
}

/** `room` with a place from the file for each of these models that the room itself has none for */
export function withPieces(room: SiteLayout, file: SiteLayout, models: Iterable<string | null>, companions: Companions = {}): SiteLayout {
  const known = new Set(room.items.map((i) => i.model));
  const own = new Set(room.items.map((i) => i.part));
  const whole = { ...file, items: [...room.items, ...file.items.filter((i) => !own.has(i.part))] };
  const wanted = piecesFor(
    file,
    [...models].filter((m) => m && !known.has(m)),
    companions
  );
  const added = wanted.flatMap((part) => itemOf(whole, part) ?? []).map((item) => inRoom(whole, item));

  return { ...room, items: [...room.items, ...added] };
}
