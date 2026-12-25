import type { ConnectorId } from '../layout/site-layout';
import type { PlugSpec } from './connectors';
import type { Frame, Shape } from './shapes';

/** What a plug is drawn with: the shape for a material, the frame at the face of the port, and the cable */
export interface PlugJob {
  readonly shape: (material: string) => Shape;
  readonly f: Frame;
  readonly plug: PlugSpec;
  /** Outside radius of the cable, mm */
  readonly radius: number;
  /** Material of the cable, for sleeves in its color */
  readonly material: string;
}

type Draw = (job: PlugJob) => void;

/** The rubber or molded sleeve that ends where the cable can bend */
const sleeve = ({ shape, f, plug, radius, material }: PlugJob, from: number, thick = 1.5, of = material): void =>
  shape(of).round(f, radius * thick, radius * 1.12, from, plug.reach, 10);

/** Hood with a metal shell, two long screws and a cable clamp */
const dsub =
  (wide: number): Draw =>
  (job) => {
    const { shape, f, plug, radius } = job;
    const neck = plug.reach - 9;
    shape('Nickel').block(f, wide, 12.5, 0.6, 4.6);
    shape('PlasticGrey').block(f, wide - 1, 15, 4.6, neck, [Math.max(18, wide * 0.6), 13]);
    for (const x of [-1, 1]) {
      shape('Nickel').round(f, 2.7, 2.7, 4.6, 14, 10, x * (wide / 2 - 3.2));
    }
    shape('PlasticGrey').round(f, Math.max(5.5, radius * 1.6), Math.max(5, radius * 1.4), neck, neck + 4, 12);
    sleeve(job, neck + 4, 1.4);
  };

/** Threaded or bayonet coax plug: a nut or ring that covers the jack, the body, and shrink tube */
const coax =
  (nut: number, sides: number, long: number, body: number, metal: string): Draw =>
  (job) => {
    const { shape, f, plug } = job;
    shape(metal).round(f, nut, nut, plug.seat, plug.seat + long, sides);
    shape(metal).round(f, body, body, plug.seat + long, plug.seat + long + 6, 12);
    sleeve(job, plug.seat + long + 5, 1.45, 'Rubber');
  };

const circular =
  (r: number): Draw =>
  (job) => {
    const { shape, f, plug, radius } = job;
    shape('Aluminum').round(f, r, r, plug.seat, 19, 18);
    shape('Aluminum').round(f, r * 0.82, radius * 1.7, 19, plug.reach - 8, 14);
    sleeve(job, plug.reach - 8, 1.5, 'Rubber');
  };

/** A molded plug: what goes into the socket, and the part you hold */
const molded =
  (wide: number, high: number, material: string, tip?: readonly [wide: number, high: number]): Draw =>
  (job) => {
    const { shape, f, plug } = job;
    const neck = plug.reach - 8;
    if (tip) {
      shape('Nickel').block(f, tip[0], tip[1], plug.seat, 0.5);
    }
    shape(material).block(f, wide, high, tip ? 0.4 : plug.seat, neck, [wide * 0.86, high * 0.9]);
    sleeve(job, neck, 1.6);
  };

/** A BS 1363 plug: a flat square head over the socket, and the cord through a grip at its middle */
const wallPlug: Draw = (job) => {
  const { shape, f, plug } = job;
  shape('Rubber').block(f, 48, 50, plug.seat, 20, [42, 44]);
  shape('Rubber').block(f, 20, 24, 20, plug.reach - 8, [13, 15]);
  sleeve(job, plug.reach - 8, 1.6);
};

const lug = ({ shape, f, plug, radius }: PlugJob): void => {
  shape('Copper').block(f, 10, 1.6, plug.seat, 6);
  shape('Copper').round(f, radius * 1.05, radius * 1.05, 5, plug.reach, 10);
};

const wires = ({ shape, f, plug, radius }: PlugJob): void => {
  for (const x of [-1, 1]) {
    shape('Copper').round(f, 0.9, 0.9, plug.seat, 4, 6, x * 2.5);
  }
  for (const x of [-1, 1]) {
    shape('PlasticGrey').round(f, 1.5, 1.5, 2, plug.reach, 8, x * Math.min(2.5, radius * 0.6));
  }
};

/** Flanges are drawn with the waveguide, which knows which way its wide side faces */
const flange: Draw = () => undefined;

const DRAWINGS: Readonly<Partial<Record<ConnectorId, Draw>>> = {
  rj45: (job) => {
    job.shape('PanelWhite').block(job.f, 11.4, 8, job.plug.seat, 13);
    job.shape(job.material).block(job.f, 9, 7.4, 12, 21, [7.4, 6.4]);
    sleeve(job, 20, 1.3);
  },
  dsub9: dsub(31),
  dsub15: dsub(39),
  dsub25: dsub(53),
  dsub37: dsub(69),
  dsub50: dsub(67),
  hssi: dsub(48),
  'header-40': (job) => job.shape('Plastic').block(job.f, 55, 6, job.plug.seat, job.plug.reach),
  'circular-3': circular(12),
  'circular-4': circular(10.5),
  'circular-6': circular(11),
  'circular-9': circular(12),
  'circular-10': circular(13),
  'circular-19': circular(16),
  'circular-23': circular(18),
  sma: coax(4.6, 6, 8, 3.2, 'Gold'),
  bnc: coax(7.1, 16, 13, 4.8, 'Nickel'),
  n: coax(9.6, 18, 17, 6, 'Nickel'),
  f: coax(6.3, 6, 9, 4, 'Nickel'),
  'iec-c14': molded(25, 17, 'Rubber'),
  'nema-5-15r': molded(25, 24, 'Rubber'),
  'nema-5-20r': molded(29, 27, 'Rubber'),
  'bs-1363': wallPlug,
  'nema-l21-30r': molded(52, 58, 'Rubber'),
  'terminal-block': wires,
  'bus-bar': lug,
  'ground-stud': lug,
  'dc-jack': ({ shape, f, plug, ...job }) => {
    shape('Plastic').round(f, 4.8, 4.8, plug.seat, 15, 12);
    sleeve({ shape, f, plug, ...job }, 14, 1.5);
  },
  'dc-quick-connect': molded(19, 18, 'Plastic'),
  'usb-a': molded(15.5, 7.8, 'Plastic', [12, 4.5]),
  'usb-b': molded(13, 12, 'Plastic', [8.4, 7.8]),
  'usb-c': molded(12, 6.4, 'Plastic', [8.3, 2.5]),
  'usb-mini': molded(10.5, 7.5, 'Plastic', [6.8, 3]),
  displayport: molded(19, 9.5, 'Plastic', [16, 4.7]),
  'mini-displayport': molded(11, 7.6, 'Plastic', [7.5, 4.6]),
  hdmi: molded(20, 10.5, 'Plastic', [13.9, 4.4]),
  'audio-3.5': ({ shape, f, plug, ...job }) => {
    shape('Plastic').round(f, 4, 3.6, plug.seat, 17, 12);
    sleeve({ shape, f, plug, ...job }, 16, 1.5);
  },
  sfp: (job) => {
    job.shape('Nickel').block(job.f, 13.4, 8.5, job.plug.seat, 5);
    job.shape('Blue').block(job.f, 11.6, 7.4, 5, 16);
    sleeve(job, 15.5, 1.9);
  },
  stack: molded(17, 13, 'BlackOxide'),
  cpr137: flange,
  cpr229: flange,
  wr75: flange,
  'round-flange': flange,
  rj11: molded(9.7, 6.6, 'Plastic'),
  vga: dsub(31),
  gpib: dsub(52),
  'multi-pin': dsub(40),
  'digital-bus': molded(30, 10, 'BlackOxide'),
  pcie: molded(20, 8, 'BlackOxide'),
  'iec-c13': molded(25, 17, 'Rubber'),
  'iec-c19': molded(31, 23, 'Rubber'),
  'iec-c20': molded(31, 23, 'Rubber'),
  'nema-5-15p': molded(25, 24, 'Rubber'),
  'nema-5-20p': molded(29, 27, 'Rubber'),
  'wall-outlets': molded(25, 24, 'Rubber'),
  'overhead-outlets': molded(29, 27, 'Rubber'),
};

export function drawPlug(job: PlugJob): void {
  if (job.plug.isFixed) {
    job.shape(job.material).round(job.f, job.radius * 1.8, job.radius * 1.15, job.plug.seat, job.plug.reach, 10);

    return;
  }
  const draw = DRAWINGS[job.plug.connector];
  if (!draw) {
    throw new Error(`No drawing for the plug of a ${job.plug.connector} connector`);
  }
  draw(job);
}
