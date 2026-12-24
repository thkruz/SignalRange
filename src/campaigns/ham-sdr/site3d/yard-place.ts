/**
 * @file yard-place - Riley's back yard as a place for the 3D bench: a folding table on the grass and antennas behind it
 * @description Missions 10 to 12 stand here. The layout has the table and the yard; each mission adds its radio on the
 * table, its antenna on the grass and what holds the antenna up. Meters, in the axes of the yard: the player looks along -z.
 */

import { type BenchPlace, EQUIPMENT } from '@app/ham/ui/bench3d/places';
import parts from '@app/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, PlacedItem, SiteLayout, Spot, Vec3 } from '@app/site3d/layout/site-layout';
import layout from './yard.layout.json';
import own from './yard-parts.json';

export const yardLayout = layout as unknown as SiteLayout;
export const yardCatalog = { ...parts, ...own } as unknown as PartsCatalog;

const ROOM = 'yard';
/** Height of the table */
const TOP = 0.74;
/** Where the table stood when the places below were chosen: they go along when it is moved */
const TABLE: Vec3 = [0, 0, -0.93];
const moveOf = (layout: SiteLayout): Vec3 => {
  const [x, y, z] = layout.items.find((i) => i.part === 'bench')?.at ?? TABLE;

  return [x - TABLE[0], y - TABLE[1], z - TABLE[2]];
};
const isMoved = (by: Vec3): boolean => by.some((n) => n !== 0);
const shifted = (at: Vec3, by: Vec3, share = 1): Vec3 => (isMoved(by) ? [at[0] + by[0] * share, at[1] + by[1] * share, at[2] + by[2] * share] : at);
/** Middle of the wire, and the posts it hangs between, 0.6 m past each of its ends */
const WIRE: Vec3 = [0.4, 3.5, -5.6];
const POSTS = [WIRE[0] - 3.55, WIRE[0] + 3.55] as const;
/** The tripod with the hand-held Yagi, and its head */
const TRIPOD: Vec3 = [1.75, 0, -3];
const HEAD = 1.77;
/** The mast with its three sections up, and its head */
const MAST: Vec3 = [1.9, 0, -3.7];
const RAISED = 4.92;
/** Item of the layout that is the mast with its sections up */
export const RAISED_MAST = 'mast-raised';
/** Items the wire hangs from */
export const POST = 'wire-post-';

interface Home {
  at: Vec3;
  yaw?: number;
}
const onTop = (x: number, z: number, yaw = 0): Home => ({ at: [x, TOP, z], yaw });

const HOMES: Readonly<Record<string, readonly Home[]>> = {
  'hf-radio': [onTop(0.2, -0.86)],
  'mob-radio': [onTop(0.2, -0.85)],
  'dummy-load-100w': [onTop(-0.02, -0.98, 180)],
  // Its plug faces the radio
  battery: [onTop(0.56, -0.98, -90)],
  'sdr-dongle': [onTop(0.05, -0.84, 90)],
  'ht-fm': [onTop(0.62, -0.82)],
  duplexer: [onTop(0.36, -1.06)],
  'wire-dipole': [{ at: WIRE }],
  'yagi-sat': [{ at: [TRIPOD[0], HEAD + 0.02, TRIPOD[2]], yaw: 165 }],
  'vertical-outdoor': [{ at: [MAST[0], RAISED + 0.05, MAST[2]] }],
};

const standing = (part: string, model: string, at: Vec3, yaw = 0): PlacedItem => ({ part, model, at, rot: [0, yaw, 0], room: ROOM });

/** What comes out with a model: the things that hold it up or feed it */
const WITH: Readonly<Record<string, readonly PlacedItem[]>> = {
  'wire-dipole': POSTS.map((x, i) => standing(`${POST}${i + 1}`, 'yard-post', [x, 0, WIRE[2]])),
  'yagi-sat': [standing('tripod', 'portable-mast', TRIPOD, 20)],
  'vertical-outdoor': [standing(RAISED_MAST, 'portable-mast', MAST, 20)],
  'hf-radio': [standing('hf-battery', 'battery', [0.56, TOP, -0.98], -90)],
};

/** The way of the cable from each antenna to the back edge of the table */
const FEEDS: Readonly<Record<string, readonly Vec3[]>> = {
  'wire-dipole': [
    [0.41, 2.4, -5.6],
    [0.43, 1.2, -5.58],
    [0.45, 0.35, -5.52],
    [0.52, 0.02, -5.15],
    [0.74, 0.012, -4.2],
    [0.62, 0.012, -3.1],
    [0.42, 0.012, -2.2],
    [0.38, 0.03, -1.65],
    [0.36, 0.3, -1.42],
    [0.35, 0.62, -1.36],
    [0.33, 0.752, -1.28],
  ],
  'yagi-sat': [
    [1.76, 1.5, -2.84],
    [1.75, 1.25, -2.95],
    [1.75, 0.85, -2.95],
    [1.72, 0.4, -2.86],
    [1.62, 0.03, -2.6],
    [1.3, 0.012, -2.25],
    [0.85, 0.012, -2.05],
    [0.5, 0.03, -1.68],
    [0.42, 0.3, -1.42],
    [0.4, 0.62, -1.36],
    [0.38, 0.752, -1.28],
  ],
  'vertical-outdoor': [
    [1.9, 4.6, -3.66],
    [1.9, 3.6, -3.66],
    [1.9, 2.4, -3.655],
    [1.9, 1.2, -3.65],
    [1.9, 0.75, -3.64],
    [1.85, 0.3, -3.5],
    [1.72, 0.03, -3.2],
    [1.3, 0.012, -2.6],
    [0.8, 0.012, -2.2],
    [0.42, 0.03, -1.68],
    [0.36, 0.3, -1.42],
    [0.35, 0.62, -1.36],
    [0.33, 0.752, -1.28],
  ],
};

/** How many points of a cable are at the table, and how many before them take up a move of it */
const AT_TABLE = 3;
const TAKES_UP = 4;

/** The ways again for the table where it stands: the end goes along, and the part on the lawn takes up the difference */
export function feedsTo(layout: SiteLayout): Readonly<Record<string, readonly Vec3[]>> {
  const by = moveOf(layout);
  if (!isMoved(by)) return FEEDS;
  const bent = (points: readonly Vec3[]): Vec3[] => points.map((at, i) => shifted(at, by, Math.min(1, Math.max(0, 1 - (points.length - AT_TABLE - i) / (TAKES_UP + 1)))));

  return Object.fromEntries(Object.entries(FEEDS).map(([model, points]) => [model, bent(points)]));
}

/** The yard with the equipment of a mission in it */
export function withYardEquipment(room: SiteLayout, models: Iterable<string | null>): SiteLayout {
  const count = new Map<string, number>();
  const by = moveOf(room);
  const withTable = (at: Vec3): Vec3 => (at[1] === TOP ? shifted(at, by) : at);
  const extra = [...models].flatMap((model): PlacedItem[] => {
    const copy = count.get(model ?? '') ?? 0;
    const home = HOMES[model ?? '']?.[copy];
    if (!model || !home) return [];
    count.set(model, copy + 1);

    return [
      standing(`${EQUIPMENT}${model}${copy ? `-${copy + 1}` : ''}`, model, withTable(home.at), home.yaw),
      ...(copy ? [] : (WITH[model] ?? []).map((i) => ({ ...i, at: withTable(i.at) }))),
    ];
  });

  return { ...room, items: [...room.items, ...extra] };
}

const spot = (id: string, name: string, eye: Vec3, look: Vec3): Spot => ({ id, name, room: ROOM, eye, look });

export const yardPlace: BenchPlace = {
  layout: yardLayout,
  catalog: yardCatalog,
  room: ROOM,
  bench: 'bench',
  antenna: null,
  outside: null,
  equip: withYardEquipment,
  feeds: feedsTo(yardLayout),
  supplies: { 'hf-radio': { port: 'dc', from: 'battery', out: 'DC OUT' } },
  spare: [],
  spots: [
    spot('dipole', 'Under the dipole', [1.5, 1.7, -2.6], [0.3, 3.1, -5.6]),
    spot('yagi', 'Beside the Yagi', [0.75, 1.62, -1.75], [1.75, 1.75, -3]),
    spot('mast', 'At the foot of the mast', [0.2, 1.62, -1.65], [1.9, 3.1, -3.7]),
  ],
  spot: 'work',
  visits: [
    { spot: 'work', name: 'Table' },
    { spot: 'dipole', name: 'Dipole', with: 'wire-dipole' },
    { spot: 'yagi', name: 'Yagi', with: 'yagi-sat' },
    { spot: 'mast', name: 'Mast', with: 'vertical-outdoor' },
    { spot: 'yard', name: 'Yard' },
  ],
  // Nothing stands between the table and the antennas at the height of the eyes
  route: () => [],
  furnish: async (scene, renderer, skip, room) => (await import('./yard-scene')).furnishYard(scene, renderer, skip, room),
};
