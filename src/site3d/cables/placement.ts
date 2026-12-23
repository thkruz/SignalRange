import { add, NO_TURN, turned } from '../layout/pose';
import type { PartKey, PartsCatalog, PortRef, SiteLayout, Vec3 } from '../layout/site-layout';
import { partTransform, portInRoom, portType, rackPose, roomToStation } from '../layout/transform';
import { bodyIn, type Placement, partOf, rackBodies } from './ports';

/** Bodies of the things that are not rack units, mm, from the drawings of the models */
const SOLID: Readonly<Record<string, readonly [low: Vec3, high: Vec3]>> = {
  'spectrum-analyzer': [
    [-213, -86, -364],
    [213, 89, 0],
  ],
  workstation: [
    [-87, -180, -420],
    [87, 185, 0],
  ],
  'sit-stand-desk': [
    [-762, 712, -381],
    [762, 737, 381],
  ],
  'sit-stand-desk-up': [
    [-762, 1005, -381],
    [762, 1030, 381],
  ],
  'dummy-load': [
    [-50, -50, -340],
    [50, 50, -8],
  ],
  pdu: [
    [-22, -320, -44],
    [22, 320, 0],
  ],
};

/** Where the connectors and bodies of a layout stand, in station coordinates */
export function placementOf(layout: SiteLayout, catalog: PartsCatalog): Placement {
  const racks = new Map(layout.racks.map((r) => [r.id, { ...rackPose(r), room: r.room }]));
  const known = new Map<PartKey, ReturnType<typeof partTransform>>();
  const poseOf = (part: PartKey): ReturnType<typeof partTransform> => {
    const found = known.get(part) ?? partTransform(layout, catalog, part);
    known.set(part, found);

    return found;
  };

  const place: Placement['place'] = (part, at) => {
    const rack = racks.get(part);
    const placed = rack ? undefined : poseOf(part);
    const own = rack ?? (placed?.ok ? placed : undefined);

    return own && roomToStation(layout, own.room, { at: add(own.at, turned(own.turn, at)), turn: own.turn })?.at;
  };
  const port: Placement['port'] = (ref: PortRef) => {
    const type = ref.startsWith('@') || !ref.includes(':') ? undefined : portType(layout, catalog, ref);
    const found = type && portInRoom(layout, catalog, ref);
    if (!type || !found?.ok || found.isWireless || !partOf(ref)) {
      return undefined;
    }
    const start = roomToStation(layout, found.room, { at: found.at, turn: NO_TURN });
    const end = roomToStation(layout, found.room, { at: add(found.at, found.out), turn: NO_TURN });
    if (!start || !end) {
      return undefined;
    }

    return { at: start.at, out: [end.at[0] - start.at[0], end.at[1] - start.at[1], end.at[2] - start.at[2]], connector: type.connector, gender: type.gender };
  };
  const bodies = rackBodies(layout, catalog, place);
  for (const i of layout.items) {
    const solid = SOLID[i.model];
    if (solid) {
      bodies.push(bodyIn(i.part, solid[0], solid[1], (p) => place(i.part, p)));
    }
  }

  return { port, place, bodies };
}
