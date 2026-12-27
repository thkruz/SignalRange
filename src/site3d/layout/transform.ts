import { outsidePort } from './outside-ports';
import { add, NO_TURN, type Pose, turned, turnOf, unit, within } from './pose';
import { type Refusal, refuse } from './problems';
import { bender } from './shell-bend';
import type { PartKey, PartsCatalog, PlacedItem, PortRef, PortType, RackPlan, RackUnit, SiteLayout, Vec3 } from './site-layout';

/** Rack unit, meters */
export const RACK_UNIT = 0.04445;

export type FoundPart = { readonly rack: RackPlan; readonly unit: RackUnit } | { readonly item: PlacedItem };

export interface PlacedPart extends Pose {
  readonly ok: true;
  readonly room: string;
  readonly model: string;
}

export interface PlacedPort {
  readonly ok: true;
  readonly room: string;
  readonly at: Vec3;
  /** The way a plug points out of it, unit length */
  readonly out: Vec3;
  /** An end without a connector, such as a phone on its cell network. No cable goes there. */
  readonly isWireless: boolean;
}

export const heightOf = (catalog: PartsCatalog, model: string): number | undefined => (Object.hasOwn(catalog, model) ? catalog[model].rackUnits : undefined);

export function findPart(layout: SiteLayout, part: PartKey): FoundPart | undefined {
  for (const rack of layout.racks) {
    const found = rack.units.find((u) => u.part === part);
    if (found) return { rack, unit: found };
  }
  const item = layout.items.find((i) => i.part === part);

  return item && { item };
}

export const rackPose = (rack: RackPlan): Pose => ({ at: rack.at, turn: turnOf([0, rack.turn, 0]) });

/** Splits `part:label`. The label is absent when the end is a whole part. */
export function splitRef(ref: PortRef): { part: string; label?: string } {
  const colon = ref.indexOf(':');

  return colon < 0 ? { part: ref } : { part: ref.slice(0, colon), label: ref.slice(colon + 1) };
}

/** Where a part stands, in its room */
export function partTransform(layout: SiteLayout, catalog: PartsCatalog, part: PartKey, above: readonly PartKey[] = []): PlacedPart | Refusal {
  const found = findPart(layout, part);
  if (!found) return refuse('unknown-part', part);
  if ('unit' in found) {
    const {
      rack,
      unit: { model, u },
    } = found;
    const height = heightOf(catalog, model);
    if (height === undefined) return refuse(Object.hasOwn(catalog, model) ? 'not-a-rack-unit' : 'unknown-model', model, { where: part });

    return { ok: true, room: rack.room, model, ...within(rackPose(rack), { at: [0, (u + height / 2) * RACK_UNIT, 0], turn: NO_TURN }) };
  }
  const { room, model, on, at, rot, mirrored } = found.item;
  const own: Pose = { at, turn: turnOf(rot, mirrored) };
  if (on === undefined) return { ok: true, room, model, ...own };
  const rack = layout.racks.find((r) => r.id === on);
  if (rack) return { ok: true, room: rack.room, model, ...within(rackPose(rack), own) };
  if (on === part || above.includes(on)) return refuse('loop', part);
  const base = partTransform(layout, catalog, on, [...above, part]);

  return base.ok === false ? base : { ok: true, room: base.room, model, ...within(base, own) };
}

const portOf = (catalog: PartsCatalog, model: string, label: string): PortType | undefined =>
  Object.hasOwn(catalog, model) ? catalog[model].ports.find((p) => p.label === label) : undefined;

/** What the catalog knows about the connector at the end of a cable, also one outside. Undefined when that is not known. */
export function portType(layout: SiteLayout, catalog: PartsCatalog, ref: PortRef): PortType | undefined {
  const isOutside = ref.startsWith('@');
  const { part, label } = splitRef(isOutside ? ref.slice(1) : ref);
  if (label === undefined) return undefined;
  if (isOutside) {
    if (!Object.hasOwn(layout.outside, part)) return undefined;
    const known = outsidePort(layout, ref);
    // Outside the rooms nothing is drawn, so there is no place to give
    if (known && !('cable' in known)) return { ...known, label, at: [0, 0, 0], out: [0, 1, 0] };

    return portOf(catalog, layout.outside[part].model ?? '', label);
  }
  if (layout.rooms.some((r) => r.shell === part)) {
    const port = portOf(catalog, part, label);
    // The shells are one model for all stations. A station with other wall outlets says so where it places them.
    const isWallOutlet = layout.fittings?.outlets[ref]?.connector === 'bs-1363';

    return port && isWallOutlet ? { ...port, connector: 'bs-1363', signals: ['mains-230'] } : port;
  }
  const found = findPart(layout, part);

  return found && portOf(catalog, 'unit' in found ? found.unit.model : found.item.model, label);
}

/** Where a connector is, in its room */
export function portInRoom(layout: SiteLayout, catalog: PartsCatalog, ref: PortRef): PlacedPort | Refusal {
  if (ref.startsWith('@')) return refuse('outside-end', ref);
  const { part, label } = splitRef(ref);
  // The shell of a room is drawn at the origin of the room
  const shell = layout.rooms.find((r) => r.shell === part);
  const place: PlacedPart | Refusal = shell ? { ok: true, room: shell.id, model: part, at: [0, 0, 0], turn: NO_TURN } : partTransform(layout, catalog, part);
  if (place.ok === false) return place;
  if (label === undefined) return { ok: true, room: place.room, at: place.at, out: turned(place.turn, [0, 1, 0]), isWireless: true };
  const port = portOf(catalog, place.model, label);
  if (!port) return refuse('missing-port', ref);

  // A socket in a wall goes with the wall
  const by = shell && bender(layout.shape, shell.id)?.(port.at);

  return { ok: true, room: place.room, at: add(by ? add(place.at, by) : place.at, turned(place.turn, port.at)), out: unit(turned(place.turn, port.out)), isWireless: false };
}

/** Why an end of a cable leads nowhere, or null. Ends outside are checked too. */
export function checkEnd(layout: SiteLayout, catalog: PartsCatalog, ref: PortRef): Refusal | null {
  if (!ref.startsWith('@')) {
    const port = portInRoom(layout, catalog, ref);

    return port.ok === false ? port : null;
  }
  const { part, label } = splitRef(ref.slice(1));
  if (!Object.hasOwn(layout.outside, part)) return refuse('unknown-outside', ref);
  const { model } = layout.outside[part];

  const isKnown = model === undefined ? outsidePort(layout, ref) !== undefined : portOf(catalog, model, label ?? '') !== undefined;

  return label === undefined || isKnown ? null : refuse('missing-port', ref);
}

/** From the coordinates of a room to those the rooms of a station share */
export function roomToStation(layout: SiteLayout, room: string, pose: Pose): Pose | undefined {
  const plan = layout.rooms.find((r) => r.id === room);

  return plan && within({ at: plan.at, turn: turnOf([0, plan.turn, 0]) }, pose);
}
