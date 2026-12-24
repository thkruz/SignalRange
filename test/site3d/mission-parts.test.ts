/**
 * @file mission-parts.test - Every mission finds the parts that it needs in its station, and an edit that takes one away is seen
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ccsCampaignData } from '../../src/campaigns/ccs/campaign-data';
import { frontlineCampaignData } from '../../src/campaigns/frontline/campaign-data';
import { hamSdrCampaignData } from '../../src/campaigns/ham-sdr/campaign-data';
import { natsCampaignData } from '../../src/campaigns/nats/campaign-data';
import { natsEuCampaignData } from '../../src/campaigns/nats-eu/campaign-data';
import { geolocationCampaignData } from '../../src/campaigns/signal-hunter/campaign-data';
import { lostParts, missionParts, missionsOf, namesOf } from '../../src/site3d/editor/mission-parts';
import type { SiteLayout } from '../../src/site3d/layout/site-layout';
import { SITES } from '../../src/site3d/sites';

const campaigns = [natsCampaignData, natsEuCampaignData, hamSdrCampaignData, ccsCampaignData, geolocationCampaignData, frontlineCampaignData];
const partsOf = (layout: SiteLayout): string[] => [...layout.racks.flatMap((r) => r.units), ...layout.items].map((p) => p.part);

describe.each(Object.values(SITES).map((s) => [s.station, s] as const))('the missions of %s', (station, site) => {
  const layout = JSON.parse(readFileSync(`src/site3d/layout/${station.toLowerCase()}.json`, 'utf8')) as SiteLayout;
  // A copy without missions of its own is tried in those of the station it was made from
  const own = missionsOf(station, campaigns);
  const missions = own.length > 0 || site.from === undefined ? own : missionsOf(site.from.toUpperCase(), campaigns);
  const needs = missionParts(missions, site);

  it('need only parts that the station has', () => {
    expect(missions.length).toBeGreaterThan(0);
    const has = new Set(partsOf(layout));
    const missing = [...needs].filter(([part]) => !has.has(part)).map(([part, by]) => `${part}: ${namesOf(by, missions.length)}`);
    expect(missing).toEqual([]);
  });

  it('are named when an edit takes such a part away or makes it another model', () => {
    const part = [...needs.keys()].find((p) => layout.racks.some((r) => r.units.some((u) => u.part === p))) ?? '';
    expect(needs.get(part)?.length).toBeGreaterThan(0);
    const edit = (change: (units: SiteLayout['racks'][number]['units']) => SiteLayout['racks'][number]['units']): SiteLayout => ({
      ...layout,
      racks: layout.racks.map((r) => ({ ...r, units: change(r.units) })),
    });
    expect(lostParts(layout, layout, needs.keys())).toEqual([]);
    expect(
      lostParts(
        layout,
        edit((units) => units.filter((u) => u.part !== part)),
        needs.keys()
      )
    ).toEqual([part]);
    expect(
      lostParts(
        layout,
        edit((units) => units.map((u) => (u.part === part ? { ...u, model: 'other' } : u))),
        needs.keys()
      )
    ).toEqual([part]);
  });
});

it('finds a part in any place of a step', () => {
  const step = { id: 's', conditions: [{ type: 'unit-read', params: { part: 'a.1' } }], failWhen: [{ condition: { type: 'unit-read', params: { part: 'b.1' } } }] };
  const mission = { campaign: 'c', id: 'm', name: '1 M', objectives: [step] as never };
  expect([...missionParts([mission], SITES['vt-01'] ?? Object.values(SITES)[0]).keys()]).toEqual(['workstation.1', 'a.1', 'b.1']);
});
