import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { openProgram } from '../utils/bench3d-helpers';
import { connectPorts, openStationTab, openTechScenario, reviewMissionBrief, setVolume } from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';

/** The game is a full simulation: with WebUSB present it still shows and builds no real-radio control, and asks for no device. */
const REAL_CONTROLS = ['ham-real-radio', 'ham-real-connect', 'ham-engine-start'];

async function fakeWebUsb(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as { SR_TEST_USB_CALLS?: string[] };
    w.SR_TEST_USB_CALLS = [];
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: {
        getDevices: async () => {
          w.SR_TEST_USB_CALLS?.push('getDevices');

          return [];
        },
        requestDevice: async () => {
          w.SR_TEST_USB_CALLS?.push('requestDevice');
          throw new DOMException('none', 'NotFoundError');
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
  });
}

async function expectSimulatedOnly(page: Page): Promise<void> {
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await expect(page.getByTestId('ham-engine-status')).toContainText('Simulated USB SDR');
  for (const id of REAL_CONTROLS) await expect(page.getByTestId(id)).toHaveCount(0);
  expect(await page.evaluate(() => (window as { SR_TEST_USB_CALLS?: string[] }).SR_TEST_USB_CALLS)).toEqual([]);
}

test('a mission offers no real radio, with WebUSB present', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(120000);
  await fakeWebUsb(page);
  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  await connectPorts(page, { device: 'sdr', port: 'usb' }, { device: 'laptop', port: 'usb1' });
  // On the 3D bench the laptop itself starts SignalBench
  await page.getByTestId('ham-bench-dev-laptop').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ham-sdr-console')).toBeVisible();
  await page.getByTestId('ham-usb-warning').click();
  await page.getByTestId('ham-install-driver').click();
  await expect(page.getByText('USB SDR receiver connected')).toBeVisible();
  await page.getByTestId('ham-console-bench').click();
  await page.getByTestId('ham-bench-dev-laptop').focus();
  await page.keyboard.press('Enter');
  await setVolume(page, 'sdr', 5);
  await expectSimulatedOnly(page);
  // The mission's receiver is not a playground: no test signal, no extra stations
  await expect(page.getByTestId('ham-engine-test')).toBeHidden();
});

test('the sandbox offers no real radio, with WebUSB present', async ({ page }) => {
  test.setTimeout(120000);
  await fakeWebUsb(page);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);
  await openProgram(page);
  await expectSimulatedOnly(page);
});
