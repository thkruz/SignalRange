/**
 * @file pilots-gate - Who may play the pilot missions
 * @description Developers, the local dev server, and the test run of the level editor, which only they can open. The
 * missions are in no list for anybody: see `registerDevCampaign`.
 */
import { CampaignManager } from '@app/campaigns/campaign-manager';
import { isLocalDevServer } from '@app/campaigns/frontline/frontline-gate';
import { DevMenuService } from '@app/dev-menu/dev-menu-service';
import { SCENARIOS } from '@app/scenario-manager';
import { testRun } from '@app/site3d/play/isolate';
import { natsPilotsData } from './wrong-port';

function registerIfAllowed(): boolean {
  if (!isLocalDevServer() && !testRun && !DevMenuService.getInstance().isDev()) return false;
  const campaigns = CampaignManager.getInstance();
  if (!campaigns.getCampaign(natsPilotsData.id)) campaigns.registerDevCampaign(natsPilotsData);
  for (const scenario of natsPilotsData.scenarios) if (!SCENARIOS.includes(scenario)) SCENARIOS.push(scenario);

  return true;
}

/** Who is signed in is known only after the first route has run, so `then` is called when that lets a developer in */
export function watchPilotsGate(then: () => void): void {
  if (registerIfAllowed()) return;
  let isIn = false;
  DevMenuService.getInstance().onChange(() => {
    if (isIn || !registerIfAllowed()) return;
    isIn = true;
    then();
  });
}
