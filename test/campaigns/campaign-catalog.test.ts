import { existsSync } from 'node:fs';
import type { CampaignData } from '@app/campaigns/campaign-types';
import { ccsCampaignData } from '@app/campaigns/ccs/campaign-data';
import { rangeWatchCampaignData } from '@app/campaigns/constellation-sandbox/campaign-data';
import { frontlineCampaignData } from '@app/campaigns/frontline/campaign-data';
import { hamSdrCampaignData } from '@app/campaigns/ham-sdr/campaign-data';
import { natsCampaignData } from '@app/campaigns/nats/campaign-data';
import { natsPilotsData } from '@app/campaigns/nats/pilots/wrong-port';
import { natsEuCampaignData } from '@app/campaigns/nats-eu/campaign-data';
import { geolocationCampaignData } from '@app/campaigns/signal-hunter/campaign-data';
import { scenarioCharacters } from '@app/pages/selection-crew';
import type { ScenarioData } from '@app/ScenarioData';
import { describe, expect, it } from 'vitest';

/** What the menus show of a mission: no settings, no dialog, and of a step only what is counted */
function toCard(scenario: ScenarioData): object {
  const { settings: _settings, dialogClips: _clips, objectives, seed: _seed, crew: _crew, ...rest } = scenario;
  return { ...rest, crew: [...scenarioCharacters(scenario)], objectives: objectives?.map(({ id, isOptional, nice }) => ({ id, isOptional, nice })) };
}

const FULL: CampaignData[] = [
  natsCampaignData,
  natsEuCampaignData,
  hamSdrCampaignData,
  ccsCampaignData,
  geolocationCampaignData,
  frontlineCampaignData,
  rangeWatchCampaignData,
  natsPilotsData,
];
const FILE = 'src/campaigns/campaign-catalog.json';

describe('campaign catalog', () => {
  it('matches the campaigns (after a change run this test with -u)', async () => {
    const cards = FULL.map((campaign) => ({ ...campaign, scenarios: campaign.scenarios.map(toCard) }));
    await expect(`${JSON.stringify(cards, null, 2)}\n`).toMatchFileSnapshot(`../../${FILE}`);
    expect(existsSync(FILE)).toBe(true);
  });

  it('loses nothing in JSON', () => {
    const odd: string[] = [];
    const walk = (value: unknown, path: string): void => {
      if (typeof value === 'function' || value instanceof Date || value instanceof Map || value instanceof Set) odd.push(path);
      else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
    };
    for (const campaign of FULL) walk({ ...campaign, scenarios: campaign.scenarios.map(toCard) }, campaign.id);
    expect(odd).toEqual([]);
  });
});
