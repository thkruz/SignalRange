/**
 * @file yard-place - Riley's back yard as a place for the 3D bench: a folding table on the grass and antennas behind it
 * @description Missions 10 to 12 stand here. The layout file has the table, the yard and a place for the equipment of
 * every mission: its radio on the table, its antenna on the grass and what holds the antenna up. Meters, in the axes of the yard: the player looks along -z.
 */

import { type BenchPlace, EQUIPMENT } from '@app/ham/ui/bench3d/places';
import parts from '@app/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout, Spot, Vec3 } from '@app/site3d/layout/site-layout';
import { bareRoom, type Companions, inRoom, withPieces } from './mission-equipment';
import layout from './yard.layout.json';
import own from './yard-parts.json';

/** By model of an antenna or a radio: what holds it up or feeds it */
export const YARD_COMPANIONS: Companions = {
  'wire-dipole': ['wire-post-1', 'wire-post-2'],
  'yagi-sat': ['tripod'],
  'vertical-outdoor': ['mast-raised'],
  'hf-radio': ['hf-battery'],
};
/** Everything in the file: the yard and the equipment of every mission */
export const yardFile = layout as unknown as SiteLayout;
/** The yard before a mission puts anything out */
export const yardLayout = bareRoom(yardFile, YARD_COMPANIONS);
export const yardCatalog = { ...parts, ...own } as unknown as PartsCatalog;

const ROOM = 'yard';
/** Item of the layout that is the mast with its sections up */
export const RAISED_MAST = 'mast-raised';
/** Items the wire hangs from */
export const POST = 'wire-post-';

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

/** Where the table and the antennas stood when the ways above were chosen */
const TABLE: Vec3 = [0, 0, -0.93];
const ANTENNAS: Readonly<Record<string, { at: Vec3 /** Points of the cable that hang from the antenna or run down its mast */; near: number }>> = {
  'wire-dipole': { at: [0.4, 3.5, -5.6], near: 4 },
  'yagi-sat': { at: [1.75, 1.79, -3], near: 5 },
  'vertical-outdoor': { at: [1.9, 4.97, -3.7], near: 6 },
};
/** How many points of a cable are at the table, and how many before them take up a move of it */
const AT_TABLE = 3;
const TAKES_UP = 4;

const moveOf = (layout: SiteLayout, part: string, was: Vec3): Vec3 => {
  const item = layout.items.find((i) => i.part === part);
  const at = item ? inRoom(layout, item).at : was;

  return [at[0] - was[0], at[1] - was[1], at[2] - was[2]];
};
const isMoved = (by: Vec3): boolean => by.some((n) => Math.abs(n) > 1e-6);
const share = (n: number): number => Math.min(1, Math.max(0, n));

/** The ways again for the table and the antennas where they stand: both ends go along, and the part on the lawn takes up the difference */
export function feedsTo(room: SiteLayout, file: SiteLayout = yardFile): Readonly<Record<string, readonly Vec3[]>> {
  const table = moveOf(room, 'bench', TABLE);

  return Object.fromEntries(
    Object.entries(FEEDS).map(([model, points]) => {
      const { at: was, near } = ANTENNAS[model];
      const antenna = moveOf(file, `${EQUIPMENT}${model}`, was);
      if (!isMoved(table) && !isMoved(antenna)) return [model, points];
      const last = points.length - AT_TABLE;

      return [
        model,
        points.map((at, i): Vec3 => {
          const [t, a] = [share(1 - (last - i) / (TAKES_UP + 1)), share(1 - (i - near + 1) / (last - near + 1))];

          // The lawn is flat: the lower a point is, the less a new height of the antenna moves it
          return [at[0] + table[0] * t + antenna[0] * a, at[1] + table[1] * t + antenna[1] * a * share(at[1] / points[0][1]), at[2] + table[2] * t + antenna[2] * a];
        }),
      ];
    })
  );
}

/** The yard with the equipment of a mission in it */
export const withYardEquipment = (room: SiteLayout, models: Iterable<string | null>): SiteLayout => withPieces(room, yardFile, models, YARD_COMPANIONS);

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
