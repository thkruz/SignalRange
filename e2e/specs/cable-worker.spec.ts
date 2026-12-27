import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { MissionControlPage } from '../pages/mission-control.page';
import { openStationTab, openTechScenario, reviewMissionBrief } from '../utils/ham-tech-helpers';

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

/** What the page says when it has to lay cables itself */
function complaints(page: Page): string[] {
  const said: string[] = [];
  page.on('console', (m) => {
    if (/cable worker|could not be laid/u.test(m.text())) said.push(m.text());
  });

  return said;
}

for (const { station, campaign, mission } of [
  { station: 'Vermont', campaign: 'nats', mission: 'nats-scenario1' },
  { station: 'Galway', campaign: 'nats-eu', mission: 'nats-eu-scenario1' },
]) {
  test(`the rooms of ${station} get cables that were laid beside the page`, async ({ page }) => {
    const said = complaints(page);
    await page.addInitScript(() => Object.assign(window, { AUTO_CLOSE_DIALOGS: true }));
    await new MissionControlPage(page).gotoScenario(campaign, mission);
    await expect(page.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true })).toBeVisible({ timeout: 60000 });
    const ms = await page.evaluate(() => performance.getEntriesByName('station-room:cables').map((m) => m.duration));
    console.log(`cables of ${station}: ${ms.map((n) => n.toFixed(0)).join(' ')} ms on the page`);
    expect(ms).toHaveLength(1);
    // Laid on the page they take well over a second
    expect(ms[0]).toBeLessThan(600);
    expect(said).toEqual([]);
  });
}

test('a cable on the bench has a simple form at once and then its full one', async ({ page, missionControlPage: mc }) => {
  const said = complaints(page);
  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  const still = () =>
    expect
      .poll(
        () =>
          page.evaluate(() => {
            const b = (window as unknown as { __bench3d?: { status(): string; walking(): boolean } }).__bench3d;

            return b?.status() === 'ready' && !b.walking();
          }),
        { timeout: 60000 }
      )
      .toBe(true);
  const bench = page.getByTestId('ham-bench-scene');
  const use = async (id: string) => {
    await still();
    await page.getByTestId(id).focus();
    await page.keyboard.press('Enter');
  };
  await use('ham-bench-conn-sdr-feed');
  await still();
  await page.locator('.pv-panel').getByRole('button', { name: 'Unplug' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(bench).toHaveAttribute('data-cables', 'full');

  await use('ham-port-sdr-coax-b');
  await bench.evaluate((el) => {
    const seen: string[] = [];
    Object.assign(window, { __cables: seen });
    new MutationObserver(() => seen.push(el.getAttribute('data-cables') ?? '')).observe(el, { attributes: true, attributeFilter: ['data-cables'] });
  });
  await use('ham-port-sdr-ant-in');
  const joint = page.getByTestId('ham-bench-conn-sdr-coax-b-sdr-ant-in');
  // The connection counts at once; nothing waits for the form of the cable
  await expect(joint).toHaveCount(1);
  await expect(bench).toHaveAttribute('data-cables', 'full');
  expect(await page.evaluate(() => (window as unknown as { __cables: string[] }).__cables)).toEqual(['quick', 'full']);

  // Its plug can be clicked where it is now
  await still();
  const spot = await joint.boundingBox();
  expect(spot?.width).toBeGreaterThan(0);
  await joint.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.pv-panel').getByRole('button', { name: 'Unplug' })).toBeVisible();
  expect(said).toEqual([]);
});
