/**
 * @file check-station - The KLGS connection check run on a layout, and its findings in words
 */
import { checkStation, type Finding, readStationPlan } from '@klgs/station-plan';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import { checkLayout, FACTS } from '../../src/site3d/editor/station-plan/check-layout';
import { type CableLengths, exportStationPlan, lengthsOf, type Plan, type StationFacts, VT01 } from '../../src/site3d/editor/station-plan/export-station-plan';
import type { PartsCatalog, SiteLayout } from '../../src/site3d/layout/site-layout';
import layoutFile from '../../src/site3d/layout/vt-01.json';

export const vt01 = layoutFile as unknown as SiteLayout;

/** Laying the cables takes most of the time, so a layout has them laid once */
const laid = new WeakMap<SiteLayout, CableLengths>();
function lengths(layout: SiteLayout, station: StationFacts = VT01): CableLengths {
  const found = laid.get(layout) ?? lengthsOf(layout, station.choices);
  laid.set(layout, found);

  return found;
}

/** @param alter A fault in the facts or the settings, which the layout does not hold */
export function check(layout: SiteLayout, alter?: (plan: Plan) => void, station?: StationFacts): Finding[] {
  const plan = exportStationPlan(layout, station, lengths(layout, station));
  alter?.(plan);

  return checkStation(readStationPlan(plan));
}

/** Unit, port and cable, so that a new finding says what to look at */
export function inWords(f: Finding, layout: SiteLayout): string {
  const cables = f.links.map((id) => {
    const c = layout.cables.find((x) => x.id === id);

    return c ? `cable ${id} (${c.carries}: ${c.from} to ${c.to})` : `cable ${id}`;
  });

  return [`${f.severity} ${f.code}`, `unit ${f.units.join(', ')}`, `port ${f.ports.join(', ')}`, cables.join(', ') || 'no cable', JSON.stringify(f.values)].join(' | ');
}

/** What the level editor lists for a layout, in the words of the check: severity, code, ports and units */
export const inEditor = (layout: SiteLayout): string[] =>
  checkLayout(layout, catalogFile as unknown as PartsCatalog, lengths(layout, FACTS[layout.station])).map(
    (p) => `${p.severity} ${p.code} ${p.refs.map((ref) => ref.replace(/^@/u, '')).join(' ')}`
  );
