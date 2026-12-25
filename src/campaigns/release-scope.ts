/**
 * @file release-scope - What the public release shows as under construction
 * @description Version 2.0.0 is Campaigns 1, 2, 3 and 6. Campaigns 4 and 5, Range Watch and every sandbox come with
 * version 2.1.0. A production build lists them, so players can see that they were not deleted, but nobody can open them,
 * not even from a direct link. Development builds (the dev server, the browser tests, the trial copy) open everything.
 *
 * To release one: take it off this list.
 */
import type { CampaignData } from './campaign-types';

const LATER_CAMPAIGNS = new Set(['ccs', 'signal-hunter', 'range-watch']);

/** Sandboxes open in a production build */
const HAS_SANDBOXES = false;

/** The label of everything that is listed but cannot be opened */
export const UNDER_CONSTRUCTION = 'Under construction';

/** The line beside the button of a campaign that cannot be opened. Saved progress is kept, and players should know. */
const CAMPAIGN_TEXT = 'Under construction. It returns in a later version, and your saved progress is kept.';

/** True for the free `/sandbox` page and for a mission of the type Sandbox */
export function areSandboxesReleased(isDevBuild = __DEV_HOOKS__): boolean {
  return isDevBuild || HAS_SANDBOXES;
}

/** The campaign as this build may show it: what comes later is disabled */
export function withReleaseScope(campaign: CampaignData, isDevBuild = __DEV_HOOKS__): CampaignData {
  const isLater = !isDevBuild && LATER_CAMPAIGNS.has(campaign.id);
  const scenarios = campaign.scenarios.map((mission) =>
    isLater || (mission.missionType === 'Sandbox' && !areSandboxesReleased(isDevBuild)) ? { ...mission, isDisabled: true } : mission
  );
  return isLater ? { ...campaign, scenarios, isDisabled: true, disabledText: CAMPAIGN_TEXT } : { ...campaign, scenarios };
}
