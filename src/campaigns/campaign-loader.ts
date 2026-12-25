/**
 * @file campaign-loader - Loads the code of a campaign when the player chooses it
 * @description The menus list every campaign from `campaign-catalog.json`, which
 * `test/campaigns/campaign-catalog.test.ts` writes and checks. A campaign's own files stay out of the entry file.
 */
import catalog from './campaign-catalog.json';
import { CampaignManager } from './campaign-manager';
import type { CampaignData } from './campaign-types';
import { isCampaignReleased, releasedMissions } from './release-scope';
import { isScenarioLoaded, putScenario, SCENARIOS } from './scenario-list';

const LOADERS: Record<string, () => Promise<CampaignData>> = {
  nats: async () => (await import('./nats/campaign-data')).natsCampaignData,
  'nats-eu': async () => (await import('./nats-eu/campaign-data')).natsEuCampaignData,
  'ham-sdr': async () => (await import('./ham-sdr/campaign-data')).hamSdrCampaignData,
  ccs: async () => (await import('./ccs/campaign-data')).ccsCampaignData,
  'signal-hunter': async () => (await import('./signal-hunter/campaign-data')).geolocationCampaignData,
  frontline: async () => (await import('./frontline/campaign-data')).frontlineCampaignData,
  'range-watch': async () => (await import('./constellation-sandbox/campaign-data')).rangeWatchCampaignData,
  'nats-pilots': async () => (await import('./nats/pilots/wrong-port')).natsPilotsData,
};

export const CAMPAIGN_IDS = Object.keys(LOADERS);

const cards = catalog as unknown as CampaignData[];

/** List a campaign in the menus, without its code. A second call changes nothing, and neither does one for a campaign of a later release. */
export function registerCampaignCard(id: string, isDev = false): void {
  if (!isCampaignReleased(id)) return;
  const manager = CampaignManager.getInstance();
  if (!manager.getCampaign(id)) {
    const card = cards.find((c) => c.id === id);
    if (!card) return;
    const campaign = { ...card, scenarios: releasedMissions(card) };
    if (isDev) manager.registerDevCampaign(campaign);
    else manager.registerCampaign(campaign);
  }
  for (const scenario of manager.getCampaign(id)?.scenarios ?? []) if (!SCENARIOS.some((s) => s.id === scenario.id)) SCENARIOS.push(scenario);
}

/** Put the full missions where the cards of a listed campaign are */
export function installCampaign(full: CampaignData): void {
  const campaign = CampaignManager.getInstance().getCampaign(full.id);
  if (!campaign) return;
  const missions = releasedMissions(full);
  campaign.scenarios.splice(0, campaign.scenarios.length, ...missions);
  missions.forEach(putScenario);
}

/** True when nothing has to be fetched before a mission of this campaign starts */
export function isCampaignLoaded(id: string): boolean {
  const campaign = CampaignManager.getInstance().getCampaign(id);
  return !campaign || !LOADERS[id] || campaign.scenarios.every(isScenarioLoaded);
}

/** Fetch a listed campaign. A failed download rejects, and the next call tries again. */
export async function loadCampaign(id: string): Promise<void> {
  if (!isCampaignLoaded(id)) installCampaign(await LOADERS[id]());
}

/** For the authoring tools and the level editor, which look at every mission */
export async function loadAllCampaigns(): Promise<void> {
  await Promise.all(CAMPAIGN_IDS.map(loadCampaign));
}
