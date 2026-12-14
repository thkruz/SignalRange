import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { benchPoint, centre, mouseDrag, receiverSnr, station } from '../utils/bench-build-helpers';

/**
 * Experiment HTQRV: parts that plug straight into each other mate by moving the part, and a drawn wire is always a
 * coax cable. Pull the dongle off the laptop and plug it back in, pull the adapter off and put it back, run a cable
 * from the antenna to the adapter, and a wire from the dongle's USB plug to the laptop makes nothing but a hint.
 */
test.use({ viewport: { width: 1366, height: 768 } });

const USB = 'sdr.usb~laptop.usb1';
const SMA = /sdr\.ant~sdr-adapter\.a|sdr-adapter\.a~sdr\.ant/u;

async function openBench(page: Page): Promise<void> {
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('htqrv ');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeVisible({ timeout: 60000 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ham-bench-dev-laptop')).toBeVisible();
}

/** The painted connector, not its group (the group also holds the hidden name tip) */
async function dot(page: Page, testId: string): Promise<{ x: number; y: number }> {
  const b = await page.getByTestId(testId).locator('.bench-port-dot').boundingBox();
  if (!b) throw new Error(`${testId} is not drawn`);

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Drag a part's body so that its connector `own` lands near the connector `host` */
async function bringTo(page: Page, part: string, own: string, host: string): Promise<void> {
  const body = await centre(page, `ham-bench-dev-${part}`);
  const o = await dot(page, own);
  const h = await dot(page, host);
  await mouseDrag(page, body, { x: body.x + (h.x - o.x) - 14, y: body.y + (h.y - o.y) + 12 }, async () => {
    await expect(page.locator('.bench-mate-glow')).toBeVisible();
  });
}

const live = (page: Page) => page.getByTestId('ham-bench-live');

test('the dongle unplugs from the laptop by dragging it away and plugs back in by dragging it back', async ({ page }) => {
  await openBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  const body = await centre(page, 'ham-bench-dev-sdr');
  await mouseDrag(page, body, { x: body.x - 120, y: body.y + 220 });
  await expect.poll(async () => (await station(page)).connections.includes(USB)).toBe(false);
  await expect(live(page)).toContainText('Unplugged the USB SDR receiver from the Laptop');
  await expect.poll(() => receiverSnr(page)).toBeNull();
  // No wire stands in for the USB link
  await expect(page.locator('[data-testid^="ham-bench-conn-"][data-testid*="usb"]')).toHaveCount(0);
  // The SDR program on the laptop finds no receiver
  await expect.poll(() => page.evaluate(() => (document.body.textContent ?? '').includes('No receiver found.'))).toBe(true);

  await bringTo(page, 'sdr', 'ham-port-sdr-usb', 'ham-port-laptop-usb1');
  await expect.poll(async () => (await station(page)).connections.includes(USB)).toBe(true);
  await expect(live(page)).toContainText('Plugged the USB SDR receiver into the Laptop');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});

test('the SMA adapter pulls off the dongle and goes back on', async ({ page }) => {
  await openBench(page);
  const body = await centre(page, 'ham-bench-dev-sdr-adapter');
  await mouseDrag(page, body, { x: body.x - 40, y: body.y + 200 });
  await expect.poll(async () => (await station(page)).connections.some((c) => SMA.test(c))).toBe(false);
  await expect.poll(() => receiverSnr(page)).toBeNull();

  await bringTo(page, 'sdr-adapter', 'ham-port-sdr-adapter-a', 'ham-port-sdr-ant');
  await expect.poll(async () => (await station(page)).connections.some((c) => SMA.test(c))).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});

test('dragging from the antenna to the adapter runs a real coax cable with a tag', async ({ page }) => {
  await openBench(page);
  // Free both connectors: pull the authored jumper's plugs out onto the bench
  await mouseDrag(page, await dot(page, 'ham-port-sdr-ant-in'), await benchPoint(page, 0.25, 0.7));
  await mouseDrag(page, await dot(page, 'ham-port-sdr-adapter-b'), await benchPoint(page, 0.35, 0.78));
  await expect.poll(async () => (await station(page)).connections.some((c) => c.includes('sdr-adapter.b'))).toBe(false);
  await expect.poll(async () => (await station(page)).connections.some((c) => c.includes('sdr-ant.in'))).toBe(false);

  await mouseDrag(page, await dot(page, 'ham-port-sdr-ant-in'), await dot(page, 'ham-port-sdr-adapter-b'));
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
  await expect(page.getByTestId(`ham-bench-tag-${id}`)).toContainText('RG-58, 3 m');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});

test('a wire from the dongle USB plug to the laptop makes nothing and says it plugs straight in', async ({ page }) => {
  await openBench(page);
  const body = await centre(page, 'ham-bench-dev-sdr');
  await mouseDrag(page, body, { x: body.x - 120, y: body.y + 220 });
  await expect.poll(async () => (await station(page)).connections.includes(USB)).toBe(false);
  const before = await station(page);

  await mouseDrag(page, await dot(page, 'ham-port-sdr-usb'), await dot(page, 'ham-port-laptop-usb1'));
  await expect(live(page)).toContainText('That plugs straight in. Drag the USB SDR receiver to the laptop.');
  await expect(page.locator('.bench-note')).toContainText('That plugs straight in');
  const after = await station(page);
  expect(after.connections).toEqual(before.connections);
  expect(after.devices.map((d) => d.id)).toEqual(before.devices.map((d) => d.id));
});
