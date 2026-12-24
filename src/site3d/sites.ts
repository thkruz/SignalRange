/**
 * @file sites - The stations that have rooms, one entry each
 * @description What differs from one station's rooms to another's: the layout, the cables, the folder of the models, and
 * the places in the rooms that the code has to know. The game and the level editor read the same list.
 */
import { layAhead } from './cables/laid-ahead';
import type { CableChoices } from './cables/route-cables';
import type { PartKey, SiteLayout, Spot, Vec3 } from './layout/site-layout';

/** Inside faces of the walls, meters */
export interface RoomBox {
  west: number;
  east: number;
  north: number;
  south: number;
  height: number;
}

export interface RoomShape {
  equipment: RoomBox;
  ops: RoomBox & { entryZ: number };
  /** The window of the operations room; sill and head from the floor of the rooms */
  window: { left: number; right: number; sill: number; head: number; glassZ: number };
  door: { x: number; z: number; width: number };
  /** The way round the racks, from the front to the back */
  roundRacks: readonly Vec3[];
  /** Ceiling lights of the equipment room, the racks lit from front and rear, and the lights of the operations room */
  ceilingX: readonly number[];
  rackLightX: readonly number[];
  opsLamps: readonly (readonly [x: number, z: number])[];
  /** `behind` is for whoever stands behind the racks; only rooms with the full look use it */
  reflections: { equipment: Vec3; operations: Vec3; behind?: Vec3 };
  /** Middle of rack 1 */
  rackX: number;
  /** The screens of the player's desk, two corners */
  screens: readonly [Vec3, Vec3];
  /** Where a tag hangs when that is not where one looks from the spot */
  hangs: Readonly<Partial<Record<string, Vec3>>>;
  spots: readonly Spot[];
  /** Where the parts of `spots` stood when these were written. A spot moves by what its part has moved since. */
  written: Readonly<Partial<Record<PartKey, Vec3>>>;
}

export interface StationSite {
  /** Station id, such as VT-01 */
  readonly station: string;
  readonly name: string;
  /** The folder of the room models under public/ */
  readonly assets: string;
  readonly layout: () => Promise<SiteLayout>;
  /** The lanes that were found for the cables, for a page that lays them itself */
  readonly savedChoices: () => Promise<CableChoices>;
  /** The same for a room of the game. It waits until the cables are laid beside the page. */
  readonly choices: () => Promise<CableChoices>;
  /** For which placement the light was baked: see editor/light.ts */
  readonly light: () => Promise<Readonly<Record<PartKey, string>>>;
  readonly rooms: RoomShape;
  /** The room models also hold fixed cables, for the room without the amplifier rack */
  readonly hasModeledCables: boolean;
}

/** A spot close enough to read one unit at the front of rack 1. The view is aimed right of the unit, which leaves the buttons the right of the screen. */
const close = (id: string, name: string, x: number, y: number, part: string): Spot => ({ id, room: 'equipment', name, eye: [x, y, 0.645], look: [x, y, 0.31], part });

/** A slot of a rack on the common line and floor; `middle` in rack units from the bottom */
const slot = (x: number, middle: number): Vec3 => [x, 0.075 + middle * 0.04445, 0.31];

const VERMONT: RoomShape = {
  equipment: { west: -3.9, east: 3.9, north: -1.6, south: 1.6, height: 2.75 },
  ops: { west: -9.42, east: -4.02, north: -2.8, south: 1.6, height: 2.75, entryZ: 0.7 },
  window: { left: -8.52, right: -6.12, sill: 0.95, head: 2.15, glassZ: 1.74 },
  door: { x: -3.96, z: 1, width: 0.92 },
  roundRacks: [
    [2.95, 1.62, 0.95],
    [2.95, 1.6, -1.3],
  ],
  ceilingX: [-2.4, 0.2, 2.6],
  rackLightX: [1.6, 2.275],
  opsLamps: [
    [-7.6, -0.4],
    [-5.6, -0.2],
  ],
  reflections: { equipment: [1, 1.4, 0.75], operations: [-6.6, 1.35, 0.1] },
  rackX: 1.6,
  screens: [
    [-8.1, 0.82, -2.36],
    [-6.84, 1.24, -2.36],
  ],
  hangs: {
    window: [-7.32, 1.75, 1.72],
    racks: [1.6, 1.75, 0.6],
    // Rack 2 stands behind rack 1 from most places, so its tag hangs higher
    'racks-2': [2.27, 1.8, 0.6],
    amplifiers: [2.62, 0.72, 0.5],
    'racks-rear': [2.9, 0.6, 0.9],
    'racks-2-rear': [2.9, 0.9, 0.9],
    bench: [-1.7, 1.45, -1.25],
  },
  spots: [
    { id: 'operations', room: 'operations', name: 'Operations room', eye: [-4.4, 1.62, -0.25], look: [-7.9, 1.15, -0.85] },
    { id: 'window', room: 'operations', name: 'Window', eye: [-7.75, 1.62, 0.62], look: [-7.05, 1.6, 1.74] },
    { id: 'workstation', room: 'operations', name: 'Workstation', eye: [-7.47, 1.18, -1.62], look: [-7.47, 1.04, -2.36], part: 'workstation.1' },
    { id: 'equipment', room: 'equipment', name: 'Equipment room', eye: [3.0, 1.7, 1.5], look: [0.8, 0.8, 0.1] },
    { id: 'racks', room: 'equipment', name: 'Rack 1', eye: [1.35, 1.45, 1.35], look: [1.6, 1.15, 0.35] },
    { id: 'racks-rear', room: 'equipment', name: 'Behind rack 1', eye: [1.72, 1.5, -1.52], look: [1.6, 1.1, -0.55] },
    { id: 'racks-2', room: 'equipment', name: 'Rack 2', eye: [2.1, 1.5, 1.4], look: [2.27, 1.05, 0.35] },
    { id: 'racks-2-rear', room: 'equipment', name: 'Behind rack 2', eye: [2.35, 1.55, -1.5], look: [2.27, 1.2, -0.55] },
    { id: 'amplifiers', room: 'equipment', name: 'Amplifiers', eye: [2.275, 0.892, 0.86], look: [2.275, 0.852, 0.31], part: 'hpa.A' },
    { id: 'bench', room: 'equipment', name: 'Bench', eye: [-1.7, 1.55, 0.2], look: [-1.7, 0.95, -1.15], part: 'spectrum-analyzer' },
    close('gpsdo', 'GPSDO A', 1.66, 1.875, 'gpsdo.A'),
    close('tx-modem', 'Transmit modem 1', 1.66, 1.52, 'tx-modem.1'),
    close('acu', 'Antenna control unit', 1.66, 1.231, 'acu'),
    close('redundancy', 'Redundancy controller', 1.66, 1.075, 'redundancy-controller'),
  ],
  written: {
    'workstation.1': [-8.11, 0.1892, -1.72],
    'hpa.A': slot(2.275, 17.5),
    'spectrum-analyzer': [-2.32, 0.8555, -1.02],
    'gpsdo.A': slot(1.6, 40.5),
    'tx-modem.1': slot(1.6, 32.5),
    acu: slot(1.6, 26),
    'redundancy-controller': slot(1.6, 22.5),
  },
};

/** The sizes of GRM's shells; one rack, no amplifiers */
const GALWAY: RoomShape = {
  equipment: { west: -2.5, east: 2.5, north: -1.6, south: 1.6, height: 2.75 },
  ops: { west: -8.12, east: -2.62, north: -2.6, south: 1.6, height: 2.75, entryZ: 0.75 },
  window: { left: -5, right: -3.2, sill: 0.9, head: 2.15, glassZ: 1.8 },
  door: { x: -2.56, z: 0.75, width: 0.92 },
  roundRacks: [
    [2.0, 1.62, 0.95],
    [2.0, 1.6, -1.3],
  ],
  // A meter to the side of the panel over the rack, as in Vermont: from straight above, the lamp bleaches the unit fronts
  ceilingX: [-1.4, 2.2],
  rackLightX: [1.2],
  opsLamps: [
    [-6.9, -0.4],
    [-4.0, -0.2],
  ],
  reflections: { equipment: [0.6, 1.4, 0.75], operations: [-5.4, 1.35, 0.1], behind: [1.2, 1.25, -1.4] },
  rackX: 1.2,
  screens: [
    [-7.68, 0.82, -0.51],
    [-7.68, 1.24, 0.75],
  ],
  hangs: {
    window: [-4.1, 1.75, 1.78],
    racks: [1.2, 1.75, 0.6],
    'racks-rear': [2.0, 0.6, 0.9],
    bench: [-1.1, 1.45, -1.25],
  },
  spots: [
    { id: 'operations', room: 'operations', name: 'Operations room', eye: [-3.2, 1.62, -0.1], look: [-6.9, 1.15, -0.8] },
    { id: 'window', room: 'operations', name: 'Window', eye: [-5, 1.62, 0.5], look: [-3.75, 1.68, 1.8] },
    { id: 'workstation', room: 'operations', name: 'Workstation', eye: [-6.94, 1.18, 0.12], look: [-7.68, 1.04, 0.12], part: 'workstation.1' },
    { id: 'equipment', room: 'equipment', name: 'Equipment room', eye: [2.2, 1.7, 1.4], look: [0.2, 0.8, 0.0] },
    { id: 'racks', room: 'equipment', name: 'Rack 1', eye: [0.95, 1.45, 1.35], look: [1.2, 1.15, 0.35] },
    { id: 'racks-rear', room: 'equipment', name: 'Behind rack 1', eye: [1.32, 1.5, -1.45], look: [1.2, 1.1, -0.55] },
    { id: 'bench', room: 'equipment', name: 'Bench', eye: [-1.1, 1.55, 0.2], look: [-1.1, 0.95, -1.3], part: 'spectrum-analyzer' },
    close('gpsdo', 'GPS reference', 1.26, 1.875, 'gpsdo.A'),
    close('tx-modem', 'Transmit modem 1', 1.26, 1.52, 'tx-modem.1'),
    close('acu', 'Antenna control unit', 1.26, 1.231, 'acu'),
  ],
  written: {
    'workstation.1': [-7.041, 0.189, 0.76],
    'spectrum-analyzer': [-1.45, 1.0035, -1.11],
    'gpsdo.A': slot(1.2, 40.5),
    'tx-modem.1': slot(1.2, 32.5),
    acu: slot(1.2, 26),
  },
};

function cablesOf(layout: StationSite['layout'], savedChoices: StationSite['savedChoices'], rooms: RoomShape): Pick<StationSite, 'layout' | 'savedChoices' | 'choices' | 'rooms'> {
  return {
    layout,
    savedChoices,
    choices: async () => {
      const [built, choices] = await Promise.all([layout(), savedChoices()]);
      // Only rooms with the full look have a place for reflections behind the racks, and round cables
      await layAhead(built, choices, rooms.reflections.behind !== undefined);

      return choices;
    },
    rooms,
  };
}

/** By the name in the address of the level editor */
export const SITES: Readonly<Record<string, StationSite>> = {
  'vt-01': {
    station: 'VT-01',
    name: 'Vermont',
    assets: 'cctv/vermont/indoor/',
    ...cablesOf(
      async () => (await import('./layout/vt-01.json')).default as unknown as SiteLayout,
      async () => (await import('./layout/vt-01-cables.json')).default as CableChoices,
      VERMONT
    ),
    light: async () => (await import('./layout/vt-01-light.json')).default,
    hasModeledCables: true,
  },
  'gw-01': {
    station: 'GW-01',
    name: 'Galway',
    assets: 'cctv/galway/indoor/',
    ...cablesOf(
      async () => (await import('./layout/gw-01.json')).default as unknown as SiteLayout,
      async () => (await import('./layout/gw-01-cables.json')).default as CableChoices,
      GALWAY
    ),
    light: async () => (await import('./layout/gw-01-light.json')).default,
    hasModeledCables: false,
  },
};

/** The site whose models are in this folder, however the address before it looks */
export function siteOfAssets(folder: string): StationSite {
  const site = Object.values(SITES).find(({ assets }) => folder.endsWith(assets.replace(/^cctv\//u, '')));
  if (!site) throw new Error(`no station has its rooms in ${folder}`);

  return site;
}

/** The room a mission's own station has: the first station of the mission, whatever the console has selected */
export const homeStation = <T>(stations: readonly T[]): T | undefined => stations[0];
