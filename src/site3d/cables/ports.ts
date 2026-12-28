import type { PartKey, PartsCatalog, PortRef, SiteLayout, Vec3 } from '../layout/site-layout';
import type { ConnectorId, Gender } from './connectors';
import type { Body } from './space';

/** A connector where it stands. Meters, in the coordinates of the station; `out` is the way the plug points. */
export interface ResolvedPort {
  readonly at: Vec3;
  readonly out: Vec3;
  readonly connector: ConnectorId;
  readonly gender: Gender;
  /** The stiff length of the plug that is drawn on it, mm, when that is not the usual one for the connector */
  readonly reach?: number;
}
/** Undefined when the reference is a fitting of the room, something outside, or a part without that connector */
export type PortLookup = (ref: PortRef) => ResolvedPort | undefined;

/** All the router needs to know about where things stand */
export interface Placement {
  readonly port: PortLookup;
  /** A point given in the coordinates of a part or rack, in those of the station. Meters. */
  place(part: PartKey, at: Vec3): Vec3 | undefined;
  /** Solid parts, mm, in station coordinates. Cables go around them. */
  readonly bodies: readonly Body[];
}

export const partOf = (ref: PortRef): PartKey => (ref.includes(':') ? ref.slice(0, ref.indexOf(':')) : ref);

/** The rack a part stands in, also when it is on a shelf or a unit of that rack */
export function rackLookup(layout: SiteLayout): (part: PartKey) => string | undefined {
  const homes = new Map<string, string>();
  for (const r of layout.racks) {
    homes.set(r.id, r.id);
    for (const u of r.units) {
      homes.set(u.part, r.id);
    }
  }
  const carriers = new Map(layout.items.filter((i) => i.on).map((i) => [i.part, i.on as string]));

  return (part) => {
    let at: string | undefined = part;
    for (let n = 0; at && n < 8; n++) {
      const rack = homes.get(at);
      if (rack) {
        return rack;
      }
      at = carriers.get(at);
    }

    return undefined;
  };
}

export const RACK_UNIT = 44.45;

/** A box given in the coordinates of a part, as a box in the station */
export function bodyIn(key: string, low: Vec3, high: Vec3, place: (p: Vec3) => Vec3 | undefined): Body {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => place([(i & 1 ? high : low)[0] / 1000, (i & 2 ? high : low)[1] / 1000, (i & 4 ? high : low)[2] / 1000]) ?? [0, 0, 0]);
  const edge = (pick: (...v: number[]) => number): Vec3 => [0, 1, 2].map((k) => pick(...corners.map((c) => c[k])) * 1000) as unknown as Vec3;

  return { key, low: edge(Math.min), high: edge(Math.max) };
}

/** The cases of the rack units, and the front of each rack, which only a brush panel lets cables through */
export function rackBodies(layout: SiteLayout, catalog: PartsCatalog, place: Placement['place']): Body[] {
  return layout.racks.flatMap((rack) => {
    const at = (p: Vec3): Vec3 | undefined => place(rack.id, p);
    const half = 219;
    const wide = (rack.width ?? 0.6) * 500;
    const cases = rack.units.flatMap(({ part, model, u }) => {
      const type = catalog[model];
      const depth = (type?.size[2] ?? 0) * 1000;
      // A shelf is open: what stands on it is in the way, not the shelf
      if (!type || layout.items.some((i) => i.on === part)) {
        return [];
      }

      return [bodyIn(part, [-half, u * RACK_UNIT + 1, Math.min(1 - depth, -4)], [half, (u + (type.rackUnits ?? 1)) * RACK_UNIT - 1, -1], at)];
    });

    return [bodyIn(`${rack.id} front`, [-wide, 0, -3], [wide, rack.height * RACK_UNIT + 45, -1], at), ...cases];
  });
}
