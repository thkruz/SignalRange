import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { openOpenBench, station } from '../utils/bench-build-helpers';
import { benchReady, drag, partAction, pointOn, press, reach, still, takeOut } from '../utils/bench3d-helpers';
import { openStationTab, openTechScenario, reviewMissionBrief } from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';

/**
 * Campaign 3 wiring on the 3D bench: a plug is picked up and plugged in by click or Enter, Escape puts it down with the
 * docked checklist still open, dragging the SDR onto the laptop jack plugs it in, and a dragged part stays where it was
 * left. ham-tech-s01 starts with the SDR's USB lead unplugged. On the open bench a cable is laid by a drag from one free
 * connector to another; BENCH_SHOTS=<dir> saves pictures of that drag.
 */
test.use({ viewport: { width: 1366, height: 768 } });
test.describe.configure({ timeout: 240000 });

const CONN = 'ham-bench-conn-sdr-usb-laptop-usb1';

async function open(page: Page, mc: Parameters<typeof openStationTab>[1]): Promise<void> {
  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  await benchReady(page);
}

const centre = async (page: Page, testId: string): Promise<{ x: number; y: number }> => {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId} is not in the picture`);

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Where to move the pointer from a point on the SDR so that its USB plug lands on the laptop's port */
async function sdrToLaptop(page: Page): Promise<{ from: { x: number; y: number }; to: { x: number; y: number } }> {
  const from = await pointOn(page, 'ham-bench-dev-sdr');
  const own = await centre(page, 'ham-port-sdr-usb');
  const host = await centre(page, 'ham-port-laptop-usb1');

  return { from, to: { x: from.x + host.x - own.x, y: from.y + host.y - own.y } };
}

test('a held plug goes down on Escape and the docked checklist stays; click then click plugs it in', async ({ page, missionControlPage: mc }) => {
  await open(page, mc);
  const docked = await page.locator('.is-docked-left').count();
  expect(docked).toBeGreaterThan(0);
  const port = page.getByTestId('ham-port-sdr-usb');

  await press(page, 'ham-port-sdr-usb');
  await expect(port).toHaveAttribute('data-held', '');
  await expect(page.locator('.is-docked-left')).toHaveCount(docked);
  await page.keyboard.press('Escape');
  await expect(port).not.toHaveAttribute('data-held', '');
  await expect(page.getByTestId(CONN)).toHaveCount(0);
  await expect(page.locator('.is-docked-left')).toHaveCount(docked);
  await expect(page.locator('dialog#game-menu[open]')).toHaveCount(0);

  await press(page, 'ham-port-sdr-usb');
  await press(page, 'ham-port-laptop-usb1');
  await expect(page.getByTestId(CONN)).toHaveCount(1);
});

test('dragging the SDR onto the laptop jack plugs it in', async ({ page, missionControlPage: mc }) => {
  await open(page, mc);
  const { from, to } = await sdrToLaptop(page);
  await drag(page, from, to);
  await expect(page.getByTestId(CONN)).toHaveCount(1);
});

test('a part dragged by its body stays where it was left', async ({ page, missionControlPage: mc }) => {
  await open(page, mc);
  const part = page.getByTestId('ham-bench-dev-sdr');
  const before = await part.boundingBox();
  const from = await pointOn(page, 'ham-bench-dev-sdr');
  await drag(page, from, { x: from.x - 90, y: from.y - 30 });
  await still(page);
  const dropped = await part.boundingBox();
  expect(Math.abs((dropped?.x ?? 0) - (before?.x ?? 0))).toBeGreaterThan(30);
  // Something else is used and put down again: the part is still there
  await press(page, 'ham-bench-dev-laptop');
  await page.keyboard.press('Escape');
  await still(page);
  await dismissDialogIfPresent(page);
  await expect.poll(async () => Math.abs(((await part.boundingBox())?.x ?? 0) - (dropped?.x ?? 0))).toBeLessThan(4);
});

test('something opening over the bench between the press and the drag does not lose the drag', async ({ page, missionControlPage: mc }) => {
  await open(page, mc);
  const cover = (on: boolean) =>
    page.evaluate((show) => {
      document.getElementById('e2e-cover')?.remove();
      if (!show) return;
      const d = document.createElement('div');
      d.id = 'e2e-cover';
      d.style.cssText = 'position:fixed;inset:0;z-index:99999';
      document.body.append(d);
    }, on);
  const scene = page.getByTestId('ham-bench-scene');

  // Released on the cover without moving: the press is over, so a later move with no button drags nothing
  let body = await pointOn(page, 'ham-bench-dev-sdr');
  await page.mouse.move(body.x, body.y);
  await page.mouse.down();
  await cover(true);
  await page.mouse.up();
  await cover(false);
  await page.mouse.move(body.x + 60, body.y - 90, { steps: 6 });
  await expect(scene).not.toHaveClass(/is-moving-part/u);

  // Moved under the cover: the part follows the pointer and the release puts it down
  await page.keyboard.press('Escape');
  await still(page);
  body = await pointOn(page, 'ham-bench-dev-sdr');
  await page.mouse.move(body.x, body.y);
  await page.mouse.down();
  await cover(true);
  await page.mouse.move(body.x + 10, body.y - 120, { steps: 6 });
  await expect(scene).toHaveClass(/is-moving-part/u);
  await page.mouse.up();
  await expect(scene).not.toHaveClass(/is-moving-part/u);
  await cover(false);
});

test('a drag from one free connector to another lays a cable, and one that ends in the air leaves nothing', async ({ page }) => {
  await openOpenBench(page);
  const shots = process.env.BENCH_SHOTS;
  const shot = async (name: string): Promise<void> => {
    if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
  };
  const ant = await takeOut(page, 'vertical');
  await page.getByTestId('ham-build').locator('summary').click();
  const jumper = await page.evaluate(
    () =>
      (globalThis as unknown as { __srExperimentProbe: { manager: () => { connectionAt: (d: string, p: string) => { id: string } } } }).__srExperimentProbe
        .manager()
        .connectionAt('sdr-adapter', 'b').id
  );
  await partAction(page, (await page.locator(`[data-conn="${jumper}"]`).getAttribute('data-testid')) ?? '', 'Unplug');
  await reach(page, `ham-port-${ant}-in`);
  await still(page);
  const to = await pointOn(page, `ham-port-${ant}-in`);
  const wrong = await pointOn(page, 'ham-port-laptop-usb2');
  const from = await pointOn(page, 'ham-port-sdr-adapter-b');
  const target = page.getByTestId(`ham-port-${ant}-in`);
  const scene = page.getByTestId('ham-bench-scene');
  expect(await target.boundingBox(), 'both connectors are in one picture').not.toBeNull();
  const before = await station(page);
  const places = await page.getByTestId('ham-bench-dev-laptop').boundingBox();

  // Let go in the air: nothing is laid
  const air = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 40 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(air.x, air.y, { steps: 10 });
  await expect(scene).toHaveClass(/is-pulling/u);
  await expect(page.locator('.pp-menu-hint')).toBeHidden();
  await page.waitForTimeout(300);
  await shot('1-preview');
  await page.mouse.up();
  await still(page);
  expect(await station(page)).toEqual(before);

  // The wrong connector says so, the right one takes the plug
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(wrong.x, wrong.y, { steps: 10 });
  await expect(page.getByTestId('ham-bench-aim')).toContainText('does not fit');
  await page.waitForTimeout(300);
  await shot('2-does-not-fit');
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(target).toHaveAttribute('data-aim', 'yes');
  await page.waitForTimeout(300);
  await shot('3-snap');
  await page.mouse.up();
  await expect(page.getByTestId('ham-bench-live')).toContainText('Cable laid');
  await expect.poll(async () => (await station(page)).connections.filter((c) => c.includes(`${ant}.in`) || c.includes('sdr-adapter.b')).length).toBe(2);
  await still(page);
  await page.waitForTimeout(2500);
  await shot('4-laid');
  const after = await page.getByTestId('ham-bench-dev-laptop').boundingBox();
  expect(Math.abs((after?.x ?? 0) - (places?.x ?? 0))).toBeLessThan(4);
});
