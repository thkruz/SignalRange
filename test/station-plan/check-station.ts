/**
 * @file check-station - The KLGS connection check run on a layout, and its findings in words
 */
import { checkStation, type Finding, readStationPlan } from '@klgs/station-plan';
import type { SiteLayout } from '../../src/site3d/layout/site-layout';
import layoutFile from '../../src/site3d/layout/vt-01.json';
import { exportStationPlan, type Plan, type StationFacts } from './export-station-plan';

export const vt01 = layoutFile as unknown as SiteLayout;

/** @param alter A fault in the facts or the settings, which the layout does not hold */
export function check(layout: SiteLayout, alter?: (plan: Plan) => void, station?: StationFacts): Finding[] {
  const plan = exportStationPlan(layout, station);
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
