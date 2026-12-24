/**
 * @file sdr-parts - The real parts of the receive bench: which model stands for what, and where it seats
 * @description The connectors and lamps come from the models' own data (see `mates.ts`).
 * Pure; meters, in the axes of the part.
 */

import type { HamDeviceKind, PortDef } from '@app/ham/ham-types';
import type { Vec3 } from '@app/site3d/layout/site-layout';
import { KIT, mateOf } from './mates';

/** The telescopic antenna: tripod, dipole base and two rods, put together on the bench */
export const ANTENNA_KIT = 'antenna-kit';
/** Footprint of the tripod; the rods reach out above everything on the bench */
export const ANTENNA_SIZE: Vec3 = [0.17, 0.135, 0.14];
/** Holds the telescopic antenna at the side of the mast, whose top has an antenna of its own */
export const MAST_BRACKET = 'ham-side-bracket';
/** Where the antenna's own lead ends, in its plug, and where that lead leaves the dipole base */
export const ANTENNA_PLUG: Vec3 = [0.03, 0.0062, 0.1];
export const ANTENNA_LEAD: Vec3 = [0.0095, 0.1197, 0];

/** Dipoles with a UHF feed, by the length of one element, meters */
const DIPOLES: readonly { element: number; model: string }[] = [
  { element: 0.5, model: 'ham-dipole-050' },
  { element: 0.8, model: 'ham-dipole-080' },
];
/** A dipole set to another length has no model: its elements would be drawn wrong */
const SAME_LENGTH = 0.02;
/** Foot and pole; the elements reach out above everything on the bench */
const DIPOLE_SIZE: Vec3 = [0.13, 0.419, 0.12];

function dipole(elements: readonly number[] | undefined, feed: PortDef): KitModel | null {
  const found = DIPOLES.find(({ element }) => elements?.length === 2 && elements.every((m) => Math.abs(m - element) < SAME_LENGTH));
  const mate = found && mateOf(found.model, 'FEED');

  return found && mate ? { model: found.model, size: DIPOLE_SIZE, lift: 0, ports: [{ id: feed.id, at: vec(mate.at), out: vec(mate.out) }] } : null;
}

interface KitPart {
  kind: HamDeviceKind;
  profileId?: string;
  /** Family and gender of each port the model has, when the model is only for those */
  fits?: Readonly<Record<string, string>>;
  model: string;
  /** Port id of the station to the connector's label on the model */
  ports: Readonly<Record<string, string>>;
}

const PARTS: readonly KitPart[] = [
  { kind: 'sdr', profileId: 'usb-sdr', fits: { ant: 'SMA jack' }, model: 'sdr-dongle', ports: { ant: 'RF IN', usb: 'USB' } },
  { kind: 'sdr', profileId: 'wideband-sdr', model: 'sdr-transceiver', ports: { ant: 'ANTENNA', usb: 'USB', 'clk-in': 'CLKIN', 'clk-out': 'CLKOUT' } },
  { kind: 'attenuator', model: 'sdr-attenuator', ports: { a: 'In', b: 'Out' } },
  { kind: 'termination', model: 'sdr-terminator', ports: { in: 'In' } },
  { kind: 'adapter', fits: { a: 'SMA plug', b: 'BNC jack' }, model: 'sdr-sma-bnc', ports: { a: 'SMA', b: 'BNC' } },
];

/** The connector that goes on the end of a lead, by family and gender */
const PLUG_MODELS: Readonly<Record<string, string>> = {
  'SMA plug': 'sdr-sma-plug-end',
  'SMA jack': 'sdr-sma-jack-end',
  'USB-A plug': 'sdr-usb-plug-end',
  'USB-MICRO-B plug': 'sdr-micro-b-end',
  'MINI-DIN-6 plug': 'ham-minidin-plug-end',
  'POWERPOLE genderless': 'ham-pp-end',
};

/** Every model the bench may ask for */
export const KIT_MODELS: readonly string[] = [
  ...PARTS.map((p) => p.model),
  ...Object.values(PLUG_MODELS),
  ...DIPOLES.map((d) => d.model),
  'sdr-tripod',
  'sdr-dipole-base',
  'sdr-whip-long',
  MAST_BRACKET,
  // The end of an outdoor antenna's lead, and the fixed lead of the audio interface
  'ham-n-plug-end',
  'ham-uhf-jack-end',
  'ham-usb-b-plug-end',
];

export const plugModel = (family: PortDef['family'], gender: PortDef['gender']): string | null => PLUG_MODELS[`${family} ${gender}`] ?? null;

const vec = (v: readonly number[]): Vec3 => [v[0], v[1], v[2]];

export interface KitModel {
  model: string;
  size: Vec3;
  /** The model is drawn this far above its origin, so a part that is all connector rests on the bench */
  lift: number;
  ports: readonly { id: string; at: Vec3; out: Vec3 }[];
}

/** The real part for a bench object; null when there is none */
export function kitModel(part: { kind: HamDeviceKind; profileId?: string; antennaKind?: string; elementsM?: readonly number[]; ports: readonly PortDef[] }): KitModel | null {
  const is = (p: PortDef, what: string): boolean => `${p.family} ${p.gender}` === what;
  if (part.kind === 'antenna') {
    const [feed] = part.ports;
    if (part.antennaKind !== 'adjustable-dipole' || !feed) return null;
    if (is(feed, 'UHF jack')) return dipole(part.elementsM, feed);
    if (!is(feed, 'SMA plug')) return null;

    return { model: ANTENNA_KIT, size: ANTENNA_SIZE, lift: 0, ports: [{ id: feed.id, at: ANTENNA_PLUG, out: [0, 0, 1] }] };
  }
  const known = PARTS.find(
    (k) =>
      k.kind === part.kind &&
      (k.profileId === undefined || k.profileId === part.profileId) &&
      Object.entries(k.fits ?? {}).every(([id, what]) => part.ports.some((p) => p.id === id && is(p, what)))
  );
  const data = known && KIT[known.model];
  if (!known || !data) return null;
  const [w, h, d] = data.size;
  // The mates of these lie on their axis, not on their underside
  const lift = data.mates.every((m) => m.at[1] === 0) ? h / 2 : 0;
  const ports = part.ports.flatMap((p) => {
    const mate = data.mates.find((m) => m.label === known.ports[p.id]);

    return mate ? [{ id: p.id, at: [mate.at[0], mate.at[1] + lift, mate.at[2]] as Vec3, out: vec(mate.out) }] : [];
  });

  return ports.length === part.ports.length ? { model: known.model, size: [w, h, d], lift, ports } : null;
}

/** The lamps of a receiver that are lit: supply lamps with power, the receive lamp while the simulation receives */
export function litLamps(isPowered: boolean, isReceiving: boolean): readonly string[] {
  if (!isPowered) return [];

  return ['LED_3V3', 'LED_1V8', 'LED_RF', 'LED_USB', ...(isReceiving ? ['LED_RX'] : [])];
}
