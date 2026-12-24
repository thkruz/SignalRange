/**
 * @file light - For which placement the light of the rooms was baked, and what no longer agrees with it
 * @description The record stands beside the layout (`vt-01-light.json`). scripts/site3d-light-baked.mts writes it after a
 * bake, and nothing else does: a layout that is saved is not a layout that is lit.
 */

import { placementOf } from '../cables/placement';
import { shellOf } from '../layout/shell-bend';
import type { PartKey, PartsCatalog, SiteLayout, Vec3 } from '../layout/site-layout';

/** Every part of the layout at the bake: its model and place as text, or nothing for a part that the light does not show */
export type LightRecord = Readonly<Record<PartKey, string>>;

/** Before the id of a room: its walls and openings, which are lit like a part */
export const SHELL = 'shell ';

/** The place of a part and which way it is turned */
const POINTS: readonly Vec3[] = [
  [0, 0, 0],
  [0.1, 0, 0],
  [0, 0.1, 0],
];
/** Tenths of a millimeter; never "-0" */
const round = (n: number): number => Math.round(n * 1e4) / 1e4 + 0;

/** Layouts are never changed in place, and the shown one is asked for again and again */
const records = new WeakMap<SiteLayout, LightRecord>();

/** Where each rack unit and each baked thing stands now */
export function lightRecord(layout: SiteLayout, catalog: PartsCatalog): LightRecord {
  const known = records.get(layout);
  if (known) return known;
  const { place } = placementOf(layout, catalog);
  const placed = (part: PartKey, model: string): string => [model, ...POINTS.map((at) => place(part, at)?.map(round).join())].join(' ');
  const { shape } = layout;
  const record = Object.fromEntries([
    // The walls, openings and lamps that the light of a room comes from
    ...(shape ? layout.rooms.map((r) => [`${SHELL}${r.id}`, JSON.stringify(shellOf(shape, r.id))]) : []),
    ...layout.racks.flatMap((r) => r.units.map((u) => [u.part, placed(u.part, u.model)])),
    ...layout.items.map((i) => [i.part, i.baked ? placed(i.part, i.model) : '']),
  ]);
  records.set(layout, record);

  return record;
}

/** The parts whose place no longer agrees with the light pictures: baked things that moved or went, and all that is new */
export function staleLight(baked: LightRecord, layout: SiteLayout, catalog: PartsCatalog): PartKey[] {
  const now = lightRecord(layout, catalog);
  const changed = Object.keys(baked).filter((part) => (now[part] ?? '') !== baked[part]);
  const added = Object.keys(now).filter((part) => baked[part] === undefined);

  return [...new Set([...changed, ...added])];
}
