/**
 * @file river-watch-gate - Who may see The River Watch
 * @description Developers only while the campaign is being built. Same rules as
 * frontline-gate.ts; set RIVER_WATCH_PUBLIC to open it to every player.
 */

import { CampaignManager } from '@app/campaigns/campaign-manager';
import { isLocalDevServer } from '@app/campaigns/frontline/frontline-gate';
import { DevMenuService } from '@app/dev-menu/dev-menu-service';
import { SCENARIOS } from '@app/scenario-manager';
import { riverWatchCampaignData } from './campaign-data';

export const RIVER_WATCH_PUBLIC = false;

export function registerRiverWatchIfAllowed(): boolean {
  if (!(RIVER_WATCH_PUBLIC || isLocalDevServer() || window.DEVELOPER_MODE === true || DevMenuService.getInstance().isDev())) {
    return false;
  }
  const campaigns = CampaignManager.getInstance();
  if (!campaigns.getCampaign(riverWatchCampaignData.id)) {
    campaigns.registerCampaign(riverWatchCampaignData);
  }
  for (const scenario of riverWatchCampaignData.scenarios) {
    if (!SCENARIOS.some((s) => s.id === scenario.id)) {
      SCENARIOS.push(scenario);
    }
  }
  return true;
}

/** Registers now, and again if the developer flag turns on after sign-in. */
export function watchRiverWatchGate(onRegistered: () => void): void {
  registerRiverWatchIfAllowed();
  DevMenuService.getInstance().onChange((isDev) => {
    if (isDev && registerRiverWatchIfAllowed()) {
      onRegistered();
    }
  });
}
