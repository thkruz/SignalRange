import { test as base } from '@playwright/test';
import { CampaignSelectionPage } from '../pages/campaign-selection.page';
import { MissionControlPage } from '../pages/mission-control.page';
import { ScenarioSelectionPage } from '../pages/scenario-selection.page';
import { installCampaignClock } from '../utils/test-clock';

/**
 * Custom fixtures for SignalRange e2e tests.
 * Provides page objects as test fixtures.
 */
type SignalRangeFixtures = {
  /** Opt into explicit simulation steps before the first navigation. */
  testClock: boolean;
  campaignSelectionPage: CampaignSelectionPage;
  scenarioSelectionPage: ScenarioSelectionPage;
  missionControlPage: MissionControlPage;
};

/**
 * Extended test function with SignalRange fixtures.
 */
export const test = base.extend<SignalRangeFixtures>({
  testClock: [false, { option: true }],

  // Clear storage and set test mode flags before each test
  page: async ({ page, testClock }, use) => {
    if (testClock) await installCampaignClock(page);
    // Set up test mode: auto-close dialogs and clear storage
    await page.addInitScript(() => {
      (window as any).AUTO_CLOSE_DIALOGS = true;
      (window as any).SR_E2E_FAST_UI = true;
      // Clear storage
      localStorage.clear();
      sessionStorage.clear();
    });
    await use(page);
  },

  campaignSelectionPage: async ({ page }, use) => {
    await use(new CampaignSelectionPage(page));
  },

  scenarioSelectionPage: async ({ page }, use) => {
    await use(new ScenarioSelectionPage(page));
  },

  missionControlPage: async ({ page }, use) => {
    await use(new MissionControlPage(page));
  },
});

export { expect } from '@playwright/test';
