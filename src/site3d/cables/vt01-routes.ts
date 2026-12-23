import type { Vec3 } from '../layout/site-layout';
import type { CableKind, CableRoute, ConnectorId } from './format';
import type { Fittings, SocketRow } from './routes';

const SIGNAL: readonly CableKind[] = ['rx', 'ref', 'rf', 'lan', 'data', 'fiber', 'stack', 'usb', 'video'];
const DRIVE: readonly CableKind[] = ['tx', 'control', 'ground'];
const MAINS: readonly CableKind[] = ['power', 'dc'];
const WEAK: readonly CableKind[] = [...SIGNAL, ...DRIVE];
const ALL: readonly CableKind[] = [...WEAK, ...MAINS];

const route = (
  id: string,
  type: CableRoute['type'],
  path: readonly Vec3[],
  width: number,
  depth: number,
  kinds: readonly CableKind[],
  more: Partial<CableRoute> = {}
): CableRoute => ({
  id,
  room: 'station',
  type,
  path,
  width,
  depth,
  kinds,
  ...more,
});

/** The places for cables inside one open rack, in the rack's own coordinates */
export function rackRoutes(rack: string, brushes: readonly string[]): CableRoute[] {
  const on = { on: rack };

  return [
    route(
      `${rack}:signal lacing`,
      'lacing',
      [
        [0.2395, 0.03, -0.645],
        [0.2395, 1.85, -0.645],
      ],
      0.178,
      0.0296,
      SIGNAL,
      { ...on, joins: [`${rack}:signal roof`] }
    ),
    route(
      `${rack}:drive lacing`,
      'lacing',
      [
        [-0.2395, 0.03, -0.645],
        [-0.2395, 1.85, -0.645],
      ],
      0.178,
      0.0296,
      DRIVE,
      { ...on, joins: [`${rack}:drive roof`] }
    ),
    route(
      `${rack}:mains lacing A`,
      'lacing',
      [
        [0.198, 0.03, -0.782],
        [0.198, 1.85, -0.782],
      ],
      0.082,
      0.0148,
      MAINS,
      { ...on, joins: [`${rack}:mains roof A`] }
    ),
    route(
      `${rack}:mains lacing B`,
      'lacing',
      [
        [-0.18, 0.03, -0.782],
        [-0.18, 1.85, -0.782],
      ],
      0.082,
      0.045,
      MAINS,
      { ...on, joins: [`${rack}:mains roof B`] }
    ),
    route(
      `${rack}:front edge left`,
      'lacing',
      [
        [-0.233, 0.1, 0.045],
        [-0.233, 1.86, 0.045],
      ],
      0.02,
      0.0148,
      WEAK,
      on
    ),
    route(
      `${rack}:front edge right`,
      'lacing',
      [
        [0.233, 0.1, 0.045],
        [0.233, 1.86, 0.045],
      ],
      0.02,
      0.0148,
      WEAK,
      on
    ),
    route(
      `${rack}:signal roof`,
      'pass',
      [
        [0.19, 1.9, -0.415],
        [0.19, 1.95, -0.415],
      ],
      0.184,
      0.045,
      SIGNAL,
      on
    ),
    route(
      `${rack}:drive roof`,
      'pass',
      [
        [-0.19, 1.9, -0.415],
        [-0.19, 1.95, -0.415],
      ],
      0.184,
      0.045,
      DRIVE,
      on
    ),
    route(
      `${rack}:mains roof A`,
      'pass',
      [
        [0.19, 1.9, -0.675],
        [0.19, 1.95, -0.675],
      ],
      0.144,
      0.045,
      MAINS,
      on
    ),
    route(
      `${rack}:mains roof B`,
      'pass',
      [
        [-0.19, 1.9, -0.675],
        [-0.19, 1.95, -0.675],
      ],
      0.144,
      0.045,
      MAINS,
      on
    ),
    ...brushes.map((b) =>
      route(
        `${b}:brush`,
        'pass',
        [
          [0, 0, 0.05],
          [0, 0, -0.12],
        ],
        0.4,
        0.031,
        WEAK,
        { on: b, joins: [`${rack}:signal lacing`, `${rack}:drive lacing`] }
      )
    ),
  ];
}

const position = (desk: string, top: number, sockets: string): CableRoute[] => [
  route(
    `${desk}:tray`,
    'tray',
    [
      [-0.6, top - 0.11, -0.32],
      [0.6, top - 0.11, -0.32],
    ],
    0.075,
    0.03,
    ALL,
    { on: desk, joins: [sockets, `${desk}:grommet left`, `${desk}:grommet right`] }
  ),
  route(
    `${desk}:grommet left`,
    'pass',
    [
      [-0.56, top - 0.05, -0.3],
      [-0.56, top + 0.01, -0.3],
    ],
    0.045,
    0.045,
    ALL,
    { on: desk }
  ),
  route(
    `${desk}:grommet right`,
    'pass',
    [
      [0.56, top - 0.05, -0.3],
      [0.56, top + 0.01, -0.3],
    ],
    0.045,
    0.045,
    ALL,
    { on: desk }
  ),
];

/** The routes of the shelter of the 9-meter station, from station.py and ops_room.py */
export const vt01Routes = (rack: string, brushes: readonly string[]): CableRoute[] => [
  ...rackRoutes(rack, brushes),
  route(
    'ladder',
    'ladder',
    [
      [0.06, 2.252, -0.355],
      [3.9, 2.252, -0.355],
    ],
    0.19,
    0.0225,
    WEAK,
    { joins: [`${rack}:signal roof`, `${rack}:drive roof`, 'wall tray'] }
  ),
  route(
    'wall tray',
    'tray',
    [
      [0.06, 2.214, -0.48],
      [0.06, 2.214, -0.56],
    ],
    0.08,
    0.0296,
    WEAK,
    { joins: ['wall duct'] }
  ),
  route(
    'wall duct',
    'duct',
    [
      [0.06, 2.2, -0.56],
      [0.06, 2.2, -1.57],
      [-2.745, 2.2, -1.57],
      [-2.745, 1.17, -1.57],
    ],
    0.08,
    0.045,
    WEAK,
    { joins: ['desk edge'] }
  ),
  route(
    'raceway',
    'duct',
    [
      [-2.745, 2.2, -1.57],
      [-3.9, 2.2, -1.57],
      [-5.0, 2.2, -2.79],
      [-6.6, 2.2, -2.79],
    ],
    0.08,
    0.045,
    WEAK
  ),
  route(
    'display drop',
    'duct',
    [
      [-6.6, 2.2, -2.79],
      [-6.6, 1.95, -2.79],
    ],
    0.08,
    0.045,
    WEAK
  ),
  route(
    'position 2 drop',
    'duct',
    [
      [-5.71, 2.2, -2.79],
      [-5.71, 0.33, -2.79],
    ],
    0.08,
    0.045,
    WEAK
  ),
  route(
    'position 1 drop',
    'duct',
    [
      [-6.6, 2.2, -2.79],
      [-7.43, 2.2, -2.79],
      [-7.43, 0.33, -2.79],
    ],
    0.08,
    0.045,
    WEAK
  ),
  route(
    'desk edge',
    'floor',
    [
      [-3.85, 0.766, -1.47],
      [-1.99, 0.766, -1.47],
    ],
    0.075,
    0.015,
    ALL,
    { joins: ['bench edge'] }
  ),
  route(
    'bench edge',
    'floor',
    [
      [-1.83, 0.926, -1.47],
      [-0.17, 0.926, -1.47],
    ],
    0.075,
    0.015,
    ALL
  ),
  ...position('sit-stand-desk.1', 0.737, 'position 1 drop'),
  ...position('sit-stand-desk-up.2', 1.03, 'position 2 drop'),
];

const row = (connector: ConnectorId, x: number, y: number, z: number, step: number, count: number): SocketRow => ({
  connector,
  first: [x, y, z],
  step: [step, 0, 0],
  out: [0, 0, 1],
  count,
});

export const VT01_FITTINGS: Fittings = {
  outlets: {
    'room:Overhead outlets': { connector: 'nema-5-20r', first: [1.37, 2.48, -0.594], step: [0.09, 0, 0], out: [0, -1, 0], count: 10, pair: [0, 0, -0.052] },
    'room:Desk power outlets': row('nema-5-15r', -2.895, 1.13, -1.553, 0.04, 4),
    'ops-room:Position 1 outlets': row('nema-5-15r', -7.594, 0.3, -2.755, 0.06, 5),
    'ops-room:Position 2 outlets': row('nema-5-15r', -5.874, 0.3, -2.755, 0.06, 5),
    'ops-room:Display outlets': row('nema-5-15r', -6.637, 1.93, -2.766, 0.06, 1),
  },
  wallSockets: {
    'wall duct': [row('rj45', -2.7, 1.144, -1.553, 0.024, 4), row('bnc', -2.7, 1.112, -1.545, 0.04, 3)],
    'position 1 drop': [row('rj45', -7.286, 0.3, -2.755, 0.034, 2)],
    'position 2 drop': [row('rj45', -5.566, 0.3, -2.755, 0.034, 2)],
    'display drop': [row('rj45', -6.569, 1.93, -2.766, 0.034, 1)],
  },
  exits: ['ladder'],
};
