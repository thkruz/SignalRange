import type { AntennaConfig } from '@app/equipment/antenna/antenna-configs';
import { siteOfStation } from '@app/site3d/sites';

export type Triple = readonly [number, number, number];

/** One fixed camera in the yard. Positions are meters from the first dish: x east, y up, z south. */
export interface CctvCamera {
  /** Shown on the picture, as a camera would burn it in */
  label: string;
  /** Shown on the monitor's selector button */
  button: string;
  from: Triple;
  to: Triple;
  fov: number;
}

/** A dish in the yard. The first one in the list follows the game; the others are other customers' and stay put. */
export interface CctvDish {
  /** File under public/cctv/ */
  model: string;
  /** Meters from the first dish */
  east: number;
  north: number;
  /** Side of the concrete pad, meters */
  pad: number;
  azimuth: number;
  elevation: number;
  polarization: number;
  /** Radio equipment bolted to it, by model name in shared/units/ */
  units?: readonly CctvDishUnit[];
}

/** A place on an antenna at azimuth 0, elevation 0: meters, x east, y up, z south. `turn` is radians, counterclockwise seen from above. */
export interface CctvDishUnit {
  name: string;
  on: 'Azimuth' | 'Elevation';
  at: Triple;
  turn?: number;
}

/** A loose piece from the kit. `turn` is radians, counterclockwise seen from above; unturned pieces face south. */
export interface CctvPiece {
  name: string;
  east: number;
  north: number;
  up?: number;
  turn?: number;
}

/** A parked car, van or truck. Unturned, its nose points north. */
export interface CctvVehicle extends CctvPiece {
  /** Body color, linear red, green, blue */
  paint: Triple;
  /** Meters from its middle to the front wheels */
  nose: number;
  /** Hours of the day (by the sun) when it is here, past midnight if the first is the later; left out, somebody is always on watch */
  shift?: readonly [number, number];
  /** Parked where it would fill the window of the rooms: the cameras show it, the window does not */
  isBeforeWindow?: boolean;
}

/** Plants or stones strewn outside the fence, between `reach` meters from the middle of the yard */
export interface CctvGrowth {
  /** Which pieces of the kit, picked at random */
  pieces: readonly string[];
  count: number;
  reach: readonly [number, number];
  size: readonly [number, number];
  /** Stones cast shadows, stand still and stick out of the snow */
  isStone?: boolean;
}

export interface CctvSite {
  /** Folder under public/cctv/ with what only this station has */
  assets: string;
  /** The antenna the first dish shows. Fitted with another, the station has no picture of it. */
  antenna: Pick<AntennaConfig, 'band' | 'diameter'>;
  latitude: number;
  longitude: number;
  /** The fence, meters from the first dish */
  yard: { west: number; east: number; south: number; north: number; gateNorth: number };
  /** 'own' means the yard model brings its fence */
  fence: 'chain-link' | 'stone' | 'own';
  ground: {
    /** Texture outside the fence, and the two colors it varies between */
    field: 'grass' | 'duff' | 'moor';
    tint: readonly [Triple, Triple];
    /** Mean color of the land, for light bounced from below */
    far: Triple;
    /** Meters from the middle of the yard where the ground gives way to the panorama */
    fade: readonly [number, number];
    /** Middle of the picture with the baked ground shade, where that is not the middle of the yard; meters from the first dish */
    shadeAt?: { east: number; north: number };
    /** Wheel tracks loop round the dish at about this radius, meters */
    trackRadius: number;
  };
  plants: {
    field: readonly CctvGrowth[];
    /** Tufts along the fence, and weeds in the gravel */
    byFence: number;
    weeds: number;
    /** Multiplies the leaf color, from fresh to dry */
    fresh: Triple;
    dry: Triple;
  };
  climate: {
    /** Days of the year when snow lies; null where it only lies for a day after a fall */
    snow: { startsDay: number; fullDay: number; thawsDay: number; goneDay: number } | null;
    /** Usual share of cloud in fair weather, 0 to 1 */
    cloudiness: number;
    /** 0 to 1: how wet things are when it is not raining */
    damp: number;
  };
  /** Meters from the cameras down to the sea; null inland */
  sea: number | null;
  /** Where the equipment shelter stands, when it is not where the yard model puts it. `turn` as for a piece. */
  shelter?: { east: number; north: number; turn: number };
  /** Where the rooms are when the yard's own building holds them: the window looks out from here. No shelter is moved. */
  roomsAt?: { east: number; north: number; turn: number };
  /** Station id, where there are rooms */
  station?: string;
  /** Folder under public/cctv/ with the rooms inside the shelter; left out, the station has yard cameras only */
  rooms?: string;
  /** Yard lamps on their poles, which light the yard after dark */
  lamps: readonly { from: Triple; to: Triple }[];
  pieces: readonly CctvPiece[];
  /** Equipment outdoors, by model name: light copies in shared/units/ of what the level editor offers */
  units: readonly CctvPiece[];
  /** Pressed-down gravel where people park, and the way there from the gate as east, north */
  parking: { east: number; north: number; width: number; depth: number; way: readonly (readonly [number, number])[] };
  vehicles: readonly CctvVehicle[];
  /** Things people left standing about; they rest on the ground */
  clutter: readonly CctvPiece[];
  /** Dead leaves blown into the yard */
  leaves: number;
  /** Poles of the power line, meters from the first dish: east, north */
  powerLine: readonly (readonly [number, number])[];
  dishes: readonly CctvDish[];
  cameras: readonly CctvCamera[];
  /**
   * Hours to add to the scenario clock to get real UTC, for the daylight only. The NATS missions are written in
   * station time ("It's 2 AM", clock 02:15:00) although the console labels that clock UTC. Taken as real UTC, the
   * 8 o'clock morning shift would be in the dark. The European missions do use UTC.
   */
  clockToUtcHours: number;
}

/** A piece fixed to a building: `along` meters right of its middle and `out` in front of it, before turning */
function onBuilding(name: string, at: { east: number; north: number; turn: number }, along: number, out: number, up = 0.93): CctvPiece {
  const [c, s] = [Math.cos(at.turn), Math.sin(at.turn)];

  return { name, east: at.east + along * c + out * s, north: at.north + along * s - out * c, up, turn: at.turn };
}

/** Lamp head at the top of a pole (see light_pole in the art folder), leaning toward `aim`; both east, north */
function poleLamp(east: number, north: number, aim: readonly [number, number]): CctvSite['lamps'][number] {
  const [dx, dy] = [aim[0] - east, aim[1] - north];
  const reach = 0.8 / Math.hypot(dx, dy);

  return { from: [east + dx * reach, 6.98, -(north + dy * reach)], to: [east + dx * 0.55, 0, -(north + dy * 0.55)] };
}

/** Turned so that the window of the operations room looks at the antennas, with its cable entry at the end of the trench */
/** The timing and the cellular antenna on the back plate at the `top` of a mast, 17 cm to either side of it */
function onMast(at: { east: number; north: number; turn: number }, top: number, along = 0, out = 0): CctvPiece[] {
  return [onBuilding('gps-antenna', at, along - 0.17, out + 0.048, top - 0.25), onBuilding('lte-antenna', at, along + 0.17, out + 0.048, top - 0.15)];
}

/** Radio units of the 4 m tracker: the hub unit on the rails of the left arm, the rest on the plate behind the dish */
const UNITS_ON_DISH: readonly CctvDishUnit[] = [
  { name: 'ku-hub', on: 'Azimuth', at: [-1.043, 3.15, 0], turn: -Math.PI / 2 },
  { name: 'ku-sspa', on: 'Elevation', at: [-0.15, 3.99, 0.336] },
  { name: 'ku-buc', on: 'Elevation', at: [0.15, 4.03, 0.3] },
  { name: 'ku-reject', on: 'Elevation', at: [0.15, 3.85, 0.213] },
  { name: 'ku-lnb', on: 'Elevation', at: [0.15, 3.85, 0.319], turn: -Math.PI / 2 },
];

const VERMONT_SHELTER = { east: -16.4, north: 12.1, turn: 0.7 };
const MAINE_SHELTER = { east: -12, north: 14.2, turn: -0.12 };
const GALWAY_HOUSE = { east: -10.5, north: 12.2, turn: 0 };
const SHETLAND_CABIN = { east: -6.4, north: 7.6, turn: -0.12 };
const GROUND = -0.12;

const VERMONT: CctvSite = {
  assets: 'vermont/',
  antenna: { band: 'C', diameter: 9 },
  latitude: 44.5588,
  longitude: -72.5778,
  yard: { west: -30, east: 40, south: -24, north: 24, gateNorth: -6 },
  fence: 'chain-link',
  ground: {
    field: 'grass',
    tint: [
      [0.3, 0.47, 0.15],
      [0.5, 0.57, 0.24],
    ],
    far: [0.13, 0.15, 0.07],
    fade: [56, 95],
    shadeAt: { east: 8, north: 0 },
    trackRadius: 11.6,
  },
  plants: {
    field: [{ pieces: ['meadow0', 'meadow1'], count: 11500, reach: [24, 64], size: [0.7, 1.4] }],
    byFence: 1800,
    weeds: 640,
    fresh: [1.5, 1.6, 1.3],
    dry: [3.4, 2.5, 1.7],
  },
  climate: { snow: { startsDay: 332, fullDay: 344, thawsDay: 88, goneDay: 105 }, cloudiness: 0.45, damp: 0 },
  sea: null,
  shelter: VERMONT_SHELTER,
  station: 'VT-01',
  rooms: 'vermont/indoor/',
  lamps: [poleLamp(14, 21.5, [14, 0]), poleLamp(-21.5, -21.5, [0, 0]), poleLamp(37.8, 21.5, [28, 2]), poleLamp(38, -11.5, [28, -6]), poleLamp(6, -21.8, [8, 0])],
  pieces: [
    onBuilding('aircon', VERMONT_SHELTER, 0.35, 1.74),
    onBuilding('aircon', VERMONT_SHELTER, 1.55, 1.74),
    { name: 'transformer', east: -9.1, north: 13.6 },
    { name: 'cabinet', east: -7.9, north: 13.6 },
  ],
  units: [
    { name: 'generator', east: -4.6, north: 16.6, up: GROUND, turn: 0.12 },
    onBuilding('utility-meter-us', VERMONT_SHELTER, -1.1, 1.735, GROUND),
    onBuilding('ground-rod', VERMONT_SHELTER, -0.2, 2.05, GROUND),
    ...onMast(VERMONT_SHELTER, 4.5 + GROUND, 4.12, -0.6),
  ],
  parking: {
    east: 7.4,
    north: 17.5,
    width: 10,
    depth: 7,
    way: [
      [42, -6],
      [22, -4],
      [15, 6],
      [11, 12.5],
      [7.4, 15],
    ],
  },
  vehicles: [
    { name: 'pickup', east: 4.6, north: 17.6, turn: 0.05, nose: 1.8, paint: [0.62, 0.62, 0.6], shift: [15.5, 8.5] },
    // Out at the small dish during the working day
    { name: 'pickup', east: 9.4, north: -12.6, turn: -1.05, nose: 1.8, paint: [0.62, 0.62, 0.6], shift: [8.5, 15.5] },
    { name: 'wagon_us', east: 10.4, north: 17.2, turn: -0.06, nose: 1.4, paint: [0.035, 0.07, 0.05], shift: [6.5, 18.5] },
  ],
  clutter: [
    { name: 'tie', east: 4.6, north: 20.9, turn: 0.03 },
    { name: 'tie', east: 7.5, north: 20.8, turn: -0.05 },
    { name: 'tie', east: 10.4, north: 20.9, turn: 0.02 },
    { name: 'parking_sign', east: 7.5, north: 21.6, turn: 0.04 },
    { name: 'reel', east: -8.6, north: 9.6, turn: 0.7 },
    { name: 'pallets', east: -10.9, north: 9.2, turn: 0.28 },
    { name: 'cone', east: 6.3, north: 4.9 },
    { name: 'cone', east: 19.2, north: 3.1 },
    { name: 'barrel', east: -27.6, north: 17.6 },
    { name: 'tire', east: -26.9, north: 18.8, turn: 1 },
    { name: 'trash_can', east: -10.6, north: 14.1, turn: 2 },
    { name: 'picnic_table', east: -17.5, north: 19.8, turn: 0.35 },
    { name: 'ladder', east: 22.4, north: 5.2, turn: 0.6 },
  ],
  leaves: 520,
  powerLine: [-62, -24, 14, 52, 90, 128].map((x) => [x, 33 - x * 0.12] as const),
  dishes: [
    { model: 'shared/vortek-9m.glb', east: 0, north: 0, pad: 6.706, azimuth: 153.1, elevation: 35.1, polarization: 0 },
    { model: 'vermont/vertigo-7m.glb', east: 29.5, north: 0.5, pad: 5.2, azimuth: 219.9, elevation: 30.4, polarization: 25 },
    { model: 'vermont/snowglobe-3m7.glb', east: 32, north: -16.5, pad: 6.4, azimuth: 0, elevation: 0, polarization: 0 },
    { model: 'vermont/sidelobe-2m4.glb', east: 13, north: -16.5, pad: 2.4, azimuth: 200.1, elevation: 36.7, polarization: 15 },
  ],
  cameras: [
    { label: 'CAM 01  ANTENNA', button: 'Antenna', from: [1.8, 3.4, 15.5], to: [-2.4, 4.2, 0], fov: 50 },
    { label: 'CAM 02  PEDESTAL', button: 'Pedestal', from: [4.6, 2.2, 6.2], to: [0, 4.0, 0.3], fov: 58 },
    { label: 'CAM 03  YARD SW', button: 'Yard SW', from: [-21.4, 6.2, 20.6], to: [14, 3.0, 2], fov: 50 },
    { label: 'CAM 04  YARD S', button: 'Yard S', from: [6, 5.6, 21], to: [15, 3.1, -3], fov: 84 },
  ],
  clockToUtcHours: 5,
};

/** Backup station: a clearing in the spruce woods */
const MAINE: CctvSite = {
  assets: 'maine/',
  antenna: { band: 'C', diameter: 9 },
  latitude: 45.215214,
  longitude: -68.785507,
  yard: { west: -22, east: 26, south: -19, north: 23, gateNorth: -7 },
  fence: 'chain-link',
  ground: {
    field: 'duff',
    tint: [
      [0.5, 0.47, 0.4],
      [0.72, 0.68, 0.52],
    ],
    far: [0.06, 0.07, 0.04],
    fade: [36, 47],
    trackRadius: 11,
  },
  plants: {
    field: [
      { pieces: ['meadow0', 'meadow1'], count: 2600, reach: [22, 44], size: [0.5, 1.1] },
      { pieces: ['rock0', 'rock1', 'rock2'], count: 46, reach: [30, 46], size: [0.35, 1.1], isStone: true },
    ],
    byFence: 1300,
    weeds: 420,
    fresh: [1.35, 1.5, 1.2],
    dry: [3.0, 2.2, 1.5],
  },
  climate: { snow: { startsDay: 325, fullDay: 340, thawsDay: 95, goneDay: 112 }, cloudiness: 0.5, damp: 0.1 },
  sea: null,
  lamps: [poleLamp(6, 20.5, [4, 0]), poleLamp(-20, -8, [0, 0]), poleLamp(23.8, -11, [14, -8]), poleLamp(4, -17, [2, 0])],
  pieces: [
    onBuilding('aircon', MAINE_SHELTER, 0.35, 1.74),
    onBuilding('aircon', MAINE_SHELTER, 1.55, 1.74),
    { name: 'transformer', east: -5.6, north: 15.6 },
    { name: 'cabinet', east: -6.8, north: 15.6 },
  ],
  units: [
    { name: 'generator', east: -15.2, north: 1.6, up: GROUND, turn: 1.57 },
    onBuilding('utility-meter-us', MAINE_SHELTER, -1.1, 1.735, GROUND),
    onBuilding('ground-rod', MAINE_SHELTER, -0.2, 2.05, GROUND),
    ...onMast({ east: -3.6, north: 14.6, turn: 0 }, 3.2),
  ],
  parking: {
    east: 13.6,
    north: 6.4,
    width: 12.6,
    depth: 6.6,
    way: [
      [28, -7],
      [20, -6],
      [15.4, -2],
      [13.4, 4],
    ],
  },
  vehicles: [
    { name: 'pickup', east: 9.8, north: 6.4, turn: -0.04, nose: 1.8, paint: [0.05, 0.1, 0.2] },
    { name: 'wagon_us', east: 12.7, north: 6.5, turn: 0.05, nose: 1.4, paint: [0.26, 0.035, 0.03], shift: [6, 17.5] },
    { name: 'covered_car', east: 17.6, north: 6.6, turn: 0.08, nose: 1.3, paint: [1, 1, 1] },
  ],
  clutter: [
    { name: 'grit_bin', east: 20.6, north: 8.4, turn: -0.1 },
    { name: 'pallets', east: -8.8, north: 8.8, turn: -0.2 },
    { name: 'reel', east: -11.4, north: 8.2, turn: 0.5 },
    { name: 'barrel', east: -18.9, north: 12.6 },
    { name: 'barrel', east: -18.8, north: 11.8, turn: 1.3 },
    { name: 'tire', east: -18.4, north: 10.8, turn: 2 },
    { name: 'cone', east: 5.6, north: -4.7 },
    { name: 'cone', east: 13.2, north: -9.9 },
    { name: 'hand_truck', east: -8.1, north: 12.4, turn: 0.4 },
    { name: 'picnic_table', east: 20.8, north: 16.2, turn: 0.2 },
  ],
  leaves: 700,
  powerLine: [
    [72, -14.5],
    [36, -13],
    [22, 27.5],
    [-5, 27.5],
  ],
  dishes: [
    { model: 'shared/vortek-9m.glb', east: 0, north: 0, pad: 6.706, azimuth: 157.5, elevation: 35.6, polarization: 0 },
    { model: 'maine/sidelobe-2m4.glb', east: 15, north: -12.5, pad: 2.4, azimuth: 205.4, elevation: 34.2, polarization: 18 },
  ],
  cameras: [
    { label: 'CAM 01  ANTENNA', button: 'Antenna', from: [1.8, 3.4, 15.5], to: [-2.4, 4.2, 0], fov: 50 },
    { label: 'CAM 02  PEDESTAL', button: 'Pedestal', from: [4.6, 2.2, 6.2], to: [0, 4.0, 0.3], fov: 58 },
    { label: 'CAM 03  YARD SW', button: 'Yard SW', from: [-13.4, 6.0, 18.2], to: [6, 2.8, -4], fov: 60 },
    { label: 'CAM 04  OPERATIONS', button: 'Operations', from: [22.6, 5.2, 8.5], to: [6, 2.6, -11], fov: 66 },
  ],
  clockToUtcHours: 5,
};

/** Teleport among stone-walled fields that run down to Galway Bay */
const GALWAY: CctvSite = {
  assets: 'galway/',
  station: 'GW-01',
  rooms: 'galway/indoor/',
  // Half a meter in front of the building, so that its door frame, wall lamp and gutter stay behind the glass
  roomsAt: { east: -6.55, north: 10.5, turn: 0 },
  antenna: { band: 'Ku', diameter: 4 },
  latitude: 53.27,
  longitude: -9.05,
  yard: { west: -22, east: 24, south: -18, north: 20, gateNorth: -6 },
  fence: 'stone',
  ground: {
    field: 'grass',
    tint: [
      [0.32, 0.5, 0.18],
      [0.48, 0.6, 0.27],
    ],
    far: [0.1, 0.13, 0.06],
    fade: [40, 62],
    trackRadius: 8,
  },
  plants: {
    field: [{ pieces: ['meadow0', 'meadow1'], count: 9000, reach: [19, 56], size: [0.4, 1.0] }],
    byFence: 1500,
    weeds: 560,
    fresh: [1.2, 1.7, 1.0],
    dry: [2.2, 2.2, 1.3],
  },
  climate: { snow: null, cloudiness: 0.65, damp: 0.25 },
  sea: 13,
  lamps: [poleLamp(4.5, 17.4, [2, 0]), poleLamp(-20, -9, [0, 0]), poleLamp(21.8, 3, [12, 2]), poleLamp(3, -16, [1, 0])],
  pieces: [
    onBuilding('aircon', { east: -10.5, north: 12.2, turn: Math.PI / 2 }, -0.9, 6.8),
    onBuilding('aircon', { east: -10.5, north: 12.2, turn: Math.PI / 2 }, 0.9, 6.8),
    { name: 'transformer', east: -18.6, north: 5.0, turn: Math.PI / 2 },
    { name: 'cabinet', east: -18.6, north: 3.8, turn: Math.PI / 2 },
  ],
  units: [
    { name: 'generator', east: -17.6, north: -2.5, up: GROUND, turn: 1.57 },
    onBuilding('utility-meter-eu', GALWAY_HOUSE, 2.75, 3.1, GROUND),
    onBuilding('ground-rod', GALWAY_HOUSE, 3.4, 3.4, GROUND),
    ...onMast({ east: -1.4, north: 13.2, turn: 0 }, 3.4),
  ],
  parking: {
    east: -13.8,
    north: 6,
    width: 7.4,
    depth: 6.4,
    way: [
      [26, -6],
      [8, -7],
      [-7, -6],
      [-12.6, -1],
      [-13.8, 4],
    ],
  },
  vehicles: [
    { name: 'van', east: -15.3, north: 5.9, turn: 0.03, nose: 1.8, paint: [0.66, 0.67, 0.66], isBeforeWindow: true },
    { name: 'wagon_ie', east: -12.3, north: 6.1, turn: -0.05, nose: 1.4, paint: [0.05, 0.12, 0.26], shift: [7, 19], isBeforeWindow: true },
  ],
  clutter: [
    { name: 'wheelie_bin', east: -19.8, north: 7.2, turn: 1.5 },
    { name: 'wheelie_bin', east: -19.7, north: 8.0, turn: 1.7 },
    { name: 'grit_bin', east: -9.6, north: 8.2, turn: 0.05 },
    { name: 'pallets', east: 4.8, north: -13.6, turn: 0.4 },
    { name: 'reel', east: 7.6, north: -13.8, turn: -0.4 },
    { name: 'cone', east: 3.9, north: 3.4 },
    { name: 'cone', east: 11.4, north: -8.7 },
    { name: 'tire', east: -19.6, north: -12.4, turn: 1 },
    { name: 'barrel', east: -20, north: -13.4 },
    { name: 'picnic_table', east: 1.8, north: 16.6, turn: 0.2 },
  ],
  leaves: 60,
  powerLine: [
    [-96, 74],
    [-58, 48],
    [-19, 23.5],
  ],
  dishes: [
    { model: 'shared/leonis-4m.glb', east: 0, north: 0, pad: 4.2, azimuth: 180, elevation: 45, polarization: 0, units: UNITS_ON_DISH },
    { model: 'galway/snowglobe-3m7.glb', east: 13, north: 11, pad: 6.4, azimuth: 0, elevation: 0, polarization: 0 },
    { model: 'galway/sidelobe-2m4.glb', east: 13.5, north: -11, pad: 2.4, azimuth: 167.6, elevation: 28.1, polarization: -8 },
  ],
  cameras: [
    { label: 'CAM 01  TRACKER', button: 'Tracker', from: [2.2, 2.9, 9.4], to: [-1.6, 3.3, 0], fov: 52 },
    { label: 'CAM 02  PEDESTAL', button: 'Pedestal', from: [3.3, 2.0, 3.9], to: [0, 3.2, 0], fov: 60 },
    { label: 'CAM 03  BAY', button: 'Bay', from: [7.6, 6.0, -16.6], to: [0, 2.6, 4], fov: 60 },
    { label: 'CAM 04  YARD SW', button: 'Yard SW', from: [-19.6, 5.6, 15.4], to: [5, 2.4, -5], fov: 62 },
  ],
  clockToUtcHours: 0,
};

/** Remote site on open moor above a voe */
const SHETLAND: CctvSite = {
  assets: 'shetland/',
  antenna: { band: 'Ku', diameter: 4 },
  latitude: 60.15,
  longitude: -1.15,
  yard: { west: -13, east: 17, south: -13, north: 14, gateNorth: -4 },
  fence: 'own',
  ground: {
    field: 'moor',
    tint: [
      [0.72, 0.68, 0.55],
      [1.0, 0.95, 0.76],
    ],
    far: [0.1, 0.09, 0.06],
    fade: [34, 56],
    trackRadius: 5.6,
  },
  plants: {
    field: [
      { pieces: ['heather0', 'heather1', 'heather2'], count: 1500, reach: [13, 48], size: [0.6, 1.4] },
      { pieces: ['meadow0', 'meadow1'], count: 5200, reach: [13, 48], size: [0.4, 0.95] },
      { pieces: ['rock0', 'rock1', 'rock2'], count: 110, reach: [16, 52], size: [0.25, 1.0], isStone: true },
    ],
    byFence: 700,
    weeds: 300,
    fresh: [1.7, 1.6, 1.0],
    dry: [3.0, 2.2, 1.3],
  },
  climate: { snow: null, cloudiness: 0.7, damp: 0.3 },
  sea: 16,
  lamps: [poleLamp(5.5, 11.8, [2, 0]), poleLamp(-11, -10, [0, 0])],
  pieces: [onBuilding('aircon', { east: -6.4, north: 7.6, turn: -0.12 + Math.PI / 2 }, 0, 3.24), { name: 'cabinet', east: -10.6, north: 3.6, turn: Math.PI / 2 }],
  units: [
    { name: 'generator', east: -10.3, north: -1.4, up: GROUND, turn: 1.57 },
    onBuilding('utility-meter-eu', SHETLAND_CABIN, -0.3, 1.65, GROUND),
    onBuilding('ground-rod', SHETLAND_CABIN, 0.35, 1.95, GROUND),
    ...onMast({ east: 1.6, north: 9.8, turn: 0 }, 3.0),
  ],
  parking: {
    east: 7.7,
    north: 6.8,
    width: 6.8,
    depth: 6.4,
    way: [
      [19, -4],
      [12, -3],
      [8.8, 1.5],
      [7.7, 5],
    ],
  },
  vehicles: [
    { name: 'wagon_uk', east: 6.2, north: 6.8, turn: 0.06, nose: 1.4, paint: [0.09, 0.13, 0.08] },
    { name: 'van', east: 9.2, north: 6.7, turn: -0.03, nose: 1.8, paint: [0.66, 0.67, 0.66], shift: [9, 16] },
  ],
  clutter: [
    { name: 'grit_bin', east: 11.9, north: 9.6, turn: -0.2 },
    { name: 'wheelie_bin', east: -11.6, north: 5.1, turn: 1.6 },
    { name: 'pallets', east: 6.2, north: -10.6, turn: 0.3 },
    { name: 'reel', east: -8.6, north: -7.4, turn: 0.9 },
    { name: 'cone', east: 3.8, north: 3.3 },
    { name: 'barrel', east: -11.4, north: -6.6 },
    { name: 'tire', east: 14.6, north: 10.9, turn: 1 },
  ],
  leaves: 0,
  powerLine: [
    [-108, 40],
    [-70, 31],
    [-34, 22],
    [-14.5, 12.5],
  ],
  dishes: [
    { model: 'shared/leonis-4m.glb', east: 0, north: 0, pad: 4.2, azimuth: 180, elevation: 45, polarization: 0, units: UNITS_ON_DISH },
    { model: 'shetland/sidelobe-2m4.glb', east: 9.5, north: -8, pad: 2.4, azimuth: 184.6, elevation: 21.6, polarization: 3 },
  ],
  cameras: [
    { label: 'CAM 01  TRACKER', button: 'Tracker', from: [2.2, 2.9, 9.4], to: [-1.6, 3.3, 0], fov: 52 },
    { label: 'CAM 02  PEDESTAL', button: 'Pedestal', from: [3.3, 2.0, 3.9], to: [0, 3.2, 0], fov: 60 },
    { label: 'CAM 03  VOE', button: 'Voe', from: [-3.4, 5.6, -11.4], to: [4, 2.2, 3], fov: 66 },
    { label: 'CAM 04  YARD SE', button: 'Yard SE', from: [14.4, 5.0, 11], to: [-4, 1.9, -5], fov: 62 },
  ],
  clockToUtcHours: 0,
};

const SITES: Readonly<Record<string, CctvSite>> = { 'VT-01': VERMONT, 'ME-02': MAINE, 'GW-01': GALWAY, 'SH-02': SHETLAND };

/** A station made in the level editor, without a yard of its own yet: its rooms, in the yard of the station it was made from */
function copiedSite(stationId: string): CctvSite | undefined {
  const rooms = siteOfStation(stationId);
  const yard = rooms?.from && (SITES[rooms.from.toUpperCase()] ?? copiedSite(rooms.from));

  return rooms && yard ? { ...yard, station: rooms.station, rooms: rooms.assets.replace(/^cctv\//u, '') } : undefined;
}

/** The camera site that shows this antenna, or null when nobody has put a camera there */
export function cctvSiteFor(stationId: string, antennaIndex: number, antenna: Pick<AntennaConfig, 'band' | 'diameter'> | undefined): CctvSite | null {
  const site = SITES[stationId] ?? copiedSite(stationId);
  if (!site || antennaIndex !== 0) return null;

  return antenna?.band === site.antenna.band && antenna.diameter === site.antenna.diameter ? site : null;
}
