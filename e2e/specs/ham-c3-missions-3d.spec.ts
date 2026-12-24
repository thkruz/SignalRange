import { expect, test } from '../fixtures/test-fixtures';
import { openStationTab, openTechScenario, reviewMissionBrief } from '../utils/ham-tech-helpers';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/** Each mission, a part with an instrument of its own, and what the close-up of it then shows */
const MISSIONS = [
  { n: 2, part: 'board', tool: 'tool:board' },
  { n: 3, part: 'ht', tool: 'tool:radio' },
  { n: 4, part: 'dmr-ht', tool: 'tool:radio' },
  { n: 5, part: 'analyzer', tool: 'tool:analyzer' },
] as const;

for (const { n, part, tool } of MISSIONS) {
  test(`mission ${n} opens on the 3D bench and its instrument opens from there`, async ({ page, missionControlPage: missionControl }, info) => {
    test.setTimeout(240_000);
    await openTechScenario(page, missionControl, `ham-tech-s0${n}`);
    await reviewMissionBrief(page, missionControl);
    await openStationTab(page, missionControl);
    const bench = page.getByTestId('ham-bench-scene');
    await expect(bench).toHaveAttribute('data-bench', '3d', { timeout: 60_000 });
    const still = () =>
      expect.poll(() => page.evaluate(() => (window as unknown as { __bench3d?: { status(): string; walking(): boolean } }).__bench3d?.walking()), { timeout: 30_000 }).toBe(false);
    await still();
    await page.screenshot({ path: info.outputPath(`s0${n}-bench.png`) });
    const thing = page.getByTestId(`ham-bench-dev-${part}`);
    await thing.focus();
    await page.keyboard.press('Enter');
    await still();
    await page.locator(`[data-do="${tool}"]`).click();
    await expect(page.getByTestId('ham-station-side')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`s0${n}-tool.png`) });
  });
}
