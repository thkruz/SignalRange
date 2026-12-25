import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { receiverSnr, station } from '../utils/bench-build-helpers';
import { benchReady, drag, partAction, pointOn, press, still } from '../utils/bench3d-helpers';

/**
 * Experiment HTQRV on the 3D bench: parts that plug straight into each other are unplugged from their panel and mate
 * again (the dongle by dragging it back onto the laptop, the adapter by its connectors), and joining the antenna to the
 * adapter lays a real coax cable.
 */
test.use({ viewport: { width: 1366, height: 768 } });
test.describe.configure({ timeout: 240000 });

const USB = 'sdr.usb~laptop.usb1';
const SMA = /sdr\.ant~sdr-adapter\.a|sdr-adapter\.a~sdr\.ant/u;

async function openBench(page: Page): Promise<void> {
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('htqrv ');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeVisible({ timeout: 60000 });
  await page.keyboard.press('Escape');
  await benchReady(page);
}

const centre = async (page: Page, testId: string): Promise<{ x: number; y: number }> => {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId} is not in the picture`);

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test('the dongle unplugs from the laptop and plugs back in by dragging it onto the port', async ({ page }) => {
  await openBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  await partAction(page, 'ham-bench-dev-sdr', 'Unplug');
  await expect.poll(async () => (await station(page)).connections.includes(USB)).toBe(false);
  await expect(page.getByTestId('ham-bench-live')).toContainText(/Unplugged the .*SDR receiver from the Laptop/iu);
  await expect.poll(() => receiverSnr(page)).toBeNull();
  await expect(page.locator('[data-testid^="ham-bench-conn-"][data-testid*="usb"]')).toHaveCount(0);

  await still(page);
  const from = await pointOn(page, 'ham-bench-dev-sdr');
  const own = await centre(page, 'ham-port-sdr-usb');
  const host = await centre(page, 'ham-port-laptop-usb1');
  await drag(page, from, { x: from.x + host.x - own.x, y: from.y + host.y - own.y });
  await expect.poll(async () => (await station(page)).connections.includes(USB)).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});

test('the SMA adapter pulls off the dongle and goes back on', async ({ page }) => {
  await openBench(page);
  await partAction(page, 'ham-bench-dev-sdr-adapter', 'Unplug');
  await expect.poll(async () => (await station(page)).connections.some((c) => SMA.test(c))).toBe(false);
  await expect.poll(() => receiverSnr(page)).toBeNull();

  await press(page, 'ham-port-sdr-adapter-a');
  await press(page, 'ham-port-sdr-ant');
  await expect.poll(async () => (await station(page)).connections.some((c) => SMA.test(c))).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});

test('joining the antenna to the adapter runs a real coax cable', async ({ page }) => {
  await openBench(page);
  // Free both connectors: unplug the authored jumper at both ends
  await partAction(page, 'ham-bench-conn-sdr-feed', 'Unplug');
  await partAction(page, 'ham-bench-conn-sdr-adp-coax', 'Unplug');
  await expect.poll(async () => (await station(page)).connections.some((c) => c.includes('sdr-adapter.b') || c.includes('sdr-ant.in'))).toBe(false);

  await press(page, 'ham-port-sdr-ant-in');
  await press(page, 'ham-port-sdr-adapter-b');
  let id = '';
  await expect
    .poll(async () => {
      id = (await station(page)).devices.find((d) => d.kind === 'coax' && d.id !== 'sdr-coax')?.id ?? '';

      return id;
    })
    .not.toBe('');
  const cable = (await station(page)).devices.find((d) => d.id === id);
  expect(cable?.coax?.type).toBe('rg58');
  expect(cable?.coax?.lengthM).toBe(3);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});
