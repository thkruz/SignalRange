import { installCampaign, registerCampaignCard } from '@app/campaigns/campaign-loader';
import { CampaignManager } from '@app/campaigns/campaign-manager';
import { natsCampaignData } from '@app/campaigns/nats/campaign-data';
import { SCENARIOS } from '@app/campaigns/scenario-list';

const ALL = ['nats', 'nats-eu', 'ham-sdr', 'ccs', 'signal-hunter', 'frontline', 'range-watch'];

/** Campaign list and sandbox ids after start-up, in a production build or a development build */
function start(isDevBuild: boolean): { campaigns: string[]; sandboxes: string[] } {
  vi.stubGlobal('__DEV_HOOKS__', isDevBuild);
  (CampaignManager as unknown as { instance_: unknown }).instance_ = null;
  SCENARIOS.length = 0;
  for (const id of ALL) registerCampaignCard(id);
  installCampaign(natsCampaignData);

  return {
    campaigns: CampaignManager.getInstance()
      .getAllCampaigns()
      .map((c) => c.id),
    sandboxes: SCENARIOS.filter((s) => s.missionType === 'Sandbox' || s.id.includes('sandbox')).map((s) => s.id),
  };
}

describe('release scope', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows only Campaigns 1, 2, 3 and 6 and no sandbox in a production build', () => {
    const { campaigns, sandboxes } = start(false);

    expect(campaigns).toEqual(['nats', 'nats-eu', 'ham-sdr', 'frontline']);
    expect(sandboxes).toEqual([]);
    expect(SCENARIOS.length).toBeGreaterThan(80);
  });

  it('leaves no mission in the release that waits for a mission outside it', () => {
    start(false);
    const ids = new Set(SCENARIOS.map((s) => s.id));

    expect(SCENARIOS.flatMap((s) => s.prerequisiteScenarioIds ?? []).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('keeps everything in a development build', () => {
    const { campaigns, sandboxes } = start(true);

    expect(campaigns).toEqual(ALL);
    expect(sandboxes).toContain('nats-sandbox');
  });
});
