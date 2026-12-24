import { add, NO_TURN, turned } from '../layout/pose';
import { bender } from '../layout/shell-bend';
import type { PartKey, PartsCatalog, PortRef, SiteLayout, Vec3 } from '../layout/site-layout';
import { partTransform, portInRoom, portType, rackPose, roomToStation } from '../layout/transform';
import { bodyIn, type Placement, partOf, rackBodies } from './ports';
import type { Body } from './space';

const ORIGIN: Vec3 = [0, 0, 0];
const X: Vec3 = [1, 0, 0];
const Z: Vec3 = [0, 0, 1];

/** Bodies of the things that are not rack units, mm, from the drawings of the models */
const SOLID: Readonly<Record<string, readonly [low: Vec3, high: Vec3]>> = {
  'spectrum-analyzer': [
    [-213, -86, -380],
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

/** What the drawings of a model leave out, mm: brackets of the rear rails of a rack, one above the other, sides of a shelf, a pad */
const EXTRA: Readonly<Record<string, readonly (readonly [low: Vec3, high: Vec3])[]>> = {
  rack: mirrored([255, -30, -656], [261, 1900, -640]),
  'rack-wide': mirrored([331, -30, -558], [337, 1900, -542]),
  'filter-shelf': mirrored([219, -44, -300], [222, 14, 0]),
  'pad-hpa': [
    [
      [-10, -10, 0],
      [10, 10, 54],
    ],
  ],
};

/**
 * Worktops that are part of the walls and floor of a room, by station, mm. A layout has no entry for them yet; the
 * heights are those of the shells.
 */
const WORKTOPS: Readonly<Record<string, readonly Omit<Body, 'key'>[]>> = {
  'GW-01': [
    { low: [-2400, 860, -1600], high: [250, 900, -950] },
    { low: [-1950, 862, -1520], high: [-650, 903, -990] },
  ],
  'VT-01': [
    { low: [-3880, 730, -1590], high: [-1960, 755, -800] },
    { low: [-1850, 875, -1600], high: [-150, 915, -930] },
  ],
};

function mirrored([x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3): [Vec3, Vec3][] {
  return [
    [
      [x0, y0, z0],
      [x1, y1, z1],
    ],
    [
      [-x1, y0, z0],
      [-x0, y1, z1],
    ],
  ];
}

/** The small boxes of the parts of a catalog where they last stood: hundreds each, and only a few parts move at a time */
const shapes = new WeakMap<PartsCatalog, Map<PartKey, { pose: string; boxes: readonly Body[] }>>();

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

  const bend = bender(layout.shape, 'equipment');
  for (const [n, top] of (WORKTOPS[layout.like ?? layout.station] ?? []).entries()) {
    const [low, high] = [top.low, top.high];
    const by = bend?.([(low[0] + high[0]) / 2000, high[1] / 1000, (low[2] + high[2]) / 2000]).map((v) => v * 1000) as unknown as Vec3 | undefined;
    bodies.push({ ...top, ...(by ? { low: add(low, by), high: add(high, by) } : {}), key: `worktop.${n + 1}` });
  }

  const last = shapes.get(catalog) ?? new Map<PartKey, { pose: string; boxes: readonly Body[] }>();
  shapes.set(catalog, last);
  const shaped = (part: PartKey, model: string): void => {
    const solids = [...(catalog[model]?.solids ?? []), ...(EXTRA[model] ?? [])];
    if (!solids.length) {
      return;
    }
    const pose = `${model} ${[ORIGIN, X, Z].map((p) => place(part, p)?.join()).join()}`;
    const old = last.get(part);
    const boxes = old?.pose === pose ? old.boxes : solids.map(([low, high]) => ({ ...bodyIn(part, low, high, (p) => place(part, p)), isFine: true }));
    last.set(part, { pose, boxes });
    for (const b of boxes) {
      bodies.push(b);
    }
  };
  for (const r of layout.racks) {
    shaped(r.id, (r.width ?? 0) > 0.65 ? 'rack-wide' : 'rack');
    for (const u of r.units) {
      shaped(u.part, u.model);
    }
  }
  for (const i of layout.items) {
    shaped(i.part, i.model);
  }

  return { port, place, bodies };
}
