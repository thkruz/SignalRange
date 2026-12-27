/**
 * @file pilots-gate - Who may play the pilot missions
 * @description Developers, the local dev server, and the test run of the level editor, which only they can open. The
 * missions are in no list for anybody: see `registerDevCampaign`.
 */
import { registerCampaignCard } from '@app/campaigns/campaign-loader';
import { isLocalDevServer } from '@app/campaigns/frontline/frontline-gate';
import { DevMenuService } from '@app/dev-menu/dev-menu-service';
import { testRun } from '@app/site3d/play/isolate';

export const PILOTS_ID = 'nats-pilots';

function registerIfAllowed(): boolean {
  if (!isLocalDevServer() && !testRun && !DevMenuService.getInstance().isDev()) return false;
  registerCampaignCard(PILOTS_ID, true);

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
