/**
 * @file sdr-parts - The real parts of the receive bench: which model stands for what, and where it seats
 * @description The connectors and lamps come from the models' own data (see `mates.ts`).
 * Pure; meters, in the axes of the part.
 */

import type { HamDeviceKind, PortDef } from '@app/ham/ham-types';
import type { AntennaOrientation } from '@app/ham/rf/antenna-model';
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

/** The adjustable dipole on its stand. It is drawn as the player set it, so the model only gives its place and its socket. */
export const DIPOLE = 'ham-dipole-050';
/** Foot and pole; the elements reach out above everything on the bench */
const DIPOLE_FOOT = [0.13, 0.12] as const;
const DIPOLE_HEAD = 0.4;
/** The lower tip of an upright dipole stays this far above what the stand is on */
const DIPOLE_CLEAR = 0.07;

/** How the player has the dipole set */
export interface DipolePose {
  /** Length of each element, meters */
  elementsM: readonly [number, number];
  orientation: AntennaOrientation;
  /** Compass direction the broad side of a level dipole faces */
  azDeg: number;
}

/** Height of the feed point. The pole slides out until an upright dipole clears its foot. */
export const dipoleHead = ({ elementsM, orientation }: DipolePose): number => (orientation === 'vertical' ? Math.max(DIPOLE_HEAD, elementsM[1] + DIPOLE_CLEAR) : DIPOLE_HEAD);

/** Along the first element of a level dipole. The window wall of the shack (-Z) is east, so azimuth 90 faces it. */
export function dipoleAxis({ azDeg }: DipolePose): Vec3 {
  const az = (azDeg * Math.PI) / 180;

  return [-Math.sin(az), 0, Math.cos(az)];
}

function dipole({ elementsM, orientation = 'vertical', azDeg = 0 }: AntennaSet, feed: PortDef): KitModel | null {
  const mate = mateOf(DIPOLE, 'FEED');
  if (!mate || elementsM?.length !== 2) return null;
  const pose: DipolePose = { elementsM: [elementsM[0], elementsM[1]], orientation, azDeg };

  return {
    model: DIPOLE,
    size: [DIPOLE_FOOT[0], dipoleHead(pose) + 0.019, DIPOLE_FOOT[1]],
    lift: 0,
    dipole: pose,
    ports: [{ id: feed.id, at: vec(mate.at), out: vec(mate.out) }],
  };
}

/** What the player can set on a dipole */
export interface AntennaSet {
  /** Length of each element of a dipole, meters */
  elementsM?: readonly number[];
  orientation?: AntennaOrientation;
  azDeg?: number;
}

interface KitPart {
  kind: HamDeviceKind;
  profileId?: string;
  antennaKind?: string;
  /** Family and gender of each port the model has, when the model is only for those */
  fits?: Readonly<Record<string, string>>;
  model: string;
  /** Port id of the station to the connector's label on the model */
  ports: Readonly<Record<string, string>>;
}

const PARTS: readonly KitPart[] = [
  { kind: 'sdr', profileId: 'usb-sdr', fits: { ant: 'SMA jack' }, model: 'sdr-dongle', ports: { ant: 'RF IN', usb: 'USB' } },
  // The smaller, older stick
  { kind: 'sdr', profileId: 'usb-sdr', fits: { ant: 'MCX jack' }, model: 'ham-mcx-dongle', ports: { ant: 'RF IN', usb: 'USB' } },
  { kind: 'sdr', profileId: 'wideband-sdr', model: 'sdr-transceiver', ports: { ant: 'ANTENNA', usb: 'USB', 'clk-in': 'CLKIN', 'clk-out': 'CLKOUT' } },
  { kind: 'attenuator', model: 'sdr-attenuator', ports: { a: 'In', b: 'Out' } },
  { kind: 'termination', model: 'sdr-terminator', ports: { in: 'In' } },
  { kind: 'adapter', fits: { a: 'SMA plug', b: 'BNC jack' }, model: 'sdr-sma-bnc', ports: { a: 'SMA', b: 'BNC' } },
  { kind: 'adapter', fits: { a: 'MCX plug', b: 'SMA jack' }, model: 'ham-mcx-sma', ports: { a: 'MCX', b: 'SMA' } },
  { kind: 'antenna', antennaKind: 'rubber-duck', fits: { in: 'BNC plug' }, model: 'ham-bnc-whip', ports: { in: 'BNC' } },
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

/** How far each model of a plug goes back from its mating face, to the end of its boot, mm */
const BOOT_ENDS: Readonly<Record<string, number>> = {
  'sdr-sma-plug-end': 29.8,
  'sdr-sma-jack-end': 34.3,
  'sdr-usb-plug-end': 46.2,
  'sdr-usb-socket-end': 48.8,
  'sdr-micro-b-end': 36.1,
  'ham-minidin-plug-end': 44.8,
  'ham-pp-end': 59,
  'ham-n-plug-end': 51.2,
  'ham-uhf-jack-end': 54.2,
  'ham-usb-b-plug-end': 48.8,
};
/** The same for the UHF plug, which has no model and is drawn in code */
export const UHF_BOOT_END = 52;

/** Where the cable comes out of the plug that is drawn, mm from the mating face; undefined for a plug the cable router draws */
export function bootEnd({ model, family, gender }: { model?: string; family: PortDef['family']; gender?: PortDef['gender'] }): number | undefined {
  return BOOT_ENDS[model ?? plugModel(family, gender) ?? ''] ?? (family === 'UHF' ? UHF_BOOT_END : undefined);
}

const vec = (v: readonly number[]): Vec3 => [v[0], v[1], v[2]];

export interface KitModel {
  model: string;
  size: Vec3;
  /** The model is drawn this far above its origin, so a part that is all connector rests on the bench */
  lift: number;
  /** Drawn in this pose, not from the model */
  dipole?: DipolePose;
  ports: readonly { id: string; at: Vec3; out: Vec3 }[];
}

/** The real part for a bench object; null when there is none */
export function kitModel(part: AntennaSet & { kind: HamDeviceKind; profileId?: string; antennaKind?: string; ports: readonly PortDef[] }): KitModel | null {
  const is = (p: PortDef, what: string): boolean => `${p.family} ${p.gender}` === what;
  if (part.kind === 'antenna' && part.antennaKind === 'adjustable-dipole') {
    const [feed] = part.ports;
    if (!feed) return null;
    if (is(feed, 'UHF jack')) return dipole(part, feed);
    if (!is(feed, 'SMA plug')) return null;

    return { model: ANTENNA_KIT, size: ANTENNA_SIZE, lift: 0, ports: [{ id: feed.id, at: ANTENNA_PLUG, out: [0, 0, 1] }] };
  }
  const known = PARTS.find(
    (k) =>
      k.kind === part.kind &&
      (k.profileId === undefined || k.profileId === part.profileId) &&
      k.antennaKind === (part.kind === 'antenna' ? part.antennaKind : undefined) &&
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
