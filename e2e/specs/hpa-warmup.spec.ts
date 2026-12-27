import { expect, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { startAtCheckpoint } from '../utils/checkpoints';
import { waitUntilHpaReady } from '../utils/hpa-warmup';
import { pressControl, readUnit, sitDown, standUp } from '../utils/room-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';
import { simAdvance } from '../utils/test-clock';

/** The restoration mission with the amplifier enabled early and the handover tried too soon */

const setSwitch = async (page: Page, id: string, isOn: boolean): Promise<void> => {
  await page.locator(`#${id}`).setChecked(isOn, { force: true });
};

test('an early enable is remembered, and a handover before the amplifier is ready is refused', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  const missionControl = new MissionControlPage(page);
  const shoot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  // The game saved as the amplifier step opens: before it, the mission does not let the player touch the amplifier control
  await startAtCheckpoint(page, 'nats-scenario12@power-up-hpa');
  await dismissDialogIfPresent(page);

  await missionControl.selectGroundStation('VT-01');
  await missionControl.selectTab('tx-chain');
  await expect(page.locator('#hpa-state')).toHaveText('Off');
  await expect(page.locator('#hpa-warmup')).toBeHidden();
  await page.locator('#hpa-state').scrollIntoViewIfNeeded();
  await shoot('1-off');

  // The amplifier was left in Local
  await standUp(page);
  await readUnit(page, 'Redundancy controller');
  await pressControl(page, 'Remote');
  await sitDown(page);

  await setSwitch(page, 'buc-power', true);
  await simAdvance(page, 500);
  await setSwitch(page, 'hpa-power', true);
  await expect(page.locator('#hpa-warmup-text')).toHaveText(/^Warm-up: (5:00|4:\d\d) left$/u);
  await shoot('2-warming');

  await setSwitch(page, 'hpa-enable', true);
  await expect(page.locator('#hpa-warmup-text')).toContainText('Enable is remembered');
  await expect(page.locator('#hpa-enable')).toBeChecked();
  await simAdvance(page, 500);
  await shoot('3-enable-remembered');
  // The converter is muted: taken back, or the amplifier would come up on noise
  await setSwitch(page, 'hpa-enable', false);
  await expect(page.locator('#hpa-warmup-text')).not.toContainText('Enable is remembered');

  await page.locator('[data-asset-id="sat-61525"]').first().click();
  await page.locator('#sat-handover-target').selectOption({ value: 'VT-01' });
  await simAdvance(page, 300);
  await expect(page.locator('#sat-handover-reason')).toContainText('HPA is warming up');
  await expect(page.locator('#sat-handover-reason')).toContainText('TX modem is not transmitting');
  await expect(page.locator('#sat-execute-handover')).toBeDisabled();
  await page.locator('#sat-handover-reason').scrollIntoViewIfNeeded();
  await shoot('4-handover-refused');

  await missionControl.selectGroundStation('VT-01');
  await missionControl.selectTab('tx-chain');
  await page.locator('#hpa-warmup-wait').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#time-skip-overlay-cancel')).toBeFocused();
  await page.waitForTimeout(1200);
  await shoot('5-waiting');
  await page.keyboard.press('Escape');
  await expect(page.locator('#time-skip-overlay')).toHaveCount(0);
  await expect(page.locator('#hpa-state')).toHaveText('Warming up');
  await expect(page.locator('#hpa-warmup-wait')).toBeFocused();

  await waitUntilHpaReady(page, 'Standby, ready');
  await expect(page.locator('#hpa-warmup')).toBeHidden();
  await shoot('6-standby');

  await missionControl.selectGroundStation('ME-02');
  await missionControl.selectTab('tx-chain');
  await expect(page.locator('#hpa-state')).toHaveText('Transmit');
  await page.locator('#hpa-state').scrollIntoViewIfNeeded();
  await shoot('7-transmit');
});
