/**
 * @file room-shape - The walls, openings and lights of the rooms: their rules, their edits, and what a wall leaves outside
 */
import type { Edit } from './edit';
import { add, turned } from './pose';
import { type Problem, refuse } from './problems';
import { routePath } from './routes';
import { doorEdges } from './shell-bend';
import type { PartKey, PartsCatalog, RoomShape, ShellShape, SiteLayout, Vec3 } from './site-layout';
import { spotsOf } from './spots';
import { partTransform, rackPose } from './transform';

const SHARED: readonly string[] = ['equipment.west', 'ops.east'];

export type RoomSide = 'west' | 'east' | 'north' | 'south' | 'height';
export type RoomPart = 'equipment' | 'ops';

const NAMES: Readonly<Record<RoomPart, string>> = { equipment: 'equipment room', ops: 'operations room' };

/** Why the walls and openings do not go together */
export function shapeTrouble(shape: RoomShape): Problem[] {
  const { equipment, ops, window, door, ceilingX, opsLamps, modeled } = shape;
  const found: Problem[] = [];
  const need = (isGood: boolean, why: string): void => {
    if (!isGood) found.push({ code: 'bad-room', subject: 'rooms', why });
  };
  for (const [name, r] of [
    ['equipment', equipment],
    ['ops', ops],
  ] as const) {
    need(r.east - r.west >= 2 && r.south - r.north >= 2, `The ${NAMES[name]} must be at least 2 m long and 2 m wide`);
    need(r.height >= 2.3 && r.height <= 5, `The ceiling of the ${NAMES[name]} must be between 2.3 and 5 m high`);
  }
  need(ops.east < equipment.west, 'The operations room must stay west of the equipment room');
  need(door.x > ops.east && door.x < equipment.west, 'The door between the rooms must be in the wall that they share');
  need(door.width >= 0.7 && door.width <= 1.8, 'The door between the rooms must be between 0.7 and 1.8 m wide');
  const isInWall = (from: number, to: number, low: number, high: number): boolean => from >= low + 0.05 && to <= high - 0.05;
  const [low, high] = doorEdges(shape);
  need(isInWall(low, high, Math.max(equipment.north, ops.north), Math.min(equipment.south, ops.south)), 'The door between the rooms must fit between the corners of both rooms');
  need(isInWall(ops.entryZ - 0.5, ops.entryZ + 0.5, ops.north, ops.south), 'The door to the yard must fit between the corners of the operations room');
  need(window.right - window.left >= 0.4 && window.head - window.sill >= 0.4, 'The window must be at least 0.4 m wide and high');
  need(isInWall(window.left, window.right, ops.west, ops.east), 'The window must fit between the corners of the operations room');
  need(window.sill >= 0.2 && window.head <= ops.height - 0.2, 'The window must stay 0.2 m clear of the floor and the ceiling');
  need(ceilingX.length === modeled.ceilingX.length && opsLamps.length === modeled.opsLamps.length, 'The rooms have a fixed number of ceiling lights');
  need(
    ceilingX.every((x) => x > equipment.west && x < equipment.east) && opsLamps.every(([x, z]) => x > ops.west && x < ops.east && z > ops.north && z < ops.south),
    'Every ceiling light must be inside its room'
  );

  return found;
}

/** Moves a wall or a ceiling. Both faces of the wall between the rooms, its door and the window move with their wall. */
export function moveWall(layout: SiteLayout, part: RoomPart, side: RoomSide, to: number): Edit {
  const { shape } = layout;
  if (!shape) return refuse('bad-room', 'rooms', { why: 'This layout has no walls to change' });
  const by = to - shape[part][side];
  const sum = (n: number): number => tidy(n + by);
  const isShared = SHARED.includes(`${part}.${side}`);
  const next: RoomShape = {
    ...shape,
    equipment: { ...shape.equipment, ...(isShared ? { west: sum(shape.equipment.west) } : {}), ...(part === 'equipment' && !isShared ? { [side]: tidy(to) } : {}) },
    ops: { ...shape.ops, ...(isShared ? { east: sum(shape.ops.east) } : {}), ...(part === 'ops' && !isShared ? { [side]: tidy(to) } : {}) },
    door: isShared ? { ...shape.door, x: sum(shape.door.x) } : shape.door,
    window: part === 'ops' && side === 'south' ? { ...shape.window, glassZ: sum(shape.window.glassZ) } : shape.window,
    hangs: part === 'ops' && side === 'south' ? withHang(shape, 'window', [0, 0, by]) : shape.hangs,
  };

  return checked(layout, next);
}

export type Openings = Partial<Omit<ShellShape['window'], 'glassZ'>> & { readonly doorZ?: number; readonly doorWidth?: number; readonly entryZ?: number };

/** Moves or sizes the window and the doors */
export function setOpenings(layout: SiteLayout, { doorZ, doorWidth, entryZ, ...window }: Openings): Edit {
  const { shape } = layout;
  if (!shape) return refuse('bad-room', 'rooms', { why: 'This layout has no openings to change' });
  const next = { ...shape.window, ...window };
  const middle = (w: ShellShape['window']): number => (w.left + w.right) / 2;

  return checked(layout, {
    ...shape,
    window: next,
    hangs: withHang(shape, 'window', [tidy(middle(next) - middle(shape.window)), 0, 0]),
    door: { ...shape.door, z: doorZ ?? shape.door.z, width: doorWidth ?? shape.door.width },
    ops: { ...shape.ops, entryZ: entryZ ?? shape.ops.entryZ },
  });
}

/** Moves a ceiling light. Those of the equipment room hang in one row, so they have no `z`. */
export function moveLamp(layout: SiteLayout, part: RoomPart, index: number, x: number, z?: number): Edit {
  const { shape } = layout;
  if (!shape) return refuse('bad-room', 'rooms', { why: 'This layout has no lights to change' });

  return checked(
    layout,
    part === 'equipment'
      ? { ...shape, ceilingX: shape.ceilingX.map((old, i) => (i === index ? x : old)) }
      : { ...shape, opsLamps: shape.opsLamps.map((old, i) => (i === index ? [x, z ?? old[1]] : old)) }
  );
}

const tidy = (n: number): number => Math.round(n * 1e4) / 1e4;
const withHang = (shape: RoomShape, id: string, by: Vec3): RoomShape['hangs'] => {
  const at = shape.hangs[id];

  return at && by.some((n) => n !== 0) ? { ...shape.hangs, [id]: add(at, by).map(tidy) as unknown as Vec3 } : shape.hangs;
};

function checked(layout: SiteLayout, shape: RoomShape): Edit {
  const [reason] = shapeTrouble(shape);

  return reason ? { ok: false, reason } : { ok: true, layout: { ...layout, shape } };
}

/** How far through a wall is still in it, meters: wall sockets, clips, and for a pass the wall itself */
const IN_WALL = 0.06;
const IN_PASS = 0.35;
const RACK_BACK = -1;

/** Parts, cable routes and camera spots that the walls have left outside */
export function outsideWalls(layout: SiteLayout, catalog: PartsCatalog): Problem[] {
  const { shape } = layout;
  if (!shape) return [];
  const found: Problem[] = [];
  const check = (subject: string, room: string, points: readonly Vec3[], slack: number): void => {
    const box = room === 'equipment' ? shape.equipment : shape.ops;
    const isOut = ([x, y, z]: Vec3): boolean => x < box.west - slack || x > box.east + slack || z < box.north - slack || z > box.south + slack || y > box.height + slack;
    if (points.some(isOut)) found.push({ code: 'outside-walls', subject, where: room });
  };
  for (const rack of layout.racks) {
    const { at, turn } = rackPose(rack);
    const half = (rack.width ?? 0.6) / 2;
    const corners: Vec3[] = [-half, half].flatMap((x): Vec3[] => [
      [x, 0, 0],
      [x, 0, RACK_BACK],
    ]);
    check(
      rack.id,
      rack.room,
      corners.map((p) => add(at, turned(turn, p))),
      IN_WALL
    );
  }
  for (const item of layout.items) {
    // What is on a rack or on another part is outside when that is
    if (item.on !== undefined) continue;
    const placed = partTransform(layout, catalog, item.part);
    if (placed.ok === false || !Object.hasOwn(catalog, item.model)) continue;
    check(
      item.part,
      placed.room,
      outline(catalog, item.model).map((p) => add(placed.at, turned(placed.turn, p))),
      IN_WALL
    );
  }
  for (const route of layout.routes) {
    const placed = routePath(layout, catalog, route);
    if (placed.ok) check(route.id, route.room, placed.path, route.type === 'pass' ? IN_PASS : IN_WALL);
  }
  for (const spot of spotsOf(layout, catalog)) check(`spot ${spot.id}`, spot.room, [spot.eye], 0);

  return found;
}

/** Points on the surface of a model, as far as the catalog knows them */
function outline(catalog: PartsCatalog, model: PartKey): Vec3[] {
  const { size, ports, solids = [] } = catalog[model];

  return [
    [0, 0, 0],
    [size[0] / 2, 0, 0],
    [-size[0] / 2, 0, 0],
    ...ports.map((p) => p.at),
    ...solids.flatMap(([a, b]): Vec3[] => [
      [a[0] / 1000, a[1] / 1000, a[2] / 1000],
      [b[0] / 1000, b[1] / 1000, b[2] / 1000],
      [a[0] / 1000, a[1] / 1000, b[2] / 1000],
      [b[0] / 1000, b[1] / 1000, a[2] / 1000],
    ]),
  ];
}
