/**
 * @file variant - Deliberate faults on top of a station
 * @description A variant is a small file of its own, `layout/variants/<id>.json`. It names a station and the faults to
 * put in it. The layout of the station is read and never changed: `applyVariant` answers a new one.
 */
import type { CableLink, PartKey, PartsCatalog, PortRef, SiteLayout } from '../layout/site-layout';
import { findPart, portType, splitRef } from '../layout/transform';

export type Fault =
  | { readonly kind: 'missing-cable'; readonly cable: string }
  /** `end` is the end that is in `port` instead of its own */
  | { readonly kind: 'wrong-port'; readonly cable: string; readonly end: 'from' | 'to'; readonly port: PortRef }
  | { readonly kind: 'no-power'; readonly part: PartKey }
  /** The power outlet of a UPS, a transfer switch or a power strip */
  | { readonly kind: 'dead-outlet'; readonly port: PortRef };

export interface FaultVariant {
  readonly version: 1;
  readonly name: string;
  /** Station id, such as VT-01 */
  readonly station: string;
  readonly faults: readonly Fault[];
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 120;

function readFault(value: unknown): Fault | undefined {
  const { kind, cable, end, port, part } = (value ?? {}) as Record<string, unknown>;
  if (kind === 'missing-cable' && isText(cable)) return { kind, cable };
  if (kind === 'wrong-port' && isText(cable) && (end === 'from' || end === 'to') && isText(port)) return { kind, cable, end, port };
  if (kind === 'no-power' && isText(part)) return { kind, part };
  if (kind === 'dead-outlet' && isText(port)) return { kind, port };

  return undefined;
}

/** The variant in a parsed file, with nothing else that the file may hold, or undefined */
export function readVariant(value: unknown): FaultVariant | undefined {
  const { version, name, station, faults } = (value ?? {}) as Record<string, unknown>;
  if (version !== 1 || !isText(name) || !isText(station) || !Array.isArray(faults)) return undefined;
  const read = faults.map(readFault);

  return read.includes(undefined) ? undefined : { version, name, station, faults: read as Fault[] };
}

const isFree = (layout: SiteLayout, port: PortRef, capacity = 1): boolean => layout.cables.filter((c) => c.from === port || c.to === port).length < capacity;

/** Connectors that a plug fits into by its make alone, whatever runs in the cable, and that are free */
export function otherPorts(layout: SiteLayout, catalog: PartsCatalog, cable: CableLink, end: 'from' | 'to'): PortRef[] {
  const own = portType(layout, catalog, cable[end]);
  if (!own || cable.joined || cable[end].startsWith('@')) return [];
  const { part } = splitRef(cable[end]);
  const found = findPart(layout, part);
  const model = found && ('unit' in found ? found.unit.model : found.item.model);
  const ports = (model && catalog[model]?.ports) || [];

  return ports
    .filter((p) => p.connector === own.connector && p.gender === own.gender)
    .filter((p) => isFree(layout, `${part}:${p.label}`, p.capacity))
    .map((p) => `${part}:${p.label}`)
    .filter((port) => port !== cable[end]);
}

/** The outlets of a unit that a power cable is in */
export const outletsOf = (layout: SiteLayout, part: PartKey): PortRef[] =>
  layout.cables.flatMap((c) => (c.kind === 'power' && splitRef(c.from).part === part && splitRef(c.from).label !== undefined ? [c.from] : []));

/** The cable, part or outlet that a fault is on */
export const subjectOf = (fault: Fault): string => (fault.kind === 'no-power' ? fault.part : fault.kind === 'dead-outlet' ? fault.port : fault.cable);

/** Why a fault cannot be in this station, or undefined */
export function whyNotFault(layout: SiteLayout, catalog: PartsCatalog, fault: Fault): string | undefined {
  if (fault.kind === 'no-power') return findPart(layout, fault.part) ? undefined : `There is no part ${fault.part} in ${layout.station}.`;
  if (fault.kind === 'dead-outlet') return outletsOf(layout, splitRef(fault.port).part).includes(fault.port) ? undefined : `No power cable is in ${fault.port}.`;
  const cable = layout.cables.find((c) => c.id === fault.cable);
  if (!cable) return `There is no cable ${fault.cable} in ${layout.station}.`;
  if (fault.kind === 'missing-cable') return undefined;

  return otherPorts(layout, catalog, cable, fault.end).includes(fault.port) ? undefined : `The plug of ${cable.id} does not fit in ${fault.port}, or something is in it already.`;
}

/** The layout with the cables as the faults leave them. Without a cable fault it is the same layout. Parts stay. */
export function applyVariant(layout: SiteLayout, { faults }: Pick<FaultVariant, 'faults'>): SiteLayout {
  const missing = new Set(faults.flatMap((f) => (f.kind === 'missing-cable' ? [f.cable] : [])));
  const moved = new Map(faults.flatMap((f) => (f.kind === 'wrong-port' ? [[f.cable, f] as const] : [])));
  if (missing.size === 0 && moved.size === 0) return layout;
  const cables = layout.cables
    .filter((c) => !missing.has(c.id))
    .map((c) => {
      const f = moved.get(c.id);

      return f ? { ...c, [f.end]: f.port } : c;
    });

  return { ...layout, cables };
}
