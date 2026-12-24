/**
 * @file bench-models - The 3D part for every kind of bench object
 * @description A part of the shared catalog where there is a model of it, else a labeled box with connectors in sensible
 * places. In the axes of the part, meters. Pure.
 */

import type { ConnectorFamily, HamDeviceKind, PortDef } from '@app/ham/ham-types';
import type { ConnectorId, PartsCatalog, Vec3 } from '@app/site3d/layout/site-layout';
import { kitModel } from './sdr-parts';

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
  /** A vertical rod on top, meters */
  rod?: number;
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

const BOXES: Readonly<Partial<Record<HamDeviceKind, Vec3>>> = {
  adapter: [0.016, 0.016, 0.034],
  antenna: [0.075, 0.045, 0.075],
  handheld: [0.06, 0.12, 0.035],
  mobile: [0.16, 0.05, 0.16],
  'hf-rig': [0.25, 0.09, 0.24],
  'power-supply': [0.16, 0.07, 0.2],
};
const ANTENNA_ROD = 0.49;

export interface BenchPart {
  kind: HamDeviceKind;
  profileId?: string;
  antennaKind?: string;
  /** Length of each element of a dipole, meters */
  elementsM?: readonly number[];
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

/** Which 3D part stands for a bench object */
export function modelFor(part: BenchPart, catalog: PartsCatalog): PartModel {
  const kit = kitModel(part);
  if (kit) {
    const ports = part.ports.flatMap((p): [string, PartPort][] => {
      const port = kit.ports.find((q) => q.id === p.id);

      return port ? [[p.id, { ...port, family: p.family, radius: radiusOf(p.family) }]] : [];
    });

    return { model: kit.model, size: kit.size, lift: kit.lift, ports: new Map(ports) };
  }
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
