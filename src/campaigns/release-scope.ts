/**
 * @file release-scope - What the public release leaves out until it is finished
 * @description Version 2.0.0 is Campaigns 1, 2, 3 and 6. Campaigns 4 and 5, Range Watch and every sandbox come with
 * version 2.1.0. A production build does not register them, so they are in no list and a direct link leads to the mission
 * list. Development builds (the dev server, the browser tests, the trial copy) keep everything.
 *
 * To release one: take it off this list.
 */
import type { CampaignData } from './campaign-types';

const LATER_CAMPAIGNS = new Set(['ccs', 'signal-hunter', 'range-watch']);

/** Sandboxes open in a production build */
const HAS_SANDBOXES = false;

export function isCampaignReleased(id: string, isDevBuild = __DEV_HOOKS__): boolean {
  return isDevBuild || !LATER_CAMPAIGNS.has(id);
}

/** True for the free `/sandbox` page and for a mission of the type Sandbox */
export function areSandboxesReleased(isDevBuild = __DEV_HOOKS__): boolean {
  return isDevBuild || HAS_SANDBOXES;
}

/** The missions of a campaign that this build may show */
export function releasedMissions(campaign: Pick<CampaignData, 'scenarios'>, isDevBuild = __DEV_HOOKS__): CampaignData['scenarios'] {
  return campaign.scenarios.filter((mission) => mission.missionType !== 'Sandbox' || areSandboxesReleased(isDevBuild));
}
