/**
 * @file group - Moving, deleting and copying several parts as one edit
 * @description What stands on a chosen part goes with it, so it is never moved twice.
 */

import { bring, canPlace, type Edit, freshKey, removeItem, removeUnit, standingOn, withUnits } from './edit';
import { lampsAfterFittings } from './lamps';
import { add, turned, turnOf } from './pose';
import { explain } from './problems';
import type { CableLink, CableRoute, PartKey, PartsCatalog, PlacedItem, PortRef, RackUnit, SiteLayout, Vec3 } from './site-layout';
import { findPart, heightOf, partTransform, splitRef } from './transform';

/** Refused with a sentence for the screen */
export type Said<T = unknown> = ({ readonly ok: true; readonly layout: SiteLayout } & T) | { readonly ok: false; readonly why: string };
const no = (why: string) => ({ ok: false as const, why });

/** Tenths of a millimeter and of a thousandth of a degree, so that a step there and back leaves the number as it was */
const round = (n: number): number => Math.round(n * 1e4) / 1e4 + 0;
const rounded = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The chosen parts together with everything that stands on them */
export function withStanding(layout: SiteLayout, parts: Iterable<PartKey>): Set<PartKey> {
  const all = new Set<PartKey>();
  for (const part of parts) {
    all.add(part);
    for (const item of standingOn(layout, part)) {
      all.add(item.part);
    }
  }

  return all;
}

type Placed = { readonly unit: RackUnit; readonly rack: string };

/** The parts that have to be moved themselves: the others stand on one of them */
function movers(layout: SiteLayout, parts: Iterable<PartKey>): { readonly units: readonly Placed[]; readonly items: readonly PlacedItem[] } {
  const chosen = new Set(parts);
  const carried = new Set([...chosen].flatMap((part) => standingOn(layout, part).map((i) => i.part)));
  const isMover = ({ part }: { readonly part: PartKey }): boolean => chosen.has(part) && !carried.has(part);

  return {
    units: layout.racks.flatMap((r) => r.units.filter(isMover).map((unit) => ({ unit, rack: r.id }))),
    items: layout.items.filter(isMover),
  };
}

const MIXED = 'Rack units and other things cannot be moved together. Select only one of the two.';
const isRack = (layout: SiteLayout, on: string | undefined): boolean => layout.racks.some((r) => r.id === on);

/** Which of the two ways of moving fits what is chosen */
export function kindOfGroup(layout: SiteLayout, parts: Iterable<PartKey>): 'units' | 'items' | { readonly why: string } {
  const { units, items } = movers(layout, parts);
  if (units.length > 0 && items.length > 0) {
    return { why: MIXED };
  }
  if (units.length > 0) {
    return 'units';
  }

  return items.length > 0 ? 'items' : { why: 'Nothing is selected.' };
}

/** Puts units where there is room for all of them, as they lie to each other */
function putUnits(lifted: SiteLayout, catalog: PartsCatalog, units: readonly Placed[], where: string): Said {
  let layout = lifted;
  for (const { unit, rack } of units) {
    const fit = canPlace(layout, catalog, unit.model, { rack, u: unit.u });
    const label = layout.racks.find((r) => r.id === rack)?.label ?? rack;
    if (fit.fit === 'refused') {
      return no(fit.reason.code === 'outside-rack' ? `${where}: ${unit.part} would stick out of ${label}.` : `${where}: ${explain(fit.reason)}.`);
    }
    if (fit.fit === 'replaces') {
      return no(`${where}: ${fit.parts.join(' and ')} is in the way at U${unit.u + 1} of ${label}.`);
    }
    layout = withUnits(layout, rack, (there) => [...there, unit]);
  }

  return { ok: true, layout };
}

/** Moves units up or down together; `rack` moves them to another rack, when they come from one */
export function moveUnits(layout: SiteLayout, catalog: PartsCatalog, parts: Iterable<PartKey>, by: number, rack?: string): Said {
  const kind = kindOfGroup(layout, parts);
  if (kind !== 'units') {
    return no(typeof kind === 'string' ? 'These do not go in a rack.' : kind.why);
  }
  const { units } = movers(layout, parts);
  const to = rack === undefined || units.every((n) => n.rack === rack) ? undefined : rack;
  if (to !== undefined && units.some((n) => n.rack !== units[0].rack)) {
    return no('Units of several racks can only be moved up and down.');
  }
  if (to === undefined && by === 0) {
    return { ok: true, layout };
  }
  const lifted = units.reduce((l, n) => withUnits(l, n.rack, (there) => there.filter((o) => o !== n.unit)), layout);
  const put = putUnits(
    lifted,
    catalog,
    units.map((n) => ({ unit: { ...n.unit, u: n.unit.u + by }, rack: to ?? n.rack })),
    'Not moved'
  );
  const room = layout.racks.find((r) => r.id === to)?.room;
  if (!put.ok || room === undefined) {
    return put;
  }

  return { ok: true, layout: units.reduce((l, n) => bring(l, n.unit.part, room), put.layout) };
}

export interface GroupMove {
  /** Meters, along the axes of the station */
  readonly by?: Vec3;
  /** Degrees about the vertical, around the middle of the group */
  readonly turn?: number;
}

/** Moves and turns things that are not rack units, as if they were one */
export function moveItems(layout: SiteLayout, catalog: PartsCatalog, parts: Iterable<PartKey>, { by = [0, 0, 0], turn = 0 }: GroupMove): Said {
  const kind = kindOfGroup(layout, parts);
  if (kind !== 'items') {
    return no(typeof kind === 'string' ? 'Rack units move up and down in their rack and cannot be turned.' : kind.why);
  }
  const { items } = movers(layout, parts);
  const fixed = items.find((i) => isRack(layout, i.on));
  if (fixed) {
    return no(`${fixed.part} is part of a rack. Select only things that stand in the room.`);
  }
  const frames = items.map((item) => {
    const room = layout.rooms.find((r) => r.id === item.room);
    const out = turnOf([0, room?.turn ?? 0, 0]);
    const place = partTransform(layout, catalog, item.part);
    const base = item.on === undefined ? undefined : partTransform(layout, catalog, item.on);
    const at = place.ok ? add(turned(out, place.at), room?.at ?? [0, 0, 0]) : undefined;
    // A turn transposed is the turn back
    const back = (v: Vec3): Vec3 => {
      const inRoom = transposed(out, v);

      return base?.ok ? transposed(base.turn, inRoom) : inRoom;
    };

    return { item, at, back };
  });
  const places = frames.flatMap((f) => (f.at ? [f.at] : []));
  if (places.length < frames.length) {
    return no('Not moved: a part has no place.');
  }
  const middle = [0, 1, 2].map((k) => (Math.min(...places.map((p) => p[k])) + Math.max(...places.map((p) => p[k]))) / 2) as unknown as Vec3;
  const swing = turnOf([0, turn, 0]);
  const moved = new Map(
    frames.map(({ item, at, back }) => {
      const arm = add(at as Vec3, [-middle[0], -middle[1], -middle[2]]);
      const swung = turn === 0 ? ([0, 0, 0] as Vec3) : add(turned(swing, arm), [-arm[0], -arm[1], -arm[2]]);
      const rot: Vec3 = turn === 0 ? item.rot : [item.rot[0], round((item.rot[1] + turn + 360) % 360), item.rot[2]];

      return [item.part, { ...item, at: rounded(add(item.at, back(add(by, swung)))), rot }];
    })
  );

  return { ok: true, layout: lampsAfterFittings(layout, { ...layout, items: layout.items.map((i) => moved.get(i.part) ?? i) }) };
}

const transposed = (turn: readonly [Vec3, Vec3, Vec3], v: Vec3): Vec3 => [0, 1, 2].map((k) => turn[0][k] * v[0] + turn[1][k] * v[1] + turn[2][k] * v[2]) as unknown as Vec3;

/** Takes out the parts with what stands on them and all their cables */
export function removeGroup(layout: SiteLayout, catalog: PartsCatalog, parts: Iterable<PartKey>): Edit<{ readonly parts: number; readonly cables: number }> {
  const all = withStanding(layout, parts);
  let next = layout;
  for (const part of all) {
    const found = findPart(next, part);
    if (!found) {
      continue;
    }
    const done = 'unit' in found ? removeUnit(next, catalog, part) : removeItem(next, catalog, part);
    if (done.ok === false) {
      return done;
    }
    next = done.layout;
  }

  return { ok: true, layout: next, parts: all.size, cables: layout.cables.length - next.cables.length };
}

/** Copied parts: enough to put them into another station */
export interface Clip {
  readonly station: string;
  readonly units: readonly RackUnit[];
  /** Those that stand on a copied part keep its name in `on` */
  readonly items: readonly PlacedItem[];
  readonly cables: readonly CableLink[];
  readonly routes: readonly CableRoute[];
  /** The models of the parts outside the group that something in it stands on */
  readonly bases: Readonly<Record<PartKey, string>>;
}

export type Copied = { readonly ok: true; readonly clip: Clip } | { readonly ok: false; readonly why: string };

/** Copies the parts, what stands on them, the cables with both ends on them and the cable routes that belong to them */
export function copyGroup(layout: SiteLayout, parts: Iterable<PartKey>): Copied {
  const chosen = [...parts];
  const { units, items } = movers(layout, chosen);
  if (units.length + items.length === 0) {
    return no('Nothing is selected.');
  }
  if (new Set(units.map((n) => n.rack)).size > 1) {
    return no('Not copied: these units are in several racks. Copy those of one rack at a time.');
  }
  const free = items.filter((i) => i.on === undefined);
  if (new Set(free.map((i) => i.room)).size > 1) {
    return no('Not copied: these things are in several rooms. Copy those of one room at a time.');
  }
  const fixed = items.find((i) => isRack(layout, i.on));
  if (fixed) {
    return no(`Not copied: ${fixed.part} is part of a rack.`);
  }
  const all = withStanding(layout, chosen);
  const isIn = (ref: string): boolean => all.has(splitRef(ref as PortRef).part);
  const bases = items.flatMap((i) => {
    const base = i.on === undefined ? undefined : findPart(layout, i.on);

    return base && i.on !== undefined ? [[i.on, 'unit' in base ? base.unit.model : base.item.model]] : [];
  });

  return {
    ok: true,
    clip: {
      station: layout.station,
      units: units.map((n) => n.unit),
      items: layout.items.filter((i) => all.has(i.part)),
      cables: layout.cables.filter((c) => isIn(c.from) && isIn(c.to)),
      routes: layout.routes.filter((r) => r.on !== undefined && all.has(r.on)),
      bases: Object.fromEntries(bases),
    },
  };
}

export interface PasteTo {
  /** Where the first free thing goes, in the room, meters. Its height stays as it was. */
  readonly room: string;
  readonly at: readonly [x: number, z: number];
  readonly rack: string;
  /** Models that this station has a drawing for */
  readonly models: ReadonlySet<string>;
}

const BESIDE = 0.1;
const freshId = (taken: ReadonlySet<string>, id: string): string => {
  const stem = id.replace(/-copy(?:-\d+)?$/u, '');
  let [name, n] = [`${stem}-copy`, 1];
  while (taken.has(name)) {
    n++;
    name = `${stem}-copy-${n}`;
  }

  return name;
};

/** Puts a copy into this station under new names. `parts` are the new ones that do not stand on another new one. */
export function pasteGroup(layout: SiteLayout, catalog: PartsCatalog, clip: Clip, to: PasteTo): Said<{ readonly parts: readonly PartKey[]; readonly cables: number }> {
  const unusable = [...clip.units, ...clip.items].filter((p) => !Object.hasOwn(catalog, p.model) || !to.models.has(p.model));
  if (unusable.length > 0) {
    return no(`Not pasted: ${layout.station} has no drawing of ${[...new Set(unusable.map((p) => p.model))].join(', ')}.`);
  }
  const inside = new Set([...clip.units, ...clip.items].map((p) => p.part));
  for (const item of clip.items.filter((i) => i.on !== undefined && !inside.has(i.on))) {
    const base = findPart(layout, item.on as PartKey);
    if (!base || ('unit' in base ? base.unit.model : base.item.model) !== clip.bases[item.on as PartKey]) {
      return no(`Not pasted: ${item.part} stands on ${item.on}, which is not in ${layout.station}. Copy that with it.`);
    }
  }

  const names = new Map<PartKey, PartKey>();
  let next = layout;
  if (clip.units.length > 0) {
    const rack = layout.racks.find((r) => r.id === to.rack);
    if (!rack) {
      return no(`Not pasted: there is no rack ${to.rack}.`);
    }
    const low = Math.min(...clip.units.map((n) => n.u));
    const fits = Array.from({ length: rack.height }, (_, u) => u).find((u) =>
      clip.units.every((n) => canPlace(layout, catalog, n.model, { rack: rack.id, u: n.u - low + u }).fit === 'free')
    );
    if (fits === undefined) {
      const high = Math.max(...clip.units.map((n) => n.u + (heightOf(catalog, n.model) ?? 1)));

      return no(`Not pasted: ${rack.label} has no free space of ${high - low} U for ${plural(clip.units.length, 'unit')}.`);
    }
    for (const { part: old, ...unit } of clip.units) {
      const part = freshKey(next, unit.model);
      names.set(old, part);
      next = withUnits(next, rack.id, (there) => [...there, { ...unit, part, u: unit.u - low + fits }]);
    }
  }

  const [anchor] = clip.items.filter((i) => i.on === undefined);
  for (const { part: old, baked: _baked, on, spare, ...item } of clip.items) {
    const part = freshKey(next, item.model);
    names.set(old, part);
    const isOnOld = on !== undefined && !inside.has(on);
    const at: Vec3 =
      on === undefined
        ? rounded([item.at[0] - anchor.at[0] + to.at[0], item.at[1], item.at[2] - anchor.at[2] + to.at[1]])
        : isOnOld
          ? rounded(add(item.at, [BESIDE, 0, BESIDE]))
          : item.at;
    const isSpare = spare !== undefined && Object.hasOwn(layout.outside, spare);
    next = { ...next, items: [...next.items, { ...item, part, room: to.room, at, ...(on === undefined ? {} : { on }), ...(isSpare ? { spare } : {}) }] };
  }
  const own = new Set(names.values());
  const roomOf = (part: PartKey): string => {
    const place = partTransform(next, catalog, part);

    return place.ok ? place.room : to.room;
  };
  const renamed = (ref: PortRef): PortRef => {
    const { part } = splitRef(ref);

    return `${names.get(part) ?? part}${ref.slice(part.length)}` as PortRef;
  };
  // Those on a copied part first get its new name, then the room that it is in
  next = { ...next, items: next.items.map((i) => (own.has(i.part) && i.on !== undefined ? { ...i, on: names.get(i.on) ?? i.on } : i)) };
  next = { ...next, items: next.items.map((i) => (own.has(i.part) && i.on !== undefined ? { ...i, room: roomOf(i.part) } : i)) };

  const ids = new Set(layout.routes.map((r) => r.id));
  const routes = new Map<string, string>();
  for (const { id } of clip.routes) {
    const name = freshId(ids, id);
    ids.add(name);
    routes.set(id, name);
  }
  const copiedRoutes = clip.routes.map((r): CableRoute => {
    const on = names.get(r.on as PartKey) as PartKey;
    const joins = r.joins?.flatMap((id) => routes.get(id) ?? (clip.station === layout.station && layout.routes.some((o) => o.id === id) ? id : []));

    return {
      ...r,
      id: routes.get(r.id) as string,
      on,
      room: roomOf(on),
      ...(joins ? { joins } : {}),
      ...(r.ports ? { ports: r.ports.filter((p) => names.has(splitRef(p).part)).map(renamed) } : {}),
    };
  });

  const taken = new Set(layout.cables.map((c) => c.id));
  let n = 1;
  const cables = clip.cables.map(({ via: _via, ...cable }): CableLink => {
    while (taken.has(`link-${n}`)) {
      n++;
    }
    taken.add(`link-${n}`);

    return { ...cable, id: `link-${n}`, from: renamed(cable.from), to: renamed(cable.to) };
  });
  const tops = [...clip.units, ...clip.items.filter((i) => i.on === undefined || !inside.has(i.on))].map((p) => names.get(p.part) as PartKey);

  return { ok: true, parts: tops, cables: cables.length, layout: { ...next, routes: [...next.routes, ...copiedRoutes], cables: [...next.cables, ...cables] } };
}
