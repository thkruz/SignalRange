import { expect, type Page } from '@playwright/test';

/** Player's way through an amplifier warm-up: the Wait Until Ready button on the TX Chain tab */
export async function waitUntilHpaReady(page: Page, expectedState: string): Promise<void> {
  await expect(page.locator('#hpa-state')).toHaveText('Warming up', { timeout: 5000 });
  const startedAt = Date.now();
  await page.locator('#hpa-warmup-wait').click();
  await expect(page.locator('#time-skip-overlay-cancel')).toBeVisible();
  await expect(page.locator('#hpa-state')).toHaveText(expectedState, { timeout: 30000 });
  await expect(page.locator('#time-skip-overlay')).toHaveCount(0);
  expect(Date.now() - startedAt).toBeLessThan(30000);
}
