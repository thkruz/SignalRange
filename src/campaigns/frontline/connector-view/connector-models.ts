/**
 * @file connector-models - The six kinds of connector on the campaign 6 sites, each a plug and its socket
 * @description Lengths are centimeters. Both bodies meet at z = 0 with +z out of their own mating face, so a plug is
 * home when it is turned to face the socket at the same place. Sizes follow the published standards: F (3/8-32),
 * CEE 7/7, IEC C13/C14, WR-75 cover flange.
 */

import * as THREE from 'three';
import type { ConnectorCondition, ConnectorType } from './connector-condition';
import type { Finish } from './connector-materials';
import { type Amount, block, disc, Kit, leaned, type Point2, plate, polygon, roundedRect, thread, turned } from './connector-shapes';

export interface ConnectorModel {
  plug: Kit;
  /** Turns and slides apart from the plug */
  nut?: Kit;
  socket: Kit;
  /** Half the width of the mating face: camera, water and crust scale with it */
  size: number;
  /** Half the thickness of the plug, lying down */
  rest: number;
  /** Where the cable leaves the plug, and which way */
  cord?: { from: THREE.Vector3; to: THREE.Vector3; r: number };
  /** Turn of the plug on its axis when it lies on the table */
  roll: number;
  device: { w: number; h: number; d: number; finish: Finish; face: number; hole: THREE.Path; text: string };
}

type Maker = (c: ConnectorCondition) => ConnectorModel;

const LEAN = 15;
const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

interface PinSpec {
  at: Point2;
  r: number;
  from: number;
  to: number;
  finish: Finish;
}

/** How readily powder grows at a place, given the pins it gathers on */
function near(pins: readonly Point2[], c: ConnectorCondition, reach: number, amount: number): Amount {
  if (!c.twoPins || pins.length < 3) {
    return amount;
  }
  const chosen = [pins[1], pins[2]];

  return (p) => amount * (chosen.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < reach) ? 1 : 0.16);
}

function addPin(kit: Kit, pin: PinSpec, c: ConnectorCondition, prone: Amount, bent: number | null): void {
  const { r, from, to } = pin;
  const [x, y] = pin.at;
  const g = turned(
    [
      [r, from - 0.05],
      [r, to - r * 0.9],
      [r * 0.72, to - r * 0.25],
      [r * 0.3, to],
      [0, to],
    ],
    { cut: r * 0.3, around: 28, step: r }
  ).translate(x, y, 0);
  const most = (p: THREE.Vector3): number => (typeof prone === 'number' ? prone : prone(p));
  if (bent !== null && c.bentPin) {
    leaned(g, v(x, y, from), LEAN, bent);
  }
  kit.add(g, pin.finish, (p) => most(p) * (1.15 - 0.5 * ((p.z - from) / (to - from))), 0.6);
}

/** Holes with a gold contact in each */
function contacts(kit: Kit, at: readonly Point2[], r: number, front: number, depth: number, finish: Finish = 'gold'): void {
  for (const [x, y] of at) {
    const tube: Point2[] = [
      [r * 1.02, front - 0.02],
      [r * 0.78, front - 0.03],
      [r * 0.72, front - depth],
    ];
    kit.add(turned(tube, { cut: 0, around: 28 }).translate(x, y, 0), finish, 0.7);
  }
}

function screw(kit: Kit, x: number, y: number, z: number, r: number, turn: number, prone: number): void {
  const slot = roundedRect(r * 1.25, r * 0.24, r * 0.05);
  slot.setFromPoints(slot.getPoints(6).map((p) => p.rotateAround(new THREE.Vector2(), turn)));
  kit.add(plate(disc(r), [slot], z + r * 0.45, r * 0.45, r * 0.12).translate(x, y, 0), 'steel', prone, 0.4);
  kit.add(new THREE.CircleGeometry(r * 0.8, 24).translate(x, y, z + r * 0.12), 'steel', prone);
}

/** Ribbed boot along -z from `z`, down to the cable */
function boot(z: number, r0: number, r1: number, length: number, ribs: number): THREE.BufferGeometry {
  const line: Point2[] = [[r1 * 0.9, z - length]];
  for (let i = 0; i < ribs; i++) {
    const a = 1 - i / ribs;
    const b = 1 - (i + 0.5) / ribs;
    const r = r1 + (r0 - r1) * (1 - a) ** 0.8;
    line.push([r * 1.12, z - length * a], [r * 1.12, z - length * (a - 0.32 / ribs)], [r * 0.97, z - length * (b + 0.02 / ribs)], [r * 0.97, z - length * (b - 0.3 / ribs)]);
  }
  line.push([r0, z - 0.02], [r0 * 0.7, z]);

  return turned(line, { cut: 0.035 });
}

const ring = (n: number, r: number, start = Math.PI / 2): Point2[] =>
  Array.from({ length: n }, (_, i) => [r * Math.cos(start + (i * 2 * Math.PI) / n), r * Math.sin(start + (i * 2 * Math.PI) / n)]);

// ------------------------------------------------------------------ SkyLink cable: round 8-pin plug, power and data

const dataPlug: Maker = (c) => {
  const pins: Point2[] = [[0, 0], ...ring(7, 0.5)];
  const prone = near(pins, c, 0.3, 1);
  const plug = new Kit();
  plug.add(
    turned([
      [1.15, -0.55],
      [1.15, 0],
      [0.92, 0],
      [0.92, 0.5],
      [0.8, 0.5],
      [0.8, -0.05],
    ]),
    'nickel',
    (p) => (c.twoPins ? 0.12 : Math.hypot(p.x, p.y) < 0.87 ? 0.95 : 0.42),
    0.6
  );
  plug.add(new THREE.TorusGeometry(0.93, 0.045, 14, 72).translate(0, 0, 0.07), 'seal', 0, 0.5);
  plug.add(
    turned([
      [0.8, 0],
      [0, 0],
    ]),
    'blackPlastic',
    near(pins, c, 0.24, 0.72),
    0.8
  );
  for (const [i, at] of pins.entries()) {
    plug.add(
      turned(
        [
          [0.125, 0],
          [0.115, 0.045],
          [0.05, 0.045],
        ],
        { cut: 0.012, around: 28 }
      ).translate(at[0], at[1], 0),
      'dielectric',
      near(pins, c, 0.2, 0.5),
      0.7
    );
    addPin(plug, { at, r: 0.068, from: 0.04, to: 0.6, finish: 'gold' }, c, prone, i === 0 ? 1.9 : null);
  }
  plug.add(block(0.2, 0.12, 0.44, 0.02, 0, 0.76, 0.24), 'nickel', 0.5);
  plug.add(
    turned(
      [
        [0.98, -2],
        [1.02, -1.5],
        [1.24, -1.42],
        [1.24, -0.42],
        [1.12, -0.32],
      ],
      { step: 0.04, around: 216, rough: (a, z) => (z < -0.5 && z > -1.34 ? -0.045 * Math.abs(((a * 36) / Math.PI) % 1) : 0) }
    ),
    'anodized',
    0.14,
    0.4
  );
  plug.add(block(0.62, 0.3, 1.05, 0.08, 0, 1.24, -0.82), 'grayPlastic', 0, 0.3);
  for (const z of [-1.05, -0.9, -0.75]) {
    plug.add(block(0.5, 0.06, 0.06, 0.02, 0, 1.4, z), 'grayPlastic');
  }
  plug.add(boot(-1.85, 0.95, 0.42, 2.3, 6), 'rubber', 0, 1);

  const socket = new Kit();
  const holes = pins.map(([x, y]) => disc(0.1, -x, y));
  const corners: Point2[] = [
    [1.25, 1.25],
    [-1.25, 1.25],
    [-1.25, -1.25],
    [1.25, -1.25],
  ];
  socket.add(plate(roundedRect(3.3, 3.3, 0.35), [disc(1.06)], -0.12, 0.2), 'nickel', 0.2, 0.5);
  for (const [i, [x, y]] of corners.entries()) {
    screw(socket, x, y, -0.12, 0.21, 0.4 + i * 1.3, 0.5);
  }
  socket.add(
    turned([
      [1.17, -0.2],
      [1.17, 0],
      [0.945, 0],
      [0.945, -0.62],
      [0.7, -0.62],
    ]),
    'nickel',
    c.twoPins ? 0.12 : 0.8,
    0.6
  );
  socket.add(
    plate(disc(0.75), holes, -0.06, 0.56, 0.02),
    'blackPlastic',
    near(
      pins.map(([x, y]) => [-x, y]),
      c,
      0.24,
      0.7
    ),
    0.7
  );
  contacts(
    socket,
    pins.map(([x, y]) => [-x, y]),
    0.1,
    -0.06,
    0.5
  );
  socket.add(new THREE.CircleGeometry(0.75, 32).translate(0, 0, -0.55), 'void');

  return {
    plug,
    socket,
    size: 1.25,
    rest: 1.26,
    roll: 0.5,
    cord: { from: v(0, 0, -4.1), to: v(0, 0, -1), r: 0.36 },
    device: { w: 6.4, h: 4.6, d: 3.4, finish: 'whitePlastic', face: -0.32, hole: disc(1.1), text: 'SKYLINK' },
  };
};

// ------------------------------------------------------------------ IFL coax: F connector with a hex nut

const coax: Maker = (c) => {
  const plug = new Kit();
  const nut = new Kit();
  const hex = polygon(ring(6, 0.645, Math.PI / 6));
  // A hexagon with its corners turned off, as nuts are
  const body = plate(hex, [disc(0.475)], 0, 0.78, 0.035);
  nut.add(body, 'nickel', c.twoPins ? 0.3 : 0.5, 0.6);
  nut.add(
    turned(
      [
        [0.478, 0],
        [0.478, -0.74],
      ],
      { step: 0.0099, around: 72, rough: thread(-0.7, -0.03, 0.0794, 0.035) }
    ),
    'nickel',
    0.9,
    0.6
  );
  nut.add(
    turned([
      [0.44, -0.98],
      [0.56, -0.98],
      [0.56, -0.76],
    ]),
    'nickel',
    0.5
  );
  plug.add(
    turned([
      [0.43, -2.3],
      [0.47, -2.2],
      [0.47, -1.35],
      [0.52, -1.3],
      [0.52, -1.0],
      [0.4, -0.95],
      [0.4, -0.7],
      [0.27, -0.68],
      [0.27, -0.4],
      [0.225, -0.4],
      [0.225, -0.66],
    ]),
    'nickel',
    0.6,
    0.4
  );
  plug.add(new THREE.TorusGeometry(0.47, 0.035, 10, 64).translate(0, 0, -1.75), 'seal');
  plug.add(
    turned(
      [
        [0.228, -0.62],
        [0.228, -0.42],
        [0.04, -0.42],
      ],
      { cut: 0.012 }
    ),
    'dielectric',
    0.55,
    0.9
  );
  addPin(plug, { at: [0, 0], r: 0.058, from: -0.42, to: 0.3, finish: 'copper' }, c, 1, -0.5);
  plug.add(boot(-2.15, 0.5, 0.36, 1.9, 5), 'rubber', 0, 1);

  const socket = new Kit();
  socket.add(plate(polygon(ring(6, 0.86, 0)), [disc(0.3)], 0, 0.3, 0.04), 'nickel', 0.3, 0.7);
  socket.add(
    turned(
      [
        [0.462, -0.05],
        [0.462, 0.76],
        [0.36, 0.8],
        [0.3, 0.8],
        [0.3, 0.3],
      ],
      { step: 0.0099, around: 96, cut: 0.02, rough: (a, z, r) => (r > 0.45 ? thread(0.04, 0.74, 0.0794, 0.04)(a, z) : 0) }
    ),
    'nickel',
    0.75,
    0.6
  );
  socket.add(plate(disc(0.3), [disc(0.085)], 0.72, 0.6, 0.015), 'dielectric', 0.5, 0.6);
  contacts(socket, [[0, 0]], 0.085, 0.72, 0.5);
  socket.add(new THREE.CircleGeometry(0.3, 24).translate(0, 0, 0.25), 'void');

  return {
    plug,
    nut,
    socket,
    size: 0.72,
    rest: 0.66,
    roll: 0.2,
    cord: { from: v(0, 0, -4), to: v(0, 0, -1), r: 0.34 },
    device: { w: 4.4, h: 2.9, d: 2.6, finish: 'blackPlastic', face: -0.28, hole: disc(0.7), text: 'IF' },
  };
};

// ------------------------------------------------------------------ DC input: round 4-pin snap plug

const dcPlug: Maker = (c) => {
  const pins = ring(4, 0.21, Math.PI / 4);
  const plug = new Kit();
  plug.add(
    turned(
      [
        [0.62, -0.12],
        [0.62, 0],
        [0.5, 0],
        [0.5, 0.56],
        [0.445, 0.56],
        [0.445, 0],
      ],
      { cut: 0.018 }
    ),
    'nickel',
    (p) => (c.twoPins ? 0.15 : Math.hypot(p.x, p.y) < 0.47 ? 0.95 : 0.6),
    0.6
  );
  plug.add(
    turned([
      [0.445, 0.05],
      [0, 0.05],
    ]),
    'blackPlastic',
    near(pins, c, 0.17, 0.75),
    0.8
  );
  plug.add(block(0.17, 0.12, 0.44, 0.02, 0, 0.375, 0.26), 'blackPlastic', 0.3);
  for (const [i, at] of pins.entries()) {
    addPin(plug, { at, r: 0.056, from: 0.05, to: 0.52, finish: 'gold' }, c, near(pins, c, 0.13, 1), i === 0 ? 1.2 : null);
  }
  plug.add(block(1.5, 1.3, 2.1, 0.24, 0, 0, -1.12), 'blackPlastic', 0, 0.5);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 5; k++) {
      plug.add(block(0.07, 0.82, 0.1, 0.03, s * 0.75, 0, -0.62 - k * 0.24), 'blackPlastic', 0, 0.3);
    }
  }
  // Arrow for the side that goes up
  plug.add(
    plate(
      polygon([
        [-0.2, 0],
        [0.2, 0],
        [0, 0.3],
      ]),
      [],
      0,
      0.03,
      0
    )
      .rotateX(Math.PI / 2)
      .translate(0, 0.665, -0.5),
    'whitePlastic'
  );
  plug.add(boot(-2.05, 0.48, 0.27, 1.7, 5), 'rubber', 0, 1);

  const socket = new Kit();
  const holes = pins.map(([x, y]) => disc(0.078, -x, y));
  socket.add(plate(roundedRect(2, 1.8, 0.16), [disc(0.56)], 0, 0.3), 'blackPlastic', 0.06, 0.5);
  socket.add(
    turned(
      [
        [0.6, 0.02],
        [0.545, 0.02],
        [0.525, -0.62],
        [0.38, -0.62],
      ],
      { cut: 0.015 }
    ),
    'nickel',
    c.twoPins ? 0.15 : 0.85,
    0.6
  );
  socket.add(
    plate(disc(0.4), holes, -0.05, 0.5, 0.012),
    'blackPlastic',
    near(
      pins.map(([x, y]) => [-x, y]),
      c,
      0.17,
      0.7
    ),
    0.7
  );
  contacts(
    socket,
    pins.map(([x, y]) => [-x, y]),
    0.078,
    -0.05,
    0.45
  );
  socket.add(new THREE.CircleGeometry(0.4, 32).translate(0, 0, -0.5), 'void');

  return {
    plug,
    socket,
    size: 0.8,
    rest: 0.66,
    roll: 0,
    cord: { from: v(0, 0, -3.7), to: v(0, 0, -1), r: 0.25 },
    device: { w: 4.6, h: 3, d: 2.6, finish: 'grayPlastic', face: -0.22, hole: disc(0.62), text: 'DC' },
  };
};

// ------------------------------------------------------------------ Mains: CEE 7/7 plug, side cord

const mains: Maker = (c) => {
  const pins: Point2[] = [
    [-0.95, 0],
    [0.95, 0],
  ];
  const plug = new Kit();
  const front = (p: THREE.Vector3): number => (p.z > 1.5 && pins.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < 0.55) ? 0.75 : 0);
  plug.add(
    turned(
      [
        [0, -1.95],
        [1.55, -1.9],
        [1.98, -1.45],
        [2.04, 0],
        [1.8, 0],
        [1.78, 1.62],
        [0, 1.62],
      ],
      // Many rings on the front face: the powder there is placed by corner
      { cut: 0.12, around: 144 }
    ),
    'blackPlastic',
    0,
    (p) => (p.z > 0 ? 0.7 : 0.35)
  );
  const face = plate(disc(1.62), [disc(0.27, -0.95, 0), disc(0.27, 0.95, 0), disc(0.26, 0, 0.98)], 1.66, 0.08, 0.02);
  plug.add(face, 'blackPlastic', front, 0.7);
  for (const s of [-1, 1]) {
    plug.add(new THREE.RingGeometry(0.24, 0.62, 40, 6).translate(s * 0.95, 0, 1.6605), 'blackPlastic', 0.8, 0.8);
    // Earth strips in the two flats
    plug.add(block(1.05, 0.12, 1.55, 0.03, 0, s * 1.76, 0.8), 'nickel', 0.55, 0.5);
    plug.add(block(0.62, 0.1, 1.1, 0.04, 0, s * 1.82, 0.8), 'nickel', 0.55, 0.5);
    for (const x of [-0.72, 0.72]) {
      plug.add(block(0.32, 0.34, 1.6, 0.06, x, s * 1.62, 0.8), 'blackPlastic');
    }
  }
  contacts(plug, [[0, 0.98]], 0.26, 1.66, 0.5, 'brass');
  plug.add(new THREE.CircleGeometry(0.26, 24).translate(0, 0.98, 1.627), 'void');
  for (const [i, at] of pins.entries()) {
    addPin(plug, { at, r: 0.24, from: 1.62, to: 3.5, finish: 'nickel' }, c, 0.95, i === 1 ? 1.3 : null);
  }
  plug.add(block(1.8, 2.2, 1.5, 0.35, 0, -1.7, -1.05), 'blackPlastic', 0, 0.3);
  plug.add(
    boot(0, 0.72, 0.42, 2.2, 5)
      .rotateX(-Math.PI / 2)
      .rotateY(Math.PI)
      .translate(0, -2.7, -1.05),
    'rubber',
    0,
    1
  );

  const socket = new Kit();
  socket.add(plate(roundedRect(5.4, 5.4, 0.5), [disc(1.96)], 0, 0.5, 0.08), 'blackPlastic', 0, 0.4);
  socket.add(
    turned(
      [
        [2.12, -0.05],
        [2.12, 0.05],
        [1.95, 0.05],
        [1.9, -1.75],
      ],
      { cut: 0.05 }
    ),
    'blackPlastic',
    0.05,
    0.8
  );
  const wells = pins.map(([x, y]) => disc(0.29, x, y));
  socket.add(plate(disc(1.93), wells, -1.7, 0.3, 0.03), 'blackPlastic', 0.5, 0.8);
  contacts(socket, pins, 0.29, -1.7, 0.9, 'brass');
  socket.add(new THREE.CircleGeometry(1.9, 32).translate(0, 0, -1.98), 'void');
  for (const s of [-1, 1]) {
    // Spring earth clips
    socket.add(block(0.72, 0.09, 1.35, 0.03, 0, s * 1.84, -0.95), 'nickel', 0.75, 0.5);
    socket.add(block(0.5, 0.3, 0.3, 0.08, 0, s * 1.76, -0.45), 'nickel', 0.75, 0.5);
  }

  return {
    plug,
    socket,
    size: 2.2,
    rest: 2.02,
    roll: Math.PI / 2 - 0.25,
    cord: { from: v(0, -4.8, -1.05), to: v(0, -1, 0), r: 0.4 },
    device: { w: 9.6, h: 6.4, d: 4, finish: 'grayPlastic', face: -0.42, hole: disc(2), text: '230 V' },
  };
};

// ------------------------------------------------------------------ Power station input: IEC C14 inlet, C13 plug

const inlet: Maker = (c) => {
  const outline = (w: number, h: number, chamfer: number): Point2[] => [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2 - chamfer],
    [w / 2 - chamfer, h / 2],
    [-w / 2 + chamfer, h / 2],
    [-w / 2, h / 2 - chamfer],
  ];
  const pins: Point2[] = [
    [0, 0.2],
    [-0.7, -0.2],
    [0.7, -0.2],
  ];
  const plug = new Kit();
  const slots = pins.map(([x, y]) =>
    polygon(
      [
        [-0.14, -0.25],
        [0.14, -0.25],
        [0.14, 0.25],
        [-0.14, 0.25],
      ].map(([a, b]): Point2 => [x + a, y + b])
    )
  );
  plug.add(
    plate(polygon(outline(2.3, 1.55, 0.45)), slots, 1.5, 1.6, 0.05),
    'blackPlastic',
    (p) => (p.z > 1.4 && pins.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < 0.36) ? 0.5 : 0),
    0.7
  );
  plug.add(new THREE.PlaneGeometry(2.1, 1.3).translate(0, 0, 0.6), 'void');
  for (const [x, y] of pins) {
    for (const s of [-1, 1]) {
      plug.add(block(0.04, 0.42, 0.7, 0.01, x + s * 0.115, y, 1.05), 'brass', 0.85);
    }
  }
  plug.add(plate(polygon(outline(2.75, 2, 0.5)), [], 0, 2.4, 0.16), 'blackPlastic', 0, 0.4);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      plug.add(block(0.09, 1, 0.14, 0.04, s * 1.375, -0.2, -0.6 - k * 0.32), 'blackPlastic');
    }
  }
  plug.add(boot(-2.35, 0.7, 0.42, 2.3, 6), 'rubber', 0, 1);

  const socket = new Kit();
  const ears = roundedRect(5, 2.7, 0.5);
  const mouth = (w: number, h: number): THREE.Path => new THREE.Path(outline(w, h, 0.5).map(([x, y]) => new THREE.Vector2(x, y)));
  socket.add(plate(ears, [mouth(2.5, 1.75)], 0, 0.3, 0.05), 'blackPlastic', 0, 0.6);
  socket.add(plate(polygon(outline(2.8, 2, 0.52)), [mouth(2.46, 1.7)], 0.08, 1.8, 0.03), 'blackPlastic', near(pins, c, 0.4, 0.25), 0.9);
  socket.add(new THREE.PlaneGeometry(2.6, 1.8, 48, 32).translate(0, 0, -1.62), 'blackPlastic', near(pins, c, 0.45, 0.75), 0.9);
  for (const s of [-1, 1]) {
    screw(socket, s * 1.98, 0, 0, 0.26, 0.6 + s, 0.4);
  }
  for (const [i, [x, y]] of pins.entries()) {
    const blade = block(0.2, 0.4, 1.25 + (i === 0 ? 0.2 : 0), 0.05, x, y, -1 + (i === 0 ? 0.1 : 0));
    if (i === 1 && c.bentPin) {
      leaned(blade, v(x, y, -1.62), LEAN, -0.4);
    }
    socket.add(blade, 'nickel', near(pins, c, 0.4, 1), 0.6);
  }

  return {
    plug,
    socket,
    size: 1.75,
    rest: 1.01,
    roll: 0,
    cord: { from: v(0, 0, -4.6), to: v(0, 0, -1), r: 0.4 },
    device: { w: 8, h: 5, d: 3.6, finish: 'grayPlastic', face: -0.25, hole: mouth(2.9, 2.1), text: 'AC IN' },
  };
};

// ------------------------------------------------------------------ Dish feed: bolted waveguide flange

const flange: Maker = (c) => {
  const HALF = 1.91;
  const at = 1.32;
  const bolts: Point2[] = [
    [at, at],
    [-at, at],
    [-at, -at],
    [at, -at],
  ];
  const guides: Point2[] = [
    [1.55, 0],
    [-1.55, 0],
  ];
  const aroundScrews = (p: THREE.Vector3): number => (bolts.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < 0.52) ? 1 : 0.4);
  const face = (kit: Kit, holes: THREE.Path[]): void => {
    const opening = roundedRect(1.905, 0.953, 0.04);
    kit.add(plate(roundedRect(2 * HALF, 2 * HALF, 0.22), [opening, ...holes], 0, 0.55, 0.035), 'aluminum', aroundScrews, 0.9);
    // Inside of the waveguide, on back from the opening
    const w = 1.905;
    const h = 0.953;
    for (const s of [-1, 1]) {
      kit.add(block(w, 0.06, 2.4, 0.01, 0, s * (h / 2 + 0.03), -1.25), 'aluminum', 0.5);
      kit.add(block(0.06, h, 2.4, 0.01, s * (w / 2 + 0.03), 0, -1.25), 'aluminum', 0.5);
    }
    kit.add(new THREE.PlaneGeometry(w, h).translate(0, 0, -2.3), 'void');
    kit.add(plate(roundedRect(2.4, 1.45, 0.12), [roundedRect(1.95, 1, 0.02)], -0.5, 2, 0.02), 'aluminum', 0.15, 0.3);
  };

  const plug = new Kit();
  face(
    plug,
    bolts.map(([x, y]) => disc(0.2, x, y))
  );
  const gasket = roundedRect(2.55, 1.6, 0.35).getPoints(12);
  const path = new THREE.CatmullRomCurve3(
    gasket.map((p) => v(p.x, p.y, 0.012)),
    true,
    'catmullrom',
    0.1
  );
  plug.add(new THREE.TubeGeometry(path, 160, 0.055, 10, true), 'seal', 0.12, 1);
  for (const [i, g] of guides.entries()) {
    addPin(plug, { at: g, r: 0.11, from: 0, to: 0.62, finish: 'steel' }, c, 0.6, i === 0 ? 1.4 : null);
  }
  for (const [i, [x, y]] of bolts.entries()) {
    // The loose one stands proud, with its washer adrift
    const back = c.looseNut && i === 1 ? 0.42 : 0;
    const z = -0.55 - back;
    const drive = polygon(ring(6, 0.15, i));
    plug.add(
      plate(disc(0.3), [drive], 0.4, 0.4, 0.03)
        .rotateY(Math.PI)
        .translate(x, y, z - 0.05),
      'steel',
      0.95,
      0.5
    );
    plug.add(new THREE.CircleGeometry(0.17, 24).translate(x, y, z - 0.2), 'void');
    plug.add(
      turned(
        [
          [0.42, -0.05],
          [0.42, 0],
          [0.2, 0],
          [0.2, -0.05],
        ],
        { cut: 0.01 }
      )
        .rotateX(back ? 0.22 : 0)
        .translate(x, y, back ? -0.68 : z),
      'steel',
      0.9,
      0.4
    );
    plug.add(
      turned(
        [
          [0.155, z],
          [0.155, 0.62 - back],
          [0.1, 0.7 - back],
          [0, 0.7 - back],
        ],
        { cut: 0.02, around: 40, step: 0.012, rough: thread(-3, 0.66, 0.07, 0.022) }
      ).translate(x, y, 0),
      'steel',
      0.6,
      0.4
    );
  }
  plug.add(block(3.1, 3.1, 4.4, 0.18, 0, 0, -4.6), 'whitePlastic', 0, 0.4);
  for (let k = 0; k < 6; k++) {
    plug.add(block(3.3, 3.3, 0.12, 0.05, 0, 0, -3.2 - k * 0.5), 'whitePlastic', 0, 0.3);
  }

  const socket = new Kit();
  face(socket, [...bolts.map(([x, y]) => disc(0.18, x, y)), ...guides.map(([x, y]) => disc(0.14, x, y))]);
  for (const [x, y] of [...bolts, ...guides]) {
    socket.add(new THREE.CircleGeometry(0.2, 20).translate(x, y, -0.5), 'void');
  }
  socket.add(
    turned(
      [
        [3.3, -8.2],
        [3.45, -8.1],
        [3.45, -7.6],
        [3.2, -7.5],
        [1.45, -2.6],
        [1.45, -1.9],
        [0.6, -1.9],
      ],
      { cut: 0.08 }
    ),
    'aluminum',
    0.05,
    0.3
  );

  return { plug, socket, size: 2.2, rest: HALF + 0.02, roll: 0, device: { w: 0, h: 4.4, d: 0, finish: 'aluminum', face: 0, hole: disc(1), text: '' } };
};

const MAKERS: Record<ConnectorType, Maker> = { 'data-plug': dataPlug, coax, flange, 'dc-plug': dcPlug, mains, inlet };

export const makeConnector = (type: ConnectorType, condition: ConnectorCondition): ConnectorModel => MAKERS[type](condition);
