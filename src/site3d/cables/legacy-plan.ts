import type { CableKind, PartsCatalog, PlacedItem, SiteLayout, Vec3 } from '../layout/site-layout';
import type { ConnectorId, Gender } from './format';
import { bodyIn, type Placement, partOf, RACK_UNIT, rackBodies } from './ports';

/** layout.json of the art folder, as far as cables need it */
export interface LegacyPlan {
  rack: { x: number; z: number; floor: number };
  units: readonly (readonly [model: string, u: number, tag?: string])[];
  heights: Readonly<Record<string, number>>;
  shelf: readonly (readonly [model: string, x: number])[];
  things: readonly LegacyThing[];
  mounted: readonly LegacyThing[];
}
interface LegacyThing {
  id: string;
  tag?: string;
  at: Vec3;
  rot: Vec3;
}
export interface LegacyLinks {
  links: readonly (readonly [from: string, to: string, kind: CableKind, carries: string])[];
}
export interface LegacyModel {
  size: Vec3;
  tags: readonly { label: string; kind: string; pos: Vec3; dir: Vec3 }[];
}
export type LegacyModels = Readonly<Record<string, LegacyModel>>;

/** The words on the labels of the models, in the ids of the shared format */
const WORDS: readonly (readonly [RegExp, ConnectorId, Gender])[] = [
  [/^fixed cord.*5-20p/iu, 'nema-5-20p', 'plug'],
  [/^fixed cord/iu, 'nema-5-15p', 'plug'],
  [/^usb cable/iu, 'usb-a', 'plug'],
  [/^f jack/iu, 'f', 'socket'],
  [/^rj-45/iu, 'rj45', 'socket'],
  [/^d-sub, 9 /iu, 'dsub9', 'socket'],
  [/^d-sub, 15 /iu, 'dsub15', 'socket'],
  [/^d-sub, 25 /iu, 'dsub25', 'socket'],
  [/^d-sub, 37 /iu, 'dsub37', 'socket'],
  [/^hssi/iu, 'hssi', 'socket'],
  [/^pin header, 40/iu, 'header-40', 'plug'],
  [/circular connector.* 6 /iu, 'circular-6', 'socket'],
  [/circular connector.* 9 /iu, 'circular-9', 'socket'],
  [/circular connector.* 10 /iu, 'circular-10', 'socket'],
  [/circular connector.* 19 /iu, 'circular-19', 'socket'],
  [/circular connector.* 23 /iu, 'circular-23', 'socket'],
  [/^sma jack/iu, 'sma', 'socket'],
  [/^bnc jack/iu, 'bnc', 'socket'],
  [/^n jack/iu, 'n', 'socket'],
  [/^iec c14/iu, 'iec-c14', 'plug'],
  [/^nema 5-15r/iu, 'nema-5-15r', 'socket'],
  [/^nema 5-20r/iu, 'nema-5-20r', 'socket'],
  [/^terminal block/iu, 'terminal-block', 'none'],
  [/^dc power socket/iu, 'dc-jack', 'socket'],
  [/^quick-connect power/iu, 'dc-quick-connect', 'plug'],
  [/^bus bar/iu, 'bus-bar', 'none'],
  [/stud$/iu, 'ground-stud', 'none'],
  [/^usb type a/iu, 'usb-a', 'socket'],
  [/^usb type c/iu, 'usb-c', 'socket'],
  [/^displayport/iu, 'displayport', 'socket'],
  [/^sfp cage/iu, 'sfp', 'socket'],
  [/^stacking connector/iu, 'stack', 'socket'],
  [/cpr-137/iu, 'cpr137', 'none'],
];

export function connectorOf(kind: string): { connector: ConnectorId; gender: Gender } | undefined {
  const found = WORDS.find(([words]) => words.test(kind));

  return found && { connector: found[1], gender: found[2] };
}

const meters = ([x, y, z]: Vec3): Vec3 => [x / 1000, y / 1000, z / 1000];

/** The drawings and connection list the baked cables were made from, in the shared format. For tests and comparison only. */
export function fromLegacy(plan: LegacyPlan, links: LegacyLinks, models: LegacyModels): { layout: SiteLayout; catalog: PartsCatalog } {
  const named = (id: string, tag?: string): string => (tag ? `${id}.${tag}` : id);
  const item = (t: LegacyThing, on?: string): PlacedItem => ({ part: named(t.id, t.tag), model: t.id, room: 'station', on, at: t.at, rot: t.rot });
  const rack = {
    id: 'VT-01',
    room: 'station',
    at: [plan.rack.x, plan.rack.floor, plan.rack.z] as const,
    turn: 0,
    label: 'VT-01',
    height: 42,
    closed: false,
    units: plan.units.map(([model, u, tag], i) => ({ part: /^(?:brush|blank)/u.test(model) ? `${model}.${i}` : named(model, tag), model, u })),
  };
  const layout: SiteLayout = {
    version: 1,
    station: 'VT-01',
    rooms: [{ id: 'station', shell: 'room', at: [0, 0, 0], turn: 0 }],
    racks: [rack],
    items: [
      ...plan.shelf.map(([model, x]) => item({ id: model, at: [x, -0.00145, -0.01], rot: [0, 0, 0] }, 'filter-shelf')),
      ...plan.mounted.map((t) => item(t, rack.id)),
      ...plan.things.map((t) => item(t)),
    ],
    cables: links.links.map(([from, to, kind, carries], i) => ({ id: `Link_${i}`, from, to, kind, carries })),
    outside: {},
    spots: [],
  };
  const catalog: PartsCatalog = Object.fromEntries(
    Object.entries(models).map(([model, m]) => [
      model,
      { model, title: model, size: meters(m.size), rackUnits: plan.heights[model] ?? 1, ports: m.tags.map((t) => ({ label: t.label, at: meters(t.pos), out: t.dir })) },
    ])
  );

  return { layout, catalog };
}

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

type Frame = (p: Vec3, isWay: boolean) => Vec3;

function turned([x, y, z]: Vec3, rot: Vec3): Vec3 {
  const [a, b, c] = rot.map((d) => (d * Math.PI) / 180);
  const [x1, y1] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
  const [y2, z2] = [y1 * Math.cos(a) - z * Math.sin(a), y1 * Math.sin(a) + z * Math.cos(a)];

  return [x1 * Math.cos(b) + z2 * Math.sin(b), y2, z2 * Math.cos(b) - x1 * Math.sin(b)];
}

/** Works out connector positions from a layout. Stands in for the shared transforms until they are there. */
export function lookupPorts(layout: SiteLayout, catalog: PartsCatalog, models: LegacyModels): Placement {
  const placed =
    (at: Vec3, rot: Vec3, parent?: Frame): Frame =>
    (p, isWay) => {
      const [x, y, z] = turned(p, rot);
      const q: Vec3 = isWay ? [x, y, z] : [x + at[0], y + at[1], z + at[2]];

      return parent ? parent(q, isWay) : q;
    };
  const frames = new Map<string, { model: string; frame: Frame }>();
  for (const r of layout.racks) {
    const frame = placed(r.at, [0, r.turn, 0]);
    frames.set(r.id, { model: '', frame });
    for (const u of r.units) {
      const middle = ((u.u + (catalog[u.model]?.rackUnits ?? 1) / 2) * RACK_UNIT) / 1000;
      frames.set(u.part, { model: u.model, frame: placed([0, middle, 0], [0, 0, 0], frame) });
    }
  }
  const items = new Map(layout.items.map((i) => [i.part, i]));
  const frameOf = (part: string, depth = 0): { model: string; frame: Frame } | undefined => {
    const known = frames.get(part);
    const i = items.get(part);
    if (known || !i || depth > 8) {
      return known;
    }
    const made = { model: i.model, frame: placed(i.at, i.rot, i.on ? frameOf(i.on, depth + 1)?.frame : undefined) };
    frames.set(part, made);

    return made;
  };

  const place: Placement['place'] = (part, at) => frameOf(part)?.frame(at, false);
  const port: Placement['port'] = (ref) => {
    const name = partOf(ref);
    const part = frameOf(name);
    const label = ref.slice(name.length + 1);
    const port = part && catalog[part.model]?.ports.find((p) => p.label === label);
    if (!port) {
      return undefined;
    }
    const kind = models[part.model].tags.find((t) => t.label === label)?.kind ?? '';
    const connector = connectorOf(kind);
    if (!connector) {
      throw new Error(`${ref}: "${kind}" is not a known connector`);
    }

    return { at: part.frame(port.at, false), out: part.frame(port.out, true), ...connector };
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
