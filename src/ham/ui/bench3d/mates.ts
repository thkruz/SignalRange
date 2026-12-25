/**
 * @file mates - Which connector of a model goes into which, and where the second model then sits
 * @description The connectors come from the models' own data (`sdr-mates.json` and `ham-mates.json`, written by the packing
 * script). This is about shape only; whether a connection works is up to the simulation. Pure; meters, in the axes of the part.
 */

import type { Vec3 } from '@app/site3d/layout/site-layout';
import ham from './ham-mates.json';
import sdr from './sdr-mates.json';

export interface Mate {
  label: string;
  type: string;
  at: number[];
  out: number[];
}

export interface KitData {
  size: number[];
  mates: Mate[];
  leds: { node: string; color: string }[];
}

export const KIT: Readonly<Record<string, KitData>> = { ...sdr, ...ham };

/** The part that goes in, to the part that takes it */
const TAKES: Readonly<Record<string, string>> = {
  'sma-plug': 'sma-jack',
  'mcx-plug': 'mcx-jack',
  'bnc-plug': 'bnc-jack',
  'n-plug': 'n-jack',
  'uhf-plug': 'uhf-jack',
  'usb-a-plug': 'usb-a-socket',
  'usb-b-plug': 'usb-b-socket',
  'micro-b-plug': 'micro-b-socket',
  'minidin6-plug': 'minidin6-jack',
  'whip-thread': 'whip-stud',
  'tripod-socket': 'tripod-screw',
  'rope-clip': 'rope-end',
  'mast-bracket': 'mast-head',
  'probe-tip': 'test-point',
  'banana-plug': 'banana-jack',
  'powerpole-cable': 'powerpole-device',
};
const GOES_INTO: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(TAKES).map(([a, b]) => [b, a]));

const NAMES: Readonly<Record<string, string>> = {
  'sma-plug': 'SMA plug',
  'sma-jack': 'SMA jack',
  'mcx-plug': 'MCX plug',
  'mcx-jack': 'MCX jack',
  'bnc-plug': 'BNC plug',
  'bnc-jack': 'BNC jack',
  'n-plug': 'N plug',
  'n-jack': 'N jack',
  'uhf-plug': 'UHF plug',
  'uhf-jack': 'UHF jack',
  'usb-a-plug': 'USB-A plug',
  'usb-a-socket': 'USB-A socket',
  'usb-b-plug': 'USB-B plug',
  'usb-b-socket': 'USB-B socket',
  'micro-b-plug': 'micro-USB plug',
  'micro-b-socket': 'micro-USB socket',
  'minidin6-plug': '6-pin mini-DIN plug',
  'minidin6-jack': '6-pin mini-DIN socket',
  'whip-thread': 'antenna rod',
  'whip-stud': 'rod stud',
  'tripod-socket': 'tripod thread',
  'tripod-screw': 'tripod screw',
  'rope-clip': 'rope clip',
  'rope-end': 'rope eye',
  'mast-bracket': 'mast bracket',
  'mast-head': 'mast head',
  'probe-tip': 'probe tip',
  'test-point': 'test point',
  'powerpole-cable': 'power plug',
  'powerpole-device': 'power socket',
};

/** What fits a connector type; null for a type nobody has described */
export const partnerOf = (type: string): string | null => TAKES[type] ?? GOES_INTO[type] ?? null;

export const mateOf = (model: string, label: string): Mate | null => KIT[model]?.mates.find((m) => m.label === label) ?? null;

/** `at` and `out`: where the connector of the second part goes, and the way it then faces, in the axes of the first */
export type Joined = { ok: true; at: Vec3; out: Vec3 } | { ok: false; reason: string };

/** Puts connector `b` on connector `a`, or says in plain words why that does not go */
export function join(a: Mate, b: Mate): Joined {
  const [here, there] = [NAMES[a.type], NAMES[b.type]];
  if (!here || !there) return { ok: false, reason: `There is no partner for the connector "${here ? b.type : a.type}".` };
  if (partnerOf(a.type) !== b.type) return { ok: false, reason: `The ${there} does not fit the ${here}. The ${here} takes a ${NAMES[partnerOf(a.type) ?? '']}.` };
  const [x, y, z] = a.out;

  return { ok: true, at: [a.at[0], a.at[1], a.at[2]], out: [0 - x, 0 - y, 0 - z] };
}
