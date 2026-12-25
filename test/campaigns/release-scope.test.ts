import { installCampaign, registerCampaignCard } from '@app/campaigns/campaign-loader';
import { CampaignManager } from '@app/campaigns/campaign-manager';
import { natsCampaignData } from '@app/campaigns/nats/campaign-data';
import { SCENARIOS } from '@app/campaigns/scenario-list';
import { achievementCatalog } from '@app/user-account/achievement-catalog';

const ALL = ['nats', 'nats-eu', 'ham-sdr', 'ccs', 'signal-hunter', 'frontline', 'range-watch'];

const LATER = ['ccs', 'signal-hunter', 'range-watch'];

/** What the lists hold after start-up, in a production build or a development build */
function start(isDevBuild: boolean): { campaigns: string[]; disabled: string[]; openSandboxes: string[] } {
  vi.stubGlobal('__DEV_HOOKS__', isDevBuild);
  (CampaignManager as unknown as { instance_: unknown }).instance_ = null;
  SCENARIOS.length = 0;
  for (const id of ALL) registerCampaignCard(id);
  installCampaign(natsCampaignData);
  const campaigns = CampaignManager.getInstance().getAllCampaigns();

  return {
    campaigns: campaigns.map((c) => c.id),
    disabled: campaigns.filter((c) => c.isDisabled).map((c) => c.id),
    openSandboxes: SCENARIOS.filter((s) => s.missionType === 'Sandbox' && !s.isDisabled).map((s) => s.id),
  };
}

describe('release scope', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists everything in a production build and disables what is under construction', () => {
    const { campaigns, disabled, openSandboxes } = start(false);

    expect(campaigns).toEqual(ALL);
    expect(disabled).toEqual(LATER);
    expect(openSandboxes).toEqual([]);
    expect(SCENARIOS.some((s) => s.id === 'nats-sandbox')).toBe(true);
    expect(SCENARIOS.filter((s) => !s.isDisabled).length).toBeGreaterThan(80);
  });

  it('disables no mission of Campaigns 1, 2, 3 and 6 but the sandboxes', () => {
    start(false);
    const open = CampaignManager.getInstance()
      .getAllCampaigns()
      .filter((c) => !c.isDisabled);

    expect(open.flatMap((c) => c.scenarios).filter((s) => s.isDisabled && s.missionType !== 'Sandbox')).toEqual([]);
  });

  it('leaves no open mission that waits for one under construction', () => {
    start(false);
    const open = new Set(SCENARIOS.filter((s) => !s.isDisabled).map((s) => s.id));

    expect(
      SCENARIOS.filter((s) => open.has(s.id))
        .flatMap((s) => s.prerequisiteScenarioIds ?? [])
        .filter((id) => !open.has(id))
    ).toEqual([]);
  });

  it('gives no campaign award for a campaign under construction, but counts its completed missions as service', () => {
    start(false);
    const awards = achievementCatalog(CampaignManager.getInstance().getAllCampaigns());
    const old = CampaignManager.getInstance()
      .getCampaign('signal-hunter')!
      .scenarios.find((s) => s.missionType !== 'Sandbox')!;

    expect(awards.filter((a) => LATER.includes(a.id.replace('campaign-', '')))).toEqual([]);
    expect(awards.find((a) => a.id === 'service-1')!.qualifies({ scenarioId: old.id } as never)).toBe(true);
  });

  it('opens everything in a development build', () => {
    const { campaigns, disabled, openSandboxes } = start(true);

    expect(campaigns).toEqual(ALL);
    expect(disabled).toEqual([]);
    expect(openSandboxes).toContain('nats-sandbox');
  });
});
