/**
 * Makes src/site3d/layout/vt-01.json from the plan of the 2D-era rooms, placing things as src/cctv/indoor/furnish.ts does.
 *   npx tsx scripts/site3d-convert-vt01.mts [--art <folder with layout.json>] [--models <folder with models/>] [--layout <out>] [--catalog <in>]
 * It ran once. The layout file is the source now and the level editor saves into it, so this refuses to write over it:
 * another run throws away every edit since. --again does it anyway; --layout writes to another file.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EQUIPMENT_ROOM } from '../src/cctv/indoor/room-plan';
import { SPOTS } from '../src/cctv/indoor/spots';
import { layoutText } from '../src/site3d/layout/layout-text';
import { explain } from '../src/site3d/layout/problems';
import type { CableKind, CableRoute, ConnectorId, Fittings, PartsCatalog, SocketRow, PlacedItem, RackPlan, SiteLayout, Vec3 } from '../src/site3d/layout/site-layout';
import { parseLayout } from '../src/site3d/layout/validate';
import { AGAIN, LAYOUT_FILE, CATALOG_FILE, type ArtThing, artConnections, artLayout, artRoutes, boxOf, MODELS, readJson } from './site3d-art.mts';

const OUT = LAYOUT_FILE;
if (existsSync(OUT) && !AGAIN) {
  console.error(`${OUT} is the source of where things stand, and the level editor saves into it. Making it again from the art folder would undo every change since. To compare, write another file: --layout <file>. To throw the changes away: --again.`);
  process.exit(2);
}
const RACK_HEIGHT = 42;
/** What stands on what, so that it moves along: the thing under it, then the things on it */
const ON: Record<string, string[]> = {
  'sit-stand-desk.1': ['monitor.1A', 'monitor.1B', 'keyboard.1', 'mouse.1', 'desk-phone.1', 'headset.1', 'plant-small', 'desk-lamp.1'],
  'sit-stand-desk-up.2': ['monitor.2A', 'monitor.2B', 'keyboard.2', 'mouse.2', 'desk-phone.2', 'headset.2', 'pencil-cup.1', 'sticky-notes'],
  'coffee-table': ['croissant'],
  cabinet: ['books', 'kettle', 'bananas', 'apple.1', 'apple.2'],
};
const art = artLayout();
const { x, z, floor } = art.rack;
const EQUIPMENT = art.room;
const round = (n: number): number => Number(n.toFixed(6)) + 0;
const vec = (a: number, b: number, c: number): Vec3 => [round(a), round(b), round(c)];
const roomOf = (atX: number): string => (atX < EQUIPMENT_ROOM.west ? 'operations' : 'equipment');

/** The name of a thing without one: numbered when there are more */
function names(models: readonly string[]): (model: string) => string {
  const seen = new Map<string, number>();

  return (model) => {
    const n = (seen.get(model) ?? 0) + 1;
    seen.set(model, n);

    return models.indexOf(model) === models.lastIndexOf(model) ? model : `${model}.${n}`;
  };
}

const unitName = names(art.units.filter(([, , tag]) => !tag).map(([id]) => id));
/** The blanks of the second rack share their names with those of the first */
const unitName2 = names((art.rack2?.units ?? []).filter(([, , tag]) => !tag).map(([id]) => id));
const racks: RackPlan[] = [
  { id: 'rack-1', room: 'equipment', at: [x, floor, z], turn: 0, label: 'VT-01   C-BAND   RACK 1', height: RACK_HEIGHT, closed: false,
    units: art.units.map(([model, u, tag]) => ({ part: tag ? `${model}.${tag}` : unitName(model), model, u })) },
  ...(art.rack2
    ? [{ id: 'rack-2', room: 'equipment', at: vec(art.rack2.x, floor, z), turn: 0, label: 'VT-01   RACK 2', height: RACK_HEIGHT, width: art.rack2.width, closed: false,
        units: art.rack2.units.map(([model, u, tag]) => ({ part: tag ? `${model}.${tag}` : `${unitName2(model)}.R2`, model, u })) }]
    : []),
  ...art.neighbors.map((n, at): RackPlan => {
    const i = at + (art.rack2 ? 1 : 0);
    const nameIn = names(n.units.map(([id]) => id));

    return {
      id: `rack-${i + 2}`, room: 'equipment', at: [n.x, floor, z], turn: 0, label: n.label, height: RACK_HEIGHT, closed: true,
      units: n.units.map(([model, u, color]) => {
        const [id, count] = nameIn(model).split('.');

        return { part: `${id}.R${i + 2}${count ? `-${count}` : ''}`, model, u, ...(color ? { color } : {}) };
      }),
    };
  }),
];

const propName = names(art.props.map((p) => p.id));
const thing = (t: ArtThing, part: string, isProp: boolean): PlacedItem => {
  const [atX, atY, atZ] = t.at;
  if (t.stand && t.rot && (t.rot[0] !== 0 || t.rot[2] !== 0)) throw new Error(`${part} leans: its lowest point has to be worked out`);
  // furnish.ts lifts these until their lowest point is on the table
  const y = t.stand ? atY - boxOf(join(MODELS, `models/${t.id}.glb`)).min.y : atY;

  return { part, model: t.id, room: roomOf(atX), at: vec(atX, y, atZ), rot: t.rot ?? [0, 0, 0], ...(isProp ? { prop: true } : {}), baked: true, ...(t.spare ? { spare: t.spare } : {}) };
};
const free = [
  ...art.things.map((t) => thing(t, t.tag ? `${t.id}.${t.tag}` : t.spare ? `${t.id}.spare` : t.id, false)),
  ...art.props.map((t) => thing(t, propName(t.id), true)),
];
const stood = free.map((item): PlacedItem => {
  const on = Object.keys(ON).find((base) => ON[base].includes(item.part));
  if (!on) return item;
  const base = free.find((i) => i.part === on);
  if (!base || base.rot[0] !== 0 || base.rot[2] !== 0) throw new Error(`${on} must be there and stand upright`);
  const [dx, dy, dz] = [0, 1, 2].map((i) => item.at[i] - base.at[i]);
  const [c, s] = [Math.cos((base.rot[1] * Math.PI) / 180), Math.sin((base.rot[1] * Math.PI) / 180)];
  const { part, model, room, rot, ...rest } = item;

  return { part, model, room, on, ...rest, at: vec(c * dx - s * dz, dy, s * dx + c * dz), rot: [rot[0], rot[1] - base.rot[1], rot[2]] };
});
const missing = Object.entries(ON).flatMap(([, on]) => on).filter((part) => !free.some((i) => i.part === part));
if (missing.length) throw new Error(`Nothing is named ${missing.join(', ')}`);

const mounted = [...art.mounted.map((t) => ({ t, on: 'rack-1' })), ...(art.rack2?.mounted ?? []).map((t) => ({ t, on: 'rack-2' }))].map(
  ({ t, on }): PlacedItem => ({ part: t.tag ? `${t.id}.${t.tag}` : t.id, model: t.id, room: 'equipment', on, at: t.at, rot: t.rot ?? [0, 0, 0], baked: true })
);
const filters = art.shelf.map(([id, dx]): PlacedItem => ({ part: id, model: id, room: 'equipment', on: 'filter-shelf', at: [dx, -0.00145, -0.01], rot: [0, 0, 0] }));
const doors = racks.flatMap((rack, i): PlacedItem[] => {
  const door = (part: string, model: string, atX: number, atZ: number, turn: number): PlacedItem => ({
    part: `${part}.${i + 1}`, model, room: rack.room, on: rack.id, at: vec(atX, 0.045 - floor, atZ), rot: [0, turn, 0], baked: true,
  });

  const isWide = rack.width !== undefined;
  const half = isWide ? rack.width / 2 - 0.002 : 0.298;
  const [front, rear] = isWide ? ['rack-door-wide', 'rack-rear-door-wide'] : [i ? (art.rack2 ? 'rack-door-reserved' : 'rack-door-plain') : 'rack-door', 'rack-rear-door'];

  return [
    door('rack-door', front, -half, 0.118, rack.closed ? 0 : -112),
    door('rack-rear-door-right', rear, half, -1.008, rack.closed ? 180 : i === 0 && art.rack2 ? 96 : 72),
    { ...door('rack-rear-door-left', rear, -half, -1.008, rack.closed ? 180 : isWide ? 264 : 288), mirrored: true },
  ];
});

// The ways that station.py and ops_room.py draw the old cables along. Numbers are theirs, in meters.
const LADDER = { y: 2.23, z: round(z - 0.445) };
const RACEWAY = { y: 2.2, z: round(-EQUIPMENT.depth / 2 + 0.025) };
const OPS = { east: art.ops.x + art.ops.width / 2, back: art.ops.z - art.ops.depth / 2 + 0.02 };
const signals: CableKind[] = ['rx', 'ref', 'lan', 'data', 'fiber', 'rf', 'usb', 'video'];
const controls: CableKind[] = ['tx', 'control', 'ground', 'power'];
const toDesks: CableKind[] = ['lan', 'rx', 'ref', 'tx'];
const inOps: CableKind[] = ['lan'];
const onRack = { room: 'equipment', on: 'rack-1' } as const;
const onRack2 = { room: 'equipment', on: 'rack-2' } as const;
const route = (id: string, rest: Omit<CableRoute, 'id'>): CableRoute => ({ id, ...rest });
const desks = [['1', 'sit-stand-desk.1', 0.67], ['2', 'sit-stand-desk-up.2', 0.963]] as const;
/** Lacing down both sides, openings in the roof. `at` is the middle of a bundle from the middle of the rack. Numbers are from the rack models. */
const rackRoutes: CableRoute[] = [
  route('rack-1-signal', { ...onRack, type: 'lacing', path: [[0.255, 0.06, -0.57], [0.255, 1.7, -0.57]], width: 0.06, depth: 0.17, kinds: signals, joins: ['rack-1-roof-signal', 'rack-1-roof-receive'] }),
  route('rack-1-control', { ...onRack, type: 'lacing', path: [[-0.255, 0.06, -0.57], [-0.255, 1.7, -0.57]], width: 0.06, depth: 0.17, kinds: ['tx', 'control', 'ground'], joins: ['rack-1-roof-control', 'rack-1-roof-transmit'] }),
  route('rack-1-cords-right', { ...onRack, type: 'lacing', path: [[0.236, 0.06, -0.79], [0.236, 1.8, -0.79]], width: 0.03, depth: 0.06, kinds: ['power'] }),
  route('rack-1-cords-left', { ...onRack, type: 'lacing', path: [[-0.236, 0.06, -0.79], [-0.236, 1.8, -0.79]], width: 0.03, depth: 0.06, kinds: ['power'], joins: ['rack-1-roof-feeds'] }),
  // Lacing bars across the back, so that a cord from the strip on the other side stays behind the units
  ...[0.15, 0.4, 0.65, 0.9, 1.15, 1.4, 1.62, 1.78].map((y, i) =>
    route(`rack-1-bar-${i + 1}`, { ...onRack, type: 'lacing', path: [[-0.2, y, -0.79], [0.2, y, -0.79]], width: 0.05, depth: 0.03, kinds: ['power'], joins: ['rack-1-cords-right', 'rack-1-cords-left', ...(i === 7 ? ['rack-1-roof-feeds'] : [])] })
  ),
  // Two slots on each side, so that not every cable has to go through the same one
  route('rack-1-roof-signal', { ...onRack, type: 'pass', path: [[0.19, 1.88, -0.68], [0.19, 1.97, -0.68]], width: 0.032, depth: 0.14, kinds: ['lan', 'data', 'fiber'], joins: ['ladder'] }),
  route('rack-1-roof-receive', { ...onRack, type: 'pass', path: [[0.19, 1.88, -0.415], [0.19, 1.97, -0.415]], width: 0.032, depth: 0.14, kinds: ['rx', 'ref', 'rf'], joins: ['ladder'] }),
  route('rack-1-roof-control', { ...onRack, type: 'pass', path: [[-0.19, 1.88, -0.68], [-0.19, 1.97, -0.68]], width: 0.032, depth: 0.14, kinds: ['control', 'ground'], joins: ['ladder'] }),
  route('rack-1-roof-transmit', { ...onRack, type: 'pass', path: [[-0.19, 1.88, -0.415], [-0.19, 1.97, -0.415]], width: 0.032, depth: 0.14, kinds: ['tx'], joins: ['ladder'] }),
  route('rack-1-roof-feeds', { ...onRack, type: 'pass', path: [[-0.04, 1.88, -0.845], [-0.04, 1.97, -0.845]], width: 0.08, depth: 0.045, kinds: ['power'] }),
  ...(art.rack2
    ? [
        route('rack-2-signal', { ...onRack2, type: 'lacing' as const, path: [[0.325, 0.06, -0.63], [0.325, 1.64, -0.63]], width: 0.06, depth: 0.03, kinds: signals, joins: ['rack-2-roof-signal'] }),
        route('rack-2-control', { ...onRack2, type: 'lacing' as const, path: [[-0.325, 0.06, -0.63], [-0.325, 1.64, -0.63]], width: 0.06, depth: 0.03, kinds: ['tx', 'control', 'ground'], joins: ['rack-2-roof-control'] }),
        route('rack-2-feeds', { ...onRack2, type: 'lacing' as const, path: [[0.14, 0.34, -0.9], [0.14, 1.72, -0.9]], width: 0.08, depth: 0.03, kinds: ['power'], joins: ['rack-2-roof-feeds', 'rack-2-mains'] }),
        // Over the exhaust duct of the lower amplifier and down between that and the amplifier
        route('rack-2-mains', { ...onRack2, type: 'lacing' as const, path: [[0.14, 0.34, -0.9], [0.14, 0.34, -0.665], [0.14, 0.242, -0.665], [0.06, 0.242, -0.665]], width: 0.03, depth: 0.012, kinds: ['power'] }),
        // Along the ladder, behind it, from the outlets on the ceiling
        route('amplifier-feeds', { room: 'equipment', type: 'lacing' as const, path: [vec(1.7, 2.33, z - 0.76), vec(2.4, 2.33, z - 0.76), vec(2.415, 2.12, z - 0.86)], width: 0.09, depth: 0.03, kinds: ['power'], joins: ['rack-2-roof-feeds'] }),
        route('rack-2-roof-signal', { ...onRack2, type: 'pass' as const, path: [[0.26, 1.87, -0.51], [0.26, 1.97, -0.51]], width: 0.032, depth: 0.14, kinds: signals, joins: ['ladder'] }),
        route('rack-2-roof-control', { ...onRack2, type: 'pass' as const, path: [[-0.26, 1.87, -0.51], [-0.26, 1.97, -0.51]], width: 0.032, depth: 0.14, kinds: ['tx', 'control', 'ground'], joins: ['ladder'] }),
        route('rack-2-roof-feeds', { ...onRack2, type: 'pass' as const, path: [[0.14, 1.87, -0.875], [0.14, 1.97, -0.875]], width: 0.07, depth: 0.03, kinds: ['power'] }),
      ]
    : []),
];
const routes: CableRoute[] = [
  route('ladder', { room: 'equipment', type: 'ladder', path: [vec(0, LADDER.y, LADDER.z), vec(EQUIPMENT.width / 2, LADDER.y, LADDER.z)], width: 0.3, depth: 0.1, kinds: [...signals, ...controls], joins: ['entry-plate', 'tray'] }),
  route('entry-plate', { room: 'equipment', type: 'pass', path: [vec(EQUIPMENT.width / 2, 2.295, LADDER.z)], width: 0.3, depth: 0.14, kinds: [...signals, ...controls] }),
  ...rackRoutes,
  ...racks[0].units.filter((u) => u.model === 'brush-panel').map(({ part }) =>
    route(part, { room: 'equipment', on: part, type: 'pass', path: [[0, 0, -0.006]], width: 0.4, depth: 0.025, kinds: [...signals, 'tx', 'control', 'ground'],
      joins: ['rack-1-signal', 'rack-1-control'] })),
  // The guide leaves the coupler, turns under the ceiling and goes out through the wall
  ...artRoutes().filter((r) => r.id === 'waveguide' || r.id === 'waveguide-entry').map((r) => route(r.id, { ...r, room: 'equipment' })),
  route('tray', { room: 'equipment', type: 'tray', path: [vec(0.06, RACEWAY.y, z - 0.6), [0.06, RACEWAY.y, RACEWAY.z]], width: 0.09, depth: 0.06, kinds: toDesks, joins: ['raceway'] }),
  route('raceway', { room: 'equipment', type: 'duct', path: [[0.06, RACEWAY.y, RACEWAY.z], vec(-EQUIPMENT.width / 2, RACEWAY.y, RACEWAY.z)], width: 0.06, depth: 0.05, kinds: toDesks, joins: ['service-desk-drop', 'wall-pass'] }),
  route('service-desk-drop', { room: 'equipment', type: 'duct', path: [vec(-2.745, RACEWAY.y, RACEWAY.z), vec(-2.745, 1.175, RACEWAY.z)], width: 0.07, depth: 0.044, kinds: toDesks }),
  route('service-desk', { room: 'equipment', type: 'floor', path: [[-3, 0.757, -1.48], [-2.1, 0.757, -1.48]], width: 0.05, depth: 0.03, kinds: [...toDesks, 'power'], joins: ['service-desk-drop'] }),
  route('wall-pass', { room: 'equipment', type: 'pass', path: [vec(-EQUIPMENT.width / 2, RACEWAY.y, RACEWAY.z)], width: 0.06, depth: 0.05, kinds: inOps, joins: ['ops-riser'] }),
  route('ops-riser', { room: 'operations', type: 'duct', path: [vec(OPS.east - 0.04, RACEWAY.y, OPS.back), vec(OPS.east - 0.04, 0.3, OPS.back)], width: 0.06, depth: 0.04, kinds: inOps, joins: ['ops-raceway'] }),
  route('ops-raceway', { room: 'operations', type: 'duct', path: [vec(OPS.east - 0.04, 0.3, OPS.back), vec(-7.43, 0.3, OPS.back)], width: 0.06, depth: 0.04, kinds: inOps, joins: desks.flatMap(([n]) => [`desk-${n}-floor`, ...[2, 3, 4, 5].map((i) => `desk-${n}-edge-${i}`)]) }),
  ...desks.flatMap(([n, on, y]) => [
    route(`desk-${n}`, { room: 'operations', on, type: 'tray', path: [[-0.44, y, -0.305], [0.44, y, -0.305]], width: 0.09, depth: 0.03, kinds: ['power', 'lan', 'video', 'usb', 'audio'] }),
    // Down behind the desk and over the floor to the workstation beside its left leg
    // Over the front edge and down beside the computer, for the headset
    route(`desk-${n}-front`, { room: 'operations', on, type: 'pass', path: [[-0.36, y + 0.077, 0.3], [-0.38, y + 0.077, 0.42], [-0.46, 0.3, 0.42], [-0.5, 0.255, 0.62]], width: 0.03, depth: 0.012, kinds: ['usb', 'audio'], ports: [`workstation.${n}:USB port 1`] }),
    route(`desk-${n}-floor`, { room: 'operations', on, type: 'floor', path: [[-0.6, y - 0.12, -0.415], [-0.63, 0.04, -0.415], [-0.63, 0.04, 0.16]], width: 0.08, depth: 0.03, kinds: ['power', 'lan', 'video', 'usb', 'audio'], joins: [`desk-${n}-edge-1`] }),
    ...[-0.6, -0.44, -0.2, 0, 0.2, 0.38, 0.62].map((at, i) =>
      route(`desk-${n}-edge-${i + 1}`, { room: 'operations', on, type: 'pass', path: [[at, y - 0.1, -0.415], [at, y + 0.14, -0.415]], width: 0.06, depth: 0.06, kinds: ['power', 'lan', 'video', 'usb', 'audio'], joins: [`desk-${n}`] })),
  ]),
];

const { links, outside } = artConnections();
const row = (connector: ConnectorId, x: number, y: number, z: number, step: number, count: number): SocketRow => ({ connector, first: [x, y, z], step: [step, 0, 0], out: [0, 0, 1], count });
const fittings: Fittings = {
  outlets: {
    'room:Overhead outlets': { connector: 'nema-5-20r', first: vec(1.37, 2.48, z - 0.68), step: [0.11, 0, 0], out: [0, -1, 0], count: 2 },
    'room:Overhead amplifier outlets': { connector: 'nema-l21-30r', first: vec(1.62, 2.48, z - 0.68), step: [0.13, 0, 0], out: [0, -1, 0], count: 2 },
    // The nine bolts of the bar on the entry wall
    'room:Ground bar': { connector: 'bus-bar', first: vec(EQUIPMENT.width / 2 - 0.044, 1.975, LADDER.z - 0.24), step: [0, 0, 0.06], out: [-1, 0, 0], count: 9 },
    'room:Desk power outlets': row('nema-5-15r', -2.895, 1.13, -1.553, 0.04, 4),
    'ops-room:Position 1 outlets': row('nema-5-15r', -7.594, 0.3, -2.755, 0.06, 5),
    'ops-room:Position 2 outlets': row('nema-5-15r', -5.874, 0.3, -2.755, 0.06, 5),
    'ops-room:Display outlets': row('nema-5-15r', -6.637, 1.93, -2.766, 0.06, 1),
  },
  wallSockets: {
    'service-desk-drop': [row('rj45', -2.7, 1.144, -1.553, 0.024, 4), row('n', -2.7, 1.112, -1.545, 0.04, 1), row('bnc', -2.62, 1.112, -1.545, 0.04, 2)],
    'ops-raceway': [row('rj45', -7.286, 0.3, -2.755, 0.034, 2), row('rj45', -5.566, 0.3, -2.755, 0.034, 2), row('rj45', -6.569, 1.93, -2.766, 0.034, 1)],
  },
  exits: ['ladder', 'waveguide'],
};
const layout: SiteLayout = {
  version: 1,
  station: 'VT-01',
  rooms: [
    { id: 'equipment', shell: 'room', at: [0, 0, 0], turn: 0 },
    { id: 'operations', shell: 'ops-room', at: [0, 0, 0], turn: 0 },
  ],
  racks,
  items: [...doors, ...mounted, ...filters, ...stood],
  // The number is the line in connections.json, which the nodes Link_<n> of the old cable models carry too
  cables: links.map(([from, to, kind, carries, how], i) => ({ id: `link-${links[i].line ?? i}`, from, to, kind: kind as CableKind, carries, ...(how === 'joined' ? { joined: true } : {}) })),
  routes,
  outside: Object.fromEntries(Object.entries(outside).map(([id, [name, where, model]]) => [id, { name, where, ...(model ? { model } : {}) }])),
  spots: SPOTS,
  fittings,
};

const checked = parseLayout(layout, readJson<PartsCatalog>(CATALOG_FILE));
if (checked.ok === false) throw new Error(checked.problems.map((p) => `${explain(p)}${p.where ? ` (${p.where})` : ''}`).join('\n'));
for (const p of checked.warnings) console.log(`Finding: ${explain(p)} (${p.where ?? p.parts?.join(', ')})`);
writeFileSync(OUT, layoutText(layout));
console.log(`${OUT}: ${racks.length} racks, ${racks.flatMap((r) => r.units).length} units, ${layout.items.length} items, ${layout.cables.length} cables, ${routes.length} routes`);
