/**
 * @file spots - The camera spots of a layout and their edits
 * @description A spot for a part goes with the part: `shape.written` keeps where the part stood when the spot was
 * written. Every edit takes and gives the place where the spot is seen now, and stores what that means there.
 */
import type { Edit } from './edit';
import { add } from './pose';
import { refuse } from './problems';
import type { PartKey, PartsCatalog, RoomShape, SiteLayout, Spot, Vec3 } from './site-layout';
import { partTransform, roomToStation } from './transform';

type Written = RoomShape['written'];

const ZERO: Vec3 = [0, 0, 0];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const tidy = (at: Vec3): Vec3 => at.map((n) => Math.round(n * 1e4) / 1e4 + 0) as unknown as Vec3;

function partAt(layout: SiteLayout, catalog: PartsCatalog, part: PartKey): Vec3 | undefined {
  const placed = partTransform(layout, catalog, part);

  return placed.ok ? roomToStation(layout, placed.room, placed)?.at : undefined;
}

/** How far the part of a spot has moved since the spot was written */
function movedBy(layout: SiteLayout, catalog: PartsCatalog, part: PartKey | undefined, written: Written): Vec3 {
  const from = part === undefined ? undefined : written[part];
  const to = part === undefined ? undefined : partAt(layout, catalog, part);
  if (!from || !to) return ZERO;
  const by = minus(to, from);

  // Less than a hundredth of a millimeter is arithmetic, not a move
  return Math.hypot(...by) < 1e-5 ? ZERO : by;
}

/** A place in front of a part goes with the part. `written` is where each part stood when its spots were written. */
export function spotsWith(layout: SiteLayout, catalog: PartsCatalog, spots: readonly Spot[], written: Written): Spot[] {
  return spots.map((spot) => {
    const by = movedBy(layout, catalog, spot.part, written);

    return by === ZERO ? spot : { ...spot, eye: add(spot.eye, by), look: add(spot.look, by) };
  });
}

/** The spots of a layout where they are now */
export const spotsOf = (layout: SiteLayout, catalog: PartsCatalog): Spot[] => spotsWith(layout, catalog, layout.spots, layout.shape?.written ?? {});

/** The room that a place is in: the operations room is west of the wall between them */
const roomAt = (layout: SiteLayout, [x]: Vec3): string =>
  layout.shape && x < layout.shape.door.x ? 'operations' : (layout.rooms.find((r) => r.id === 'equipment') ?? layout.rooms[0]).id;

const isTooClose = (eye: Vec3, look: Vec3): boolean => Math.hypot(...minus(eye, look)) < 0.02;

/** A new spot, with a free id made from its name. With a `part`, the spot goes with that part. */
export function addSpot(layout: SiteLayout, catalog: PartsCatalog, { name, eye, look, part }: Pick<Spot, 'name' | 'eye' | 'look' | 'part'>): Edit<{ readonly id: string }> {
  if (name.trim() === '') return refuse('bad-spot', 'spot', { why: 'A camera spot needs a name' });
  if (isTooClose(eye, look)) return refuse('bad-spot', name, { why: 'A camera spot must look at a point away from itself' });
  const at = part === undefined ? undefined : partAt(layout, catalog, part);
  if (part !== undefined && !at) return refuse('unknown-part', part);
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-|-$/gu, '') || 'spot';
  let id = base;
  for (let n = 2; layout.spots.some((s) => s.id === id); n++) id = `${base}-${n}`;
  const { shape } = layout;
  const written = shape && part !== undefined && at && !shape.written[part] ? { ...shape.written, [part]: at } : shape?.written;
  const by = movedBy(layout, catalog, part, written ?? {});
  const spot: Spot = { id, room: roomAt(layout, eye), name: name.trim(), eye: tidy(minus(eye, by)), look: tidy(minus(look, by)), ...(part === undefined ? {} : { part }) };

  return { ok: true, id, layout: { ...layout, spots: [...layout.spots, spot], ...(shape && written ? { shape: { ...shape, written } } : {}) } };
}

/** Moves, aims or renames a spot. The places are where it is seen from now. */
export function changeSpot(layout: SiteLayout, catalog: PartsCatalog, id: string, change: Partial<Pick<Spot, 'name' | 'eye' | 'look'>>): Edit {
  const old = layout.spots.find((s) => s.id === id);
  if (!old) return refuse('unknown-spot', id);
  const by = movedBy(layout, catalog, old.part, layout.shape?.written ?? {});
  const eye = change.eye ? tidy(minus(change.eye, by)) : old.eye;
  const look = change.look ? tidy(minus(change.look, by)) : old.look;
  const name = (change.name ?? old.name).trim();
  if (name === '') return refuse('bad-spot', id, { why: 'A camera spot needs a name' });
  if (isTooClose(eye, look)) return refuse('bad-spot', id, { why: 'A camera spot must look at a point away from itself' });
  const room = change.eye ? roomAt(layout, change.eye) : old.room;

  return { ok: true, layout: { ...layout, spots: layout.spots.map((s) => (s === old ? { ...s, room, name, eye, look } : s)) } };
}

/** Another id, for a spot that nothing refers to. `use` says what does. */
export function renameSpotId(layout: SiteLayout, id: string, to: string, use: string | undefined): Edit {
  if (!layout.spots.some((s) => s.id === id)) return refuse('unknown-spot', id);
  if (use !== undefined) return refuse('spot-in-use', id, { why: use });
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(to)) return refuse('bad-spot', id, { why: 'The id of a camera spot has small letters, numbers and single hyphens' });
  if (to !== id && layout.spots.some((s) => s.id === to)) return refuse('duplicate-id', to, { where: 'spots' });
  const { shape } = layout;
  const hangs = shape && Object.fromEntries(Object.entries(shape.hangs).map(([spot, at]) => [spot === id ? to : spot, at]));

  return { ok: true, layout: { ...layout, spots: layout.spots.map((s) => (s.id === id ? { ...s, id: to } : s)), ...(shape && hangs ? { shape: { ...shape, hangs } } : {}) } };
}

export function removeSpot(layout: SiteLayout, id: string, use: string | undefined): Edit {
  if (!layout.spots.some((s) => s.id === id)) return refuse('unknown-spot', id);
  if (use !== undefined) return refuse('spot-in-use', id, { why: use });
  const { shape } = layout;
  const hangs = shape && Object.fromEntries(Object.entries(shape.hangs).filter(([spot]) => spot !== id));

  return { ok: true, layout: { ...layout, spots: layout.spots.filter((s) => s.id !== id), ...(shape && hangs ? { shape: { ...shape, hangs } } : {}) } };
}

/** The spots of parts that go away stay where they are seen from now */
export function withoutParts(layout: SiteLayout, catalog: PartsCatalog, gone: ReadonlySet<PartKey>): Pick<SiteLayout, 'spots' | 'shape'> {
  const { shape } = layout;
  const now = spotsOf(layout, catalog);
  const spots = layout.spots.map((s, i) => {
    if (s.part === undefined || !gone.has(s.part)) return s;
    const { part: _, ...rest } = now[i];

    return rest;
  });

  return { spots, ...(shape ? { shape: { ...shape, written: Object.fromEntries(Object.entries(shape.written).filter(([part]) => !gone.has(part))) } } : {}) };
}

/** A part that gets another name keeps its spots */
export function withRenamedPart(layout: SiteLayout, from: PartKey, to: PartKey): Pick<SiteLayout, 'spots' | 'shape'> {
  const { shape } = layout;

  return {
    spots: layout.spots.map((s) => (s.part === from ? { ...s, part: to } : s)),
    ...(shape ? { shape: { ...shape, written: Object.fromEntries(Object.entries(shape.written).map(([part, at]) => [part === from ? to : part, at])) } } : {}),
  };
}
