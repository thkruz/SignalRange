/**
 * @file bench-models - The 3D part for every kind of bench object
 * @description A part of the shared catalog where there is a model of it, else a labeled box with connectors in sensible
 * places. In the axes of the part, meters. Pure.
 */

import type { ConnectorFamily, HamDeviceKind, PortDef } from '@app/ham/ham-types';
import type { ConnectorId, PartsCatalog, Vec3 } from '@app/site3d/layout/site-layout';
import { KIT } from './mates';
import { type AntennaSet, type DipolePose, kitModel } from './sdr-parts';

export interface PartPort {
  id: string;
  at: Vec3;
  /** The way a plug comes away from it */
  out: Vec3;
  family: ConnectorFamily;
  /** Radius of the metal around it, meters */
  radius: number;
}

export interface PartModel {
  /** Key in the parts catalog; null is a plain box */
  model: string | null;
  size: Vec3;
  /** Turned adapters are a round bar, not a box */
  round?: boolean;
  /** An adjustable dipole on its stand, drawn as it is set */
  dipole?: DipolePose;
  /** A vertical rod on top, meters */
  rod?: number;
  /** The model is drawn turned by this around its left-right axis, degrees */
  tilt?: number;
  /** The model is drawn this far above its origin */
  lift?: number;
  ports: ReadonlyMap<string, PartPort>;
}

/** The connector as the cable router knows it. It has no UHF: an N plug has the same length and bend. */
export const ROUTED_AS: Readonly<Partial<Record<ConnectorFamily, ConnectorId>>> = {
  SMA: 'sma',
  BNC: 'bnc',
  MCX: 'sma',
  UHF: 'n',
  N: 'n',
  'USB-A': 'usb-a',
  'USB-C': 'usb-c',
  'USB-MICRO-B': 'usb-c',
  'TRS-3.5': 'audio-3.5',
};

const RADIUS: Readonly<Partial<Record<ConnectorFamily, number>>> = { SMA: 0.0045, MCX: 0.004, UHF: 0.0082, N: 0.0082, BNC: 0.0065 };
const radiusOf = (family: ConnectorFamily): number => RADIUS[family] ?? 0.007;

interface KnownModel {
  kind: HamDeviceKind;
  model: string;
  /** Port id of the station to the label in the catalog */
  ports: Readonly<Record<string, string>>;
}

const KNOWN: readonly KnownModel[] = [{ kind: 'laptop', model: 'laptop', ports: { usb1: 'USB port, right', usb2: 'USB port, left', audio: 'Headset jack' } }];

interface HamPart {
  kind: HamDeviceKind;
  profileId?: string;
  antennaKind?: string;
  /** Family and gender of each port the model has, when the model is only for those */
  fits?: Readonly<Record<string, string>>;
  model: string;
  /** Port id of the station to the connector's label on the model */
  ports: Readonly<Record<string, string>>;
  /** Ports that are inside or under a cover on the model: nothing on the bench plugs into them */
  hidden?: readonly string[];
  /** Stands on its connector: the model lies along its connector's axis, and is turned upright */
  isUpright?: boolean;
}

/** The equipment of the Technician missions */
const HAM_PARTS: readonly HamPart[] = [
  { kind: 'analyzer', fits: { rf: 'UHF jack' }, model: 'ant-analyzer', ports: { rf: 'ANT' } },
  { kind: 'circuit-board', model: 'practice-board', ports: {} },
  { kind: 'handheld', profileId: 'dual-band-ht', fits: { ant: 'SMA jack' }, model: 'ht-fm', ports: { ant: 'ANT' }, hidden: ['batt', 'spk'] },
  { kind: 'dmr-handheld', profileId: 'loaner-dmr-ht', fits: { ant: 'SMA jack' }, model: 'ht-dmr', ports: { ant: 'ANT' }, hidden: ['batt'] },
  { kind: 'antenna', antennaKind: 'rubber-duck', fits: { in: 'SMA plug' }, model: 'ht-antenna', ports: { in: 'ANT' }, isUpright: true },
  { kind: 'adapter', fits: { a: 'SMA plug', b: 'UHF jack' }, model: 'ham-sma-uhf', ports: { a: 'SMA', b: 'UHF' } },
];

const BOXES: Readonly<Partial<Record<HamDeviceKind, Vec3>>> = {
  adapter: [0.016, 0.016, 0.034],
  antenna: [0.075, 0.045, 0.075],
  handheld: [0.06, 0.12, 0.035],
  mobile: [0.16, 0.05, 0.16],
  'hf-rig': [0.25, 0.09, 0.24],
  'power-supply': [0.16, 0.07, 0.2],
};
const ANTENNA_ROD = 0.49;

export interface BenchPart extends AntennaSet {
  kind: HamDeviceKind;
  profileId?: string;
  antennaKind?: string;
  ports: readonly PortDef[];
}

/** Straight through: one connector on each end of a round bar */
function adapter(size: Vec3, ports: readonly PortDef[]): PartModel {
  const middle = size[1] / 2;
  const place = (p: PortDef, i: number): PartPort => {
    const way = i === 0 ? -1 : 1;

    return { id: p.id, at: [0, middle, (way * size[2]) / 2], out: [0, 0, way], family: p.family, radius: radiusOf(p.family) };
  };

  return { model: null, size, round: true, ports: new Map(ports.map((p, i) => [p.id, place(p, i)])) };
}

/** The model of a piece of ham equipment; null when there is none with the connectors this one has */
function hamModel(part: BenchPart): PartModel | null {
  const known = HAM_PARTS.find(
    (k) =>
      k.kind === part.kind &&
      (k.profileId === undefined || k.profileId === part.profileId) &&
      (k.antennaKind === undefined || k.antennaKind === part.antennaKind) &&
      Object.entries(k.fits ?? {}).every(([id, what]) => part.ports.some((p) => p.id === id && `${p.family} ${p.gender}` === what))
  );
  const data = known && KIT[known.model];
  if (!known || !data) return null;
  const [w, h, d] = data.size;
  const upright = ([x, y, z]: readonly number[]): Vec3 => (known.isUpright ? [x, -z, y] : [x, y, z]);
  // Small adapters are drawn around their axis, not on their underside
  const lift = !known.isUpright && data.mates.length > 0 && data.mates.every((m) => m.at[1] === 0) ? h / 2 : 0;
  const ports = new Map<string, PartPort>();
  for (const p of part.ports) {
    const mate = data.mates.find((m) => m.label === known.ports[p.id]);
    if (mate) {
      const [x, y, z] = upright(mate.at);
      ports.set(p.id, { id: p.id, at: [x, y + lift, z], out: upright(mate.out), family: p.family, radius: radiusOf(p.family) });
    } else if (known.ports[p.id] || !known.hidden?.includes(p.id)) return null;
  }

  return { model: known.model, size: known.isUpright ? [w, d, h] : [w, h, d], lift, ports, ...(known.isUpright ? { tilt: 90 } : {}) };
}

/** Which 3D part stands for a bench object */
export function modelFor(part: BenchPart, catalog: PartsCatalog): PartModel {
  const kit = kitModel(part);
  if (kit) {
    const ports = part.ports.flatMap((p): [string, PartPort][] => {
      const port = kit.ports.find((q) => q.id === p.id);

      return port ? [[p.id, { ...port, family: p.family, radius: radiusOf(p.family) }]] : [];
    });

    return { model: kit.model, size: kit.size, lift: kit.lift, dipole: kit.dipole, ports: new Map(ports) };
  }
  const ham = hamModel(part);
  if (ham) return ham;
  const known = KNOWN.find((k) => k.kind === part.kind);
  const type = known && catalog[known.model];
  if (known && type) {
    const ports = part.ports.flatMap((p): [string, PartPort][] => {
      const port = type.ports.find((q) => q.label === known.ports[p.id]);

      return port ? [[p.id, { id: p.id, at: port.at, out: port.out, family: p.family, radius: radiusOf(p.family) }]] : [];
    });
    if (ports.length === part.ports.length) {
      return { model: known.model, size: type.size, ports: new Map(ports) };
    }
  }
  const size = BOXES[part.kind] ?? [0.12, 0.05, 0.1];
  if (part.kind === 'adapter' && part.ports.length === 2) {
    return adapter(size, part.ports);
  }
  const place = (p: PortDef, i: number): PartPort => ({
    id: p.id,
    at: [size[0] * ((i + 1) / (part.ports.length + 1) - 0.5), Math.min(size[1] / 2, 0.022), size[2] / 2],
    out: [0, 0, 1],
    family: p.family,
    radius: radiusOf(p.family),
  });

  return { model: null, size, rod: part.kind === 'antenna' ? ANTENNA_ROD : undefined, ports: new Map(part.ports.map((p, i) => [p.id, place(p, i)])) };
}
