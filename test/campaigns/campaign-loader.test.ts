import { isCampaignLoaded, loadAllCampaigns, loadCampaign, registerCampaignCard } from '@app/campaigns/campaign-loader';
import { CampaignManager } from '@app/campaigns/campaign-manager';
import { isScenarioLoaded, SCENARIOS } from '@app/campaigns/scenario-list';
import { ScenarioManager } from '@app/scenario-manager';
import { describe, expect, it } from 'vitest';

const mission = (id: string) => SCENARIOS.find((s) => s.id === id);

describe('campaign loader', () => {
  it('lists a campaign as cards, and swaps in the full missions when it is chosen', async () => {
    registerCampaignCard('ccs');
    registerCampaignCard('ham-sdr');
    const campaign = CampaignManager.getInstance().getCampaign('ccs');
    const listed = campaign?.scenarios;
    const order = SCENARIOS.map((s) => s.id);

    expect([isCampaignLoaded('ccs'), isScenarioLoaded(mission('ccs-scenario1'))]).toEqual([false, false]);
    expect(mission('ccs-scenario1')?.objectives?.length).toBeGreaterThan(0);
    expect(() => {
      ScenarioManager.getInstance().scenario = 'ccs-scenario1';
    }).toThrow('is not loaded');

    await loadCampaign('ccs');

    expect([isCampaignLoaded('ccs'), isCampaignLoaded('ham-sdr')]).toEqual([true, false]);
    // A page that holds the list sees the full missions too
    expect(listed).toBe(CampaignManager.getInstance().getCampaign('ccs')?.scenarios);
    expect(listed?.every(isScenarioLoaded)).toBe(true);
    expect(SCENARIOS.map((s) => s.id)).toEqual(order);
    ScenarioManager.getInstance().scenario = 'ccs-scenario1';
    expect(ScenarioManager.getInstance().data.id).toBe('ccs-scenario1');
  });

  it('never lists a campaign that its gate did not', async () => {
    await loadAllCampaigns();
    await loadCampaign('no-such-campaign');
    expect(SCENARIOS.some((s) => s.id.startsWith('frontline-'))).toBe(false);
    expect(CampaignManager.getInstance().getCampaign('frontline')).toBeUndefined();
  });
});
