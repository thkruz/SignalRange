import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';

/**
 * The bench is a fixed canvas (experiment HTQRV, a guided ready bench): clicking, inspecting, connecting and
 * disconnecting never move, resize or reflow any part, and a part dragged by its body stays where it was dropped.
 */
test.use({ viewport: { width: 1366, height: 768 } });

async function openBench(page: Page): Promise<void> {
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('htqrv ');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeVisible({ timeout: 60000 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ham-bench-dev-laptop')).toBeVisible();
}

/**
 * Every drawn part's on-screen box, rounded to whole pixels. A coax jumper is a wire between its plugs, not a part
 * box: its loose end hangs free when unplugged, so its extent is not a layout measure.
 */
const boxes = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const e of document.querySelectorAll<SVGGraphicsElement>('[data-testid^="ham-bench-dev-"]:not(.bench-wire-dev)')) {
      const b = e.getBoundingClientRect();
      out[e.dataset.testid ?? ''] = [b.x, b.y, b.width, b.height].map((v) => Math.round(v)).join(',');
    }

    return out;
  });

async function centre(page: Page, testId: string): Promise<{ x: number; y: number }> {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId} is not drawn`);

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test('clicking, inspecting, connecting and disconnecting never move a bench part', async ({ page }) => {
  await openBench(page);
  const start = await boxes(page);
  expect(Object.keys(start).length).toBeGreaterThanOrEqual(4);

  // Click selects (an outline) and nothing else
  const sdr = await centre(page, 'ham-bench-dev-sdr');
  await page.mouse.click(sdr.x, sdr.y);
  await expect(page.getByTestId('ham-bench-dev-sdr')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ham-station-side')).toBeHidden();
  expect(await boxes(page)).toEqual(start);

  // Double-click inspects: the close-up lies over the bench
  await page.mouse.dblclick(sdr.x, sdr.y);
  await expect(page.getByTestId('ham-station-side')).toBeVisible();
  expect(await boxes(page)).toEqual(start);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ham-station-side')).toBeHidden();

  // Disconnect through the close-up
  await page.getByTestId('ham-bench-conn-sdr-feed').dispatchEvent('dblclick');
  await page.getByTestId('ham-conn-sdr-feed-disconnect').click();
  await page.keyboard.press('Escape');
  expect(await boxes(page)).toEqual(start);

  // Connect by click-click
  await page.getByTestId('ham-port-sdr-coax-b').click();
  await page.getByTestId('ham-port-sdr-ant-in').click();
  await expect(page.getByTestId('ham-port-sdr-ant-in')).toHaveClass(/is-used/u);
  expect(await boxes(page)).toEqual(start);
});

test('a part dragged by its body stays where it was dropped', async ({ page }) => {
  await openBench(page);
  const ant = page.getByTestId('ham-bench-dev-sdr-ant');
  const before = await ant.boundingBox();
  if (!before) throw new Error('antenna not drawn');
  const grab = { x: before.x + before.width / 2, y: before.y + 25 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 20, grab.y + 10, { steps: 3 });
  await page.mouse.move(grab.x + 120, grab.y + 80, { steps: 8 });
  await page.mouse.up();
  const dropped = await boxes(page);
  const after = dropped['ham-bench-dev-sdr-ant'].split(',').map(Number);
  expect(Math.abs(after[0] - before.x - 120)).toBeLessThanOrEqual(2);
  expect(Math.abs(after[1] - before.y - 80)).toBeLessThanOrEqual(2);
  await expect(page.getByTestId('ham-station-side')).toBeHidden();

  // Later actions leave it there
  const laptop = await centre(page, 'ham-bench-dev-laptop');
  await page.mouse.click(laptop.x, laptop.y);
  await page.getByTestId('ham-bench-conn-sdr-adp-coax').dispatchEvent('dblclick');
  await page.getByTestId('ham-conn-sdr-adp-coax-disconnect').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('ham-port-sdr-adapter-b').click();
  await page.getByTestId('ham-port-sdr-coax-a').click();
  expect(await boxes(page)).toEqual(dropped);
});
