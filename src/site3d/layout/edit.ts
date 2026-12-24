import { type Problem, type Refusal, refuse } from './problems';
import { withoutRoutes } from './routes';
import type { CableLink, CableRoute, PartKey, PartsCatalog, PlacedItem, RackPlan, RackUnit, SiteLayout, Vec3 } from './site-layout';
import { findPart, heightOf, portType, splitRef } from './transform';
import { cableTrouble } from './validate';

/** Every edit leaves the layout it was given as it was. A valid layout stays valid. */
export type Edit<T = unknown> = ({ readonly ok: true; readonly layout: SiteLayout } & T) | Refusal;

/** What would happen to a unit let go at a slot */
export type SlotFit =
  | { readonly fit: 'free' }
  /** Units stand there. The editor may offer to swap or remove them. */
  | { readonly fit: 'replaces'; readonly parts: readonly PartKey[] }
  | { readonly fit: 'refused'; readonly reason: Problem };

export interface Slot {
  readonly rack: string;
  readonly u: number;
}

export const withUnits = (layout: SiteLayout, rackId: string, change: (units: readonly RackUnit[]) => readonly RackUnit[]): SiteLayout => ({
  ...layout,
  racks: layout.racks.map((r) => (r.id === rackId ? { ...r, units: change(r.units) } : r)),
});

/** Whatever stands on a part, directly or not */
export function standingOn(layout: SiteLayout, base: string): PlacedItem[] {
  const found: PlacedItem[] = [];
  const bases = [base];
  for (const on of bases) {
    for (const item of layout.items) {
      if (item.on !== on || found.includes(item)) continue;
      found.push(item);
      bases.push(item.part);
    }
  }

  return found;
}

/** Takes what stands on a part along to its new room */
export function bring(layout: SiteLayout, base: string, room: string): SiteLayout {
  const along = new Set(standingOn(layout, base).filter((i) => i.room !== room));

  const parts = new Set([base, ...standingOn(layout, base).map((i) => i.part)]);
  const isAlong = (r: CableRoute): boolean => r.on !== undefined && parts.has(r.on) && r.room !== room;
  const routes = layout.routes.some(isAlong) ? layout.routes.map((r) => (isAlong(r) ? { ...r, room } : r)) : layout.routes;

  return along.size === 0 && routes === layout.routes ? layout : { ...layout, routes, items: layout.items.map((i) => (along.has(i) ? { ...i, room } : i)) };
}

/** The trouble with cables that an edit brought, not what was wrong before it */
export function newTrouble(before: SiteLayout, after: SiteLayout, catalog: PartsCatalog): Problem[] {
  const known = new Set(cableTrouble(before, catalog).map((p) => JSON.stringify(p)));

  return cableTrouble(after, catalog).filter((p) => !known.has(JSON.stringify(p)));
}

/** `moving` is a unit whose own slot counts as free */
export function canPlace(layout: SiteLayout, catalog: PartsCatalog, model: string, { rack: rackId, u }: Slot, moving?: PartKey): SlotFit {
  const no = ({ reason }: Refusal): SlotFit => ({ fit: 'refused', reason });
  const rack = layout.racks.find((r) => r.id === rackId);
  if (!rack) return no(refuse('unknown-rack', rackId));
  if (!Object.hasOwn(catalog, model)) return no(refuse('unknown-model', model));
  const height = heightOf(catalog, model);
  if (height === undefined) return no(refuse('not-a-rack-unit', model));
  if (!Number.isInteger(u) || u < 0 || u + height > rack.height) return no(refuse('outside-rack', moving ?? model, { where: rackId }));
  const parts = rack.units.filter((o) => o.part !== moving && o.u < u + height && u < o.u + (heightOf(catalog, o.model) ?? 1)).map((o) => o.part);

  return parts.length > 0 ? { fit: 'replaces', parts } : { fit: 'free' };
}

/** The lowest rack unit of every place where the model fits without moving anything */
export function freeSlots(layout: SiteLayout, catalog: PartsCatalog, rackId: string, model: string, moving?: PartKey): number[] {
  const rack = layout.racks.find((r) => r.id === rackId);

  return rack ? Array.from({ length: rack.height }, (_, u) => u).filter((u) => canPlace(layout, catalog, model, { rack: rackId, u }, moving).fit === 'free') : [];
}

const refusalOf = (fit: SlotFit, subject: string, rack: string): Refusal | null => {
  if (fit.fit === 'free') return null;

  return fit.fit === 'refused' ? { ok: false, reason: fit.reason } : refuse('overlap', subject, { where: rack, parts: fit.parts });
};

function unitOf(layout: SiteLayout, part: PartKey): { ok: true; rack: RackPlan; unit: RackUnit } | Refusal {
  const found = findPart(layout, part);
  if (!found) return refuse('unknown-part', part);

  return 'unit' in found ? { ok: true, ...found } : refuse('not-a-rack-unit', part);
}

/** Within a rack or to another one. Its cables and whatever stands on it stay with it. */
export function moveUnit(layout: SiteLayout, catalog: PartsCatalog, part: PartKey, to: Slot): Edit {
  const found = unitOf(layout, part);
  if (found.ok === false) return found;
  const { rack, unit } = found;
  const refusal = refusalOf(canPlace(layout, catalog, unit.model, to, part), part, to.rack);
  if (refusal) return refusal;
  if (rack.id === to.rack && unit.u === to.u) return { ok: true, layout };
  const moved = { ...unit, u: to.u };
  if (rack.id === to.rack) return { ok: true, layout: withUnits(layout, rack.id, (units) => units.map((o) => (o === unit ? moved : o))) };
  const without = withUnits(layout, rack.id, (units) => units.filter((o) => o !== unit));
  const room = layout.racks.find((r) => r.id === to.rack)?.room ?? rack.room;

  return {
    ok: true,
    layout: bring(
      withUnits(without, to.rack, (units) => [...units, moved]),
      part,
      room
    ),
  };
}

/**
 * Two units trade places. Neighbors of different heights share out the space they fill together. Each keeps its cables,
 * so `trouble` is empty unless the swap made a cable wrong.
 */
export function swapUnits(layout: SiteLayout, catalog: PartsCatalog, a: PartKey, b: PartKey): Edit<{ readonly trouble: readonly Problem[] }> {
  const [one, two] = [unitOf(layout, a), unitOf(layout, b)];
  if (one.ok === false) return one;
  if (two.ok === false) return two;
  if (a === b) return { ok: true, layout, trouble: [] };
  const [low, high] = one.unit.u <= two.unit.u ? [one, two] : [two, one];
  const [lowHeight, highHeight] = [low, high].map((x) => heightOf(catalog, x.unit.model) ?? 1);
  const areNeighbors = low.rack.id === high.rack.id && low.unit.u + lowHeight === high.unit.u;
  const highTo: Slot = { rack: low.rack.id, u: low.unit.u };
  const lowTo: Slot = { rack: high.rack.id, u: areNeighbors ? low.unit.u + highHeight : high.unit.u };

  const lifted = layout.racks.reduce((l, r) => withUnits(l, r.id, (units) => units.filter((o) => o !== low.unit && o !== high.unit)), layout);
  const put = (l: SiteLayout, { unit }: typeof low, to: Slot): Edit =>
    refusalOf(canPlace(l, catalog, unit.model, to), unit.part, to.rack) ?? { ok: true, layout: withUnits(l, to.rack, (units) => [...units, { ...unit, u: to.u }]) };
  const first = put(lifted, high, highTo);
  if (first.ok === false) return first;
  const second = put(first.layout, low, lowTo);
  if (second.ok === false) return second;

  const swapped = bring(bring(second.layout, high.unit.part, low.rack.room), low.unit.part, high.rack.room);

  return { ok: true, layout: swapped, trouble: newTrouble(layout, swapped, catalog) };
}

/** A name for one more of a model: `acu` for the first, then `acu.2`, `acu.3` */
export function freshKey(layout: SiteLayout, model: string): PartKey {
  const units = layout.racks.flatMap((r) => r.units);
  const parts = [...units, ...layout.items];
  const taken = new Set([...layout.rooms.map((r) => r.shell), ...layout.racks.map((r) => r.id), ...parts.map((p) => p.part)]);
  if (!taken.has(model) && !parts.some((p) => p.model === model)) return model;
  let n = 2;
  while (taken.has(`${model}.${n}`)) n++;

  return `${model}.${n}`;
}

export function addUnit(
  layout: SiteLayout,
  catalog: PartsCatalog,
  model: string,
  to: Slot,
  color?: string
): Edit<{ readonly part: PartKey; readonly trouble: readonly Problem[] }> {
  const refusal = refusalOf(canPlace(layout, catalog, model, to), model, to.rack);
  if (refusal) return refusal;
  const part = freshKey(layout, model);

  const added = withUnits(layout, to.rack, (units) => [...units, { part, model, u: to.u, ...(color === undefined ? {} : { color }) }]);

  return { ok: true, part, layout: added, trouble: newTrouble(layout, added, catalog) };
}

/**
 * Puts another model where a unit is. A cable stays when the new unit has a connector of the same label that takes it;
 * the others are taken off and listed with the reason.
 */
export function replaceUnit(
  layout: SiteLayout,
  catalog: PartsCatalog,
  old: PartKey,
  model: string
): Edit<{ readonly part: PartKey; readonly cables: readonly CableLink[]; readonly trouble: readonly Problem[] }> {
  const found = unitOf(layout, old);
  if (found.ok === false) return found;
  const refusal = refusalOf(canPlace(layout, catalog, model, { rack: found.rack.id, u: found.unit.u }, old), model, found.rack.id);
  if (refusal) return refusal;
  const part = freshKey(layout, model);
  const renamed = (ref: string): string => (splitRef(ref).part === old ? `${part}${ref.slice(old.length)}` : ref);
  const placed: SiteLayout = {
    ...withUnits(layout, found.rack.id, (units) => units.map((o) => (o === found.unit ? { part, model, u: o.u } : o))),
    items: layout.items.map((i) => (i.on === old ? { ...i, on: part } : i)),
    routes: layout.routes.map((r) => (r.on === old ? { ...r, on: part } : r)),
    spots: layout.spots.map((s) => (s.part === old ? { ...s, part } : s)),
    cables: layout.cables.map((c) => ({ ...c, from: renamed(c.from), to: renamed(c.to) })),
  };
  const isMissing = (ref: string): boolean => splitRef(ref).part === part && !portType(placed, catalog, ref);
  const off = new Set(placed.cables.filter((c) => isMissing(c.from) || isMissing(c.to)).map((c) => c.id));
  const trouble: Problem[] = [...off].map((id) => ({
    code: 'missing-port',
    subject: [placed.cables.find((c) => c.id === id)].flatMap((c) => [c.from, c.to]).find(isMissing),
    where: id,
  }));
  const isKnown = new Set(cableTrouble(layout, catalog).map((p) => p.subject));
  for (const p of cableTrouble(placed, catalog)) {
    if (p.code !== 'does-not-connect' || isKnown.has(p.subject)) continue;
    off.add(p.subject);
    trouble.push(p);
  }

  return { ok: true, part, trouble, cables: layout.cables.filter((c) => off.has(c.id)), layout: { ...placed, cables: placed.cables.filter((c) => !off.has(c.id)) } };
}

const linksOf = (layout: SiteLayout, parts: ReadonlySet<PartKey>): CableLink[] => layout.cables.filter((c) => [c.from, c.to].some((end) => parts.has(splitRef(end).part)));

/** Every cable with an end on the part */
export const cablesOf = (layout: SiteLayout, part: PartKey): CableLink[] => linksOf(layout, new Set([part]));

/** Takes out a unit with whatever stands on it, and lists the things, the cables and the routes that went with it */
export function removeUnit(
  layout: SiteLayout,
  part: PartKey
): Edit<{ readonly items: readonly PlacedItem[]; readonly cables: readonly CableLink[]; readonly routes: readonly CableRoute[] }> {
  const found = unitOf(layout, part);
  if (found.ok === false) return found;
  const items = standingOn(layout, part);
  const gone = new Set([part, ...items.map((i) => i.part)]);
  const cables = linksOf(layout, gone);
  const routes = layout.routes.filter((r) => r.on !== undefined && gone.has(r.on));
  const without = withUnits(withoutRoutes(layout, new Set(routes.map((r) => r.id))), found.rack.id, (units) => units.filter((o) => o !== found.unit));

  return {
    ok: true,
    items,
    cables,
    routes,
    layout: {
      ...without,
      items: layout.items.filter((i) => !gone.has(i.part)),
      cables: layout.cables.filter((c) => !cables.includes(c)),
      spots: layout.spots.map(({ part: subject, ...spot }) => (subject === undefined || gone.has(subject) ? spot : { ...spot, part: subject })),
    },
  };
}

export interface ItemMove {
  readonly at?: Vec3;
  readonly rot?: Vec3;
  /** A part or rack to measure from; null stands it free in its room. `at` and `rot` are then measured from there. */
  readonly on?: string | null;
  /** Only for a thing that stands free */
  readonly room?: string;
}

/** Moves a thing that is not a rack unit. Its cables and whatever stands on it stay with it. */
export function moveItem(layout: SiteLayout, part: PartKey, move: ItemMove): Edit {
  const found = findPart(layout, part);
  if (!found || 'unit' in found) return refuse('unknown-part', part);
  const { on: oldOn, ...rest } = found.item;
  for (const name of ['at', 'rot'] as const) if (move[name]?.some((n) => !Number.isFinite(n))) return refuse('bad-shape', `${part}.${name}`, { where: 'three numbers' });
  const on = move.on === undefined ? oldOn : (move.on ?? undefined);
  let room = move.room ?? rest.room;
  if (on !== undefined) {
    if (on === part || standingOn(layout, part).some((i) => i.part === on)) return refuse('loop', part);
    const base = findPart(layout, on);
    const baseRoom = layout.racks.find((r) => r.id === on)?.room ?? (base && ('unit' in base ? base.rack.room : base.item.room));
    if (baseRoom === undefined) return refuse('unknown-part', on);
    if (move.room !== undefined && move.room !== baseRoom) return refuse('wrong-room', part, { where: on });
    room = baseRoom;
  } else if (!layout.rooms.some((r) => r.id === room)) return refuse('unknown-room', room, { where: part });
  const item: PlacedItem = { ...rest, room, ...(on === undefined ? {} : { on }), at: move.at ?? rest.at, rot: move.rot ?? rest.rot };

  return { ok: true, layout: bring({ ...layout, items: layout.items.map((i) => (i === found.item ? item : i)) }, part, room) };
}

/** Stands a new thing that is not a rack unit on the floor or a surface of a room */
export function addItem(layout: SiteLayout, catalog: PartsCatalog, model: string, room: string, at: Vec3): Edit<{ readonly part: PartKey }> {
  if (!Object.hasOwn(catalog, model)) return refuse('unknown-model', model);
  if (!layout.rooms.some((r) => r.id === room)) return refuse('unknown-room', room, { where: model });
  const part = freshKey(layout, model);

  return { ok: true, part, layout: { ...layout, items: [...layout.items, { part, model, room, at, rot: [0, 0, 0] }] } };
}

/** Takes out a thing with whatever stands on it, and the cables and routes that went with it */
export function removeItem(layout: SiteLayout, part: PartKey): Edit<{ readonly cables: readonly CableLink[] }> {
  const found = findPart(layout, part);
  if (!found || 'unit' in found) return refuse('unknown-part', part);
  const gone = new Set([part, ...standingOn(layout, part).map((i) => i.part)]);
  const cables = linksOf(layout, gone);
  const routes = new Set(layout.routes.filter((r) => r.on !== undefined && gone.has(r.on)).map((r) => r.id));
  const without = routes.size > 0 ? withoutRoutes(layout, routes) : layout;

  return {
    ok: true,
    cables,
    layout: {
      ...without,
      items: layout.items.filter((i) => !gone.has(i.part)),
      cables: layout.cables.filter((c) => !cables.includes(c)),
      spots: layout.spots.map(({ part: subject, ...spot }) => (subject === undefined || gone.has(subject) ? spot : { ...spot, part: subject })),
    },
  };
}

/** Another model for a thing, in the same place and under the same name. Cables it has no connector for come off. */
export function replaceItem(layout: SiteLayout, catalog: PartsCatalog, part: PartKey, model: string): Edit<{ readonly cables: readonly CableLink[] }> {
  const found = findPart(layout, part);
  if (!found || 'unit' in found) return refuse('unknown-part', part);
  if (!Object.hasOwn(catalog, model)) return refuse('unknown-model', model);
  const placed: SiteLayout = { ...layout, items: layout.items.map((i) => (i === found.item ? { ...i, model } : i)) };
  const isKnown = new Set(cableTrouble(layout, catalog).map((p) => p.subject));
  const off = new Set(cableTrouble(placed, catalog).flatMap((p) => (p.code === 'does-not-connect' && !isKnown.has(p.subject) ? [p.subject] : [])));
  for (const c of linksOf(placed, new Set([part]))) if ([c.from, c.to].some((end) => splitRef(end).part === part && !portType(placed, catalog, end))) off.add(c.id);

  return { ok: true, cables: layout.cables.filter((c) => off.has(c.id)), layout: { ...placed, cables: placed.cables.filter((c) => !off.has(c.id)) } };
}
