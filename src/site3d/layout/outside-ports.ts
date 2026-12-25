/**
 * Connectors of the units outside the rooms that have no model, by station, unit and label: `catalog/outside-ports.json`.
 * The facts are those of the station data (editor/station-plan/gw-01-facts.ts), where the units are what a product still has
 * to meet. Where that names no connector, the entry says only which kind of cable goes there.
 * Every unit of the stations with labeled connectors names a model now, so the table is empty: an entry is for a new unit
 * whose model is not made yet.
 */
import table from '../catalog/outside-ports.json';
import type { CableKind, PortRef, PortType, SiteLayout } from './site-layout';
import { splitRef } from './transform';

export type OutsidePort = Omit<PortType, 'label' | 'at' | 'out'> | { readonly cable: CableKind };

const STATIONS = table as unknown as Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, OutsidePort>>>>>>;

/** Undefined for a part in the rooms, a unit with a model, and a connector that is not in the table */
export function outsidePort(layout: SiteLayout, ref: PortRef): OutsidePort | undefined {
  if (!ref.startsWith('@')) return undefined;
  const { part, label } = splitRef(ref.slice(1));
  if (label === undefined || !Object.hasOwn(layout.outside, part) || layout.outside[part].model !== undefined) return undefined;
  const ports = STATIONS[layout.like ?? layout.station]?.[part];

  return ports && Object.hasOwn(ports, label) ? ports[label] : undefined;
}
