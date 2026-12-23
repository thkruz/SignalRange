/**
 * Makes src/site3d/layout/vt-01.json from the plan of the 2D-era rooms, placing things as src/cctv/indoor/furnish.ts does.
 *   npx tsx scripts/site3d-convert-vt01.mts [--models <folder with models/>]
 * It is meant to run once: after the level editor has saved the layout, running this again throws those edits away.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EQUIPMENT_ROOM } from '../src/cctv/indoor/room-plan';
import { SPOTS } from '../src/cctv/indoor/spots';
import { layoutText } from '../src/site3d/layout/layout-text';
import { explain } from '../src/site3d/layout/problems';
import type { CableKind, PartsCatalog, PlacedItem, RackPlan, SiteLayout, Vec3 } from '../src/site3d/layout/site-layout';
import { parseLayout } from '../src/site3d/layout/validate';
import { AGAIN, type ArtThing, artConnections, artLayout, boxOf, MODELS, readJson } from './site3d-art.mts';

const OUT = 'src/site3d/layout/vt-01.json';
if (existsSync(OUT) && !AGAIN) throw new Error(`${OUT} exists. Add --again to throw away what was changed in it.`);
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
const racks: RackPlan[] = [
  { id: 'rack-1', room: 'equipment', at: [x, floor, z], turn: 0, label: 'VT-01   C-BAND   RACK 1', height: RACK_HEIGHT, closed: false,
    units: art.units.map(([model, u, tag]) => ({ part: tag ? `${model}.${tag}` : unitName(model), model, u })) },
  ...art.neighbors.map((n, i): RackPlan => {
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

const inRack = { room: 'equipment', on: 'rack-1' } as const;
const mounted = art.mounted.map((t): PlacedItem => ({ part: t.tag ? `${t.id}.${t.tag}` : t.id, model: t.id, ...inRack, at: t.at, rot: t.rot ?? [0, 0, 0], baked: true }));
const filters = art.shelf.map(([id, dx]): PlacedItem => ({ part: id, model: id, room: 'equipment', on: 'filter-shelf', at: [dx, -0.00145, -0.01], rot: [0, 0, 0] }));
const doors = racks.flatMap((rack, i): PlacedItem[] => {
  const door = (part: string, model: string, atX: number, atZ: number, turn: number): PlacedItem => ({
    part: `${part}.${i + 1}`, model, room: rack.room, on: rack.id, at: vec(atX, 0.045 - floor, atZ), rot: [0, turn, 0], baked: true,
  });

  return [
    door('rack-door', i ? 'rack-door-plain' : 'rack-door', -0.298, 0.118, i ? 0 : -112),
    door('rack-rear-door-right', 'rack-rear-door', 0.298, -1.008, i ? 180 : 72),
    { ...door('rack-rear-door-left', 'rack-rear-door', -0.298, -1.008, i ? 180 : 288), mirrored: true },
  ];
});

const { links, outside } = artConnections();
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
  cables: links.map(([from, to, kind, carries], i) => ({ id: `link-${i}`, from, to, kind: kind as CableKind, carries })),
  outside: Object.fromEntries(Object.entries(outside).map(([id, [name, where, model]]) => [id, { name, where, ...(model ? { model } : {}) }])),
  spots: SPOTS.map(({ id, button, room, from, to }) => ({ id, room, name: button, eye: from, look: to })),
};

const checked = parseLayout(layout, readJson<PartsCatalog>('src/site3d/catalog/parts-catalog.json'));
if (checked.ok === false) throw new Error(checked.problems.map((p) => `${explain(p)}${p.where ? ` (${p.where})` : ''}`).join('\n'));
writeFileSync(OUT, layoutText(layout));
console.log(`${OUT}: ${racks.length} racks, ${racks.flatMap((r) => r.units).length} units, ${layout.items.length} items, ${layout.cables.length} cables`);
