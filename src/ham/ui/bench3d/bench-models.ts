/**
 * @file bench-models - The 3D part for every kind of bench object
 * @description A part of the shared catalog where there is a model of it, else a labeled box with connectors in sensible
 * places. In the axes of the part, meters. Pure.
 */

import type { ConnectorFamily, HamDeviceKind, PortDef } from '@app/ham/ham-types';
import { add, turned, turnOf } from '@app/site3d/layout/pose';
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
  /** The connector is on the end of a lead that stays on the part; `at` is where it lies while it is free */
  lead?: PartLead;
}

/** Where a fixed lead leaves the part, and the plug it has there */
export interface PartLead {
  at: Vec3;
  out: Vec3;
  family: ConnectorFamily;
  gender: PortDef['gender'];
  /** Model of the plug at the part, when its family has none */
  plug?: string;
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
  /** It is outdoors: only the end of its lead is here, at the wall plate */
  isOutside?: boolean;
}

/** The end of an outdoor antenna's lead: an N plug in the wall plate and a UHF jack for the bench cable */
export const OUTSIDE_LEAD = 'outside-lead';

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
  'MINI-DIN-6': 'audio-3.5',
  POWERPOLE: 'audio-3.5',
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
  /** Only where the place has this part, which holds it up */
  needs?: string;
  /** Ports that are inside or under a cover on the model: nothing on the bench plugs into them */
  hidden?: readonly string[];
  /** Turned by this around its left-right axis, degrees: 90 stands a model that lies along its connector's axis upright */
  tilt?: number;
  /** Ports on a lead that stays on the part, and the plug at the part's end of it */
  leads?: Readonly<Record<string, Pick<PartLead, 'family' | 'gender' | 'plug'>>>;
}

/** The equipment of the Technician missions */
const HAM_PARTS: readonly HamPart[] = [
  { kind: 'analyzer', fits: { rf: 'UHF jack' }, model: 'ant-analyzer', ports: { rf: 'ANT' } },
  { kind: 'circuit-board', model: 'practice-board', ports: {} },
  { kind: 'handheld', profileId: 'dual-band-ht', fits: { ant: 'SMA jack' }, model: 'ht-fm', ports: { ant: 'ANT' }, hidden: ['batt', 'spk'] },
  { kind: 'dmr-handheld', profileId: 'loaner-dmr-ht', fits: { ant: 'SMA jack' }, model: 'ht-dmr', ports: { ant: 'ANT' }, hidden: ['batt'] },
  { kind: 'antenna', antennaKind: 'rubber-duck', fits: { in: 'SMA plug' }, model: 'ht-antenna', ports: { in: 'ANT' }, tilt: 90 },
  { kind: 'adapter', fits: { a: 'SMA plug', b: 'UHF jack' }, model: 'ham-sma-uhf', ports: { a: 'SMA', b: 'UHF' } },
  { kind: 'adapter', fits: { a: 'UHF jack', b: 'UHF jack' }, model: 'ham-uhf-barrel', ports: { a: 'UHF A', b: 'UHF B' } },
  { kind: 'mobile', profileId: 'dual-band-mobile', fits: { ant: 'UHF jack' }, model: 'mob-radio', ports: { ant: 'ANT', data: 'DATA', dc: 'DC IN' } },
  { kind: 'swr-meter', model: 'swr-meter', ports: { tx: 'TX', ant: 'ANT' } },
  { kind: 'power-supply', model: 'psu-clean', ports: { 'dc-out': 'DC OUT' } },
  { kind: 'battery', model: 'battery', ports: { 'dc-out': 'DC OUT' } },
  { kind: 'noise-source', model: 'psu-noisy', ports: {} },
  { kind: 'charger', model: 'psu-charger', ports: {} },
  // A load of this size has a jack and cannot hang from a radio: it comes with a short lead, plug to plug
  { kind: 'dummy-load', fits: { in: 'UHF plug' }, model: 'dummy-load-100w', ports: { in: 'RF IN' }, leads: { in: { family: 'UHF', gender: 'plug' } } },
  {
    kind: 'audio-interface',
    model: 'packet-interface',
    ports: { radio: 'RADIO', usb: 'USB' },
    leads: { radio: { family: 'MINI-DIN-6', gender: 'plug' }, usb: { family: 'USB-A', gender: 'plug', plug: 'ham-usb-b-plug-end' } },
  },
  { kind: 'duplexer', model: 'duplexer', ports: { common: 'COMMON', vhf: '2M', uhf: '70CM' } },
  { kind: 'antenna', antennaKind: 'df-yagi', fits: { in: 'UHF jack' }, model: 'yagi-df', ports: { in: 'FEED' }, tilt: 90 },
  { kind: 'antenna', antennaKind: 'ten-meter-dipole', fits: { in: 'UHF jack' }, model: 'wire-dipole', ports: { in: 'FEED' } },
  { kind: 'antenna', antennaKind: 'quarter-wave-vertical', fits: { in: 'UHF jack' }, model: 'vertical-outdoor', ports: { in: 'FEED' }, needs: 'portable-mast' },
  // It points up over the trees, where the satellite comes from
  { kind: 'antenna', antennaKind: 'dual-band-yagi', fits: { in: 'UHF jack' }, model: 'yagi-sat', ports: { in: 'FEED' }, tilt: -35 },
  { kind: 'hf-rig', profileId: 'loaner-hf', fits: { ant: 'BNC jack' }, model: 'hf-radio', ports: { ant: 'ANT', dc: 'DC IN' } },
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
/** The free end of a fixed lead lies this far in front of the connector it comes from */
const LEAD_REACH = 0.11;

export interface BenchPart extends AntennaSet {
  kind: HamDeviceKind;
  profileId?: string;
  antennaKind?: string;
  /** It is an antenna in the yard */
  isOutside?: boolean;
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

/** A quarter turn without the last digits of its sine */
const tidy = (v: number): number => Math.round(v * 1e9) / 1e9;

/** The model of a piece of ham equipment; null when there is none with the connectors this one has */
/** How the model of a mission's equipment stands: turned around its left-right axis, degrees, and above its origin, meters */
export function drawnAs(model: string): { readonly tilt: number; readonly lift: number } {
  const tilt = HAM_PARTS.find((k) => k.model === model)?.tilt ?? 0;
  const data = KIT[model];
  // Small adapters are drawn around their axis, not on their underside
  const isRound = !tilt && data !== undefined && data.mates.length > 0 && data.mates.every((m) => m.at[1] === 0);

  return { tilt, lift: isRound ? data.size[1] / 2 : 0 };
}

function hamModel(part: BenchPart, catalog: PartsCatalog): PartModel | null {
  const known = HAM_PARTS.find(
    (k) =>
      k.kind === part.kind &&
      (k.needs === undefined || catalog[k.needs] !== undefined) &&
      (k.profileId === undefined || k.profileId === part.profileId) &&
      (k.antennaKind === undefined || k.antennaKind === part.antennaKind) &&
      Object.entries(k.fits ?? {}).every(([id, what]) => part.ports.some((p) => p.id === id && `${p.family} ${p.gender}` === what))
  );
  const data = known && KIT[known.model];
  if (!known || !data) return null;
  const [w, h, d] = data.size;
  const tilt = known.tilt ?? 0;
  const tilted = (v: readonly number[]): Vec3 => {
    const [x, y, z] = tilt ? turned(turnOf([tilt, 0, 0]), v as Vec3) : v;

    return [x, tidy(y), tidy(z)];
  };
  const [c, s] = [Math.abs(Math.cos((tilt * Math.PI) / 180)), Math.abs(Math.sin((tilt * Math.PI) / 180))];
  const { lift } = drawnAs(known.model);
  const ports = new Map<string, PartPort>();
  for (const p of part.ports) {
    const mate = data.mates.find((m) => m.label === known.ports[p.id]);
    if (mate) {
      const [x, y, z] = tilted(mate.at);
      const port: PartPort = { id: p.id, at: [x, y + lift, z], out: tilted(mate.out), family: p.family, radius: radiusOf(p.family) };
      const lead = known.leads?.[p.id];
      const reach = add(port.at, [port.out[0] * LEAD_REACH, port.out[1] * LEAD_REACH, port.out[2] * LEAD_REACH]);
      ports.set(p.id, lead ? { ...port, at: reach, lead: { ...lead, at: port.at, out: port.out } } : port);
    } else if (known.ports[p.id] || !known.hidden?.includes(p.id)) return null;
  }

  return { model: known.model, size: [w, tidy(h * c + d * s), tidy(h * s + d * c)], lift, ports, ...(tilt ? { tilt } : {}) };
}

/** The model stood on end, so that port `id` points straight down: an adapter on the top of a handheld */
export function stood(model: PartModel, id: string): PartModel {
  const own = model.ports.get(id);
  if (!own || model.tilt || Math.abs(own.out[2]) < 0.99) return model;
  const tilt = own.out[2] > 0 ? 90 : -90;
  const lift = model.lift ?? 0;
  const up = ([x, y, z]: Vec3, drop = 0): Vec3 => {
    const [a, b, c] = turned(turnOf([tilt, 0, 0]), [x, y - drop, z]);

    return [a, tidy(b), tidy(c)];
  };
  const [w, h, d] = model.size;

  return { ...model, tilt, lift: 0, size: [w, d, h], ports: new Map([...model.ports].map(([key, p]) => [key, { ...p, at: up(p.at, lift), out: up(p.out) }])) };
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
  if (part.isOutside && part.ports[0]?.family === 'UHF') {
    const [{ id, family }] = part.ports;

    return { model: OUTSIDE_LEAD, isOutside: true, size: [0.02, 0.02, 0.05], ports: new Map([[id, { id, at: [0, 0, 0], out: [0, 0, 1], family, radius: radiusOf(family) }]]) };
  }
  const ham = hamModel(part, catalog);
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
