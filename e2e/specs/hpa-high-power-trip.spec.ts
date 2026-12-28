import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, dismissDialogIfPresent, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';

/**
 * Station limit and high power trip at ME-02, which S20 starts at 1 dB back-off (59 dBm): asking for more is held at the
 * limit, level control off trips the amplifier, and the reset under its cover leaves the output off.
 */
test('HPA limiting, high power trip and guarded reset', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });

  const missionControl = new MissionControlPage(page);
  await missionControl.gotoScenario('nats', 'nats-scenario20');
  await waitForSimulationReady(page);
  await missionControl.dismissDialogIfPresent();
  await missionControl.openMissionBrief();
  await missionControl.closeMissionBrief();
  await waitForQuizToAppear(page);
  await answerQuizByText(page, 'Read both fault summaries in the brief before fixing either, because the order depends on the whole picture');
  await dismissDialogIfPresent(page);

  await missionControl.selectGroundStation('ME-02');
  await missionControl.selectTab('tx-chain');

  const limit = page.locator('#hpa-limit-status');
  const trip = page.locator('#hpa-trip-status');
  const cover = page.locator('#hpa-trip-cover');
  const reset = page.locator('#hpa-trip-reset');
  const shot = async (name: string) => {
    await page.locator('#hpa-protection').scrollIntoViewIfNeeded();
    // Badge colors fade over 0.2 to 0.3 s
    await page.waitForTimeout(500);
    await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  };

  // 1 dB back-off is the limit itself: nothing acts
  await expect(limit).toHaveText('Normal');
  await expect(trip).toHaveText('Ready');
  await expect(cover).toBeDisabled();
  await shot('1-normal');

  await page.locator('#hpa-backoff').fill('0');
  await page.locator('#hpa-backoff').press('Tab');
  await page.locator('#hpa-apply-btn').click();
  await expect(limit).toHaveText('LIMITING');
  await expect(trip).toHaveText('Ready');
  await shot('2-limiting');

  await page.locator('#hpa-alc').click();
  await expect(trip).toHaveText('TRIPPED');
  await expect(page.locator('#hpa-trip-note')).toContainText('Cause: level control off');
  await expect(page.locator('#hpa-enable')).not.toBeChecked();
  await expect(reset).toBeDisabled();
  await shot('3-tripped');

  // Latched: the output switch and level control do not clear it
  await page.locator('#hpa-enable').click();
  await page.locator('#hpa-alc').click();
  await page.waitForTimeout(1500);
  await expect(trip).toHaveText('TRIPPED');
  await expect(page.locator('#hpa-enable')).not.toBeChecked();

  // The reset by keyboard
  await cover.focus();
  await page.keyboard.press('Enter');
  await expect(reset).toBeFocused();
  await shot('4-cover-lifted');
  await page.keyboard.press('Enter');
  await expect(trip).toHaveText('Ready');
  await expect(page.locator('#hpa-enable-status')).toBeHidden();
  await expect(page.locator('#hpa-enable')).not.toBeChecked();
  await shot('5-reset');

  await page.locator('#hpa-enable').click();
  await expect(limit).toHaveText('LIMITING');
  await page.waitForTimeout(1500);
  await expect(trip).toHaveText('Ready');

  await page.getByText('Ops Log', { exact: true }).first().click();
  for (const line of [
    'HPA output limiting at the station limit (59.0 dBm, 794 W)',
    'HPA high power trip at 63.2 dBm',
    'HPA high power trip reset. Output stays off until enabled',
  ]) {
    await expect(page.getByText(line).first()).toBeVisible();
  }
  await page.screenshot({ path: test.info().outputPath('6-ops-log.png') });
});
