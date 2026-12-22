import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { centre as centreOf, mouseDrag } from '../utils/bench-build-helpers';
import { openStationTab, openTechScenario, pressablePortCentre, reviewMissionBrief, settleBench, tid } from '../utils/ham-tech-helpers';

/**
 * Campaign 3 bench wiring by mouse: pressing a connector pulls a live wire, Escape and a drop on empty space put it down
 * (a docked window stays open), a wire from the dongle's USB plug to the laptop makes nothing but a hint (the part plugs
 * straight in), dragging the part itself onto the laptop jack plugs it in, and selecting equipment never moves the other
 * items. ham-tech-s01 starts with the SDR's USB lead unplugged.
 */
const portDot = (page: Page, dev: string, port: string): Locator => page.getByTestId(tid('ham-port', dev, port)).locator('.bench-port-dot');
const centre = async (loc: Locator): Promise<{ x: number; y: number }> => {
  const b = await loc.boundingBox();
  if (!b) throw new Error('port not drawn');

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** Device boxes; `scene` maps them into the drawing's own units (the viewBox), so a held bench that is scaled as a whole still compares equal */
const deviceRects = (page: Page, scene = false): Promise<Record<string, string>> =>
  page.locator('[data-testid^="ham-bench-dev-"]').evaluateAll((els, rel) => {
    const out: Record<string, string> = {};
    const svg = document.querySelector('.ham-bench-svg') as SVGSVGElement | null;
    const inv = svg?.getScreenCTM()?.inverse();
    for (const e of els) {
      const b = (e.querySelector('.bench-hit') ?? e).getBoundingClientRect();
      let v = [b.x, b.y, b.width, b.height];
      if (rel && inv) {
        const p0 = new DOMPoint(b.x, b.y).matrixTransform(inv);
        const p1 = new DOMPoint(b.x + b.width, b.y + b.height).matrixTransform(inv);
        v = [p0.x, p0.y, p1.x - p0.x, p1.y - p0.y];
      }
      out[e.getAttribute('data-dev') ?? ''] = v.map((n) => n.toFixed(rel ? 0 : 1)).join(',');
    }
    out.viewBox = svg?.getAttribute('viewBox') ?? '';

    return out;
  }, scene);

/** Press the SDR's body and keep the button down. Riley can speak at that moment and take the press: put the line down and press again */
async function holdSdr(page: Page): Promise<{ x: number; y: number }> {
  let body = { x: 0, y: 0 };
  await expect(async () => {
    await pressablePortCentre(page, { device: 'sdr', port: 'usb' });
    body = await centreOf(page, tid('ham-bench-dev', 'sdr'));
    await page.mouse.move(body.x, body.y);
    await page.mouse.down();
    if ((await page.locator('.dialog-overlay').count()) > 0) {
      await page.mouse.up();
      throw new Error('a dialog was open over the press');
    }
  }).toPass({ timeout: 20000 });

  return body;
}

/** Pull the SDR by its body so that its USB connector lands near the laptop's USB port 1 and let go over the glow */
async function plugSdrByBody(page: Page): Promise<void> {
  const body = await holdSdr(page);
  const own = await centre(portDot(page, 'sdr', 'usb'));
  const host = await centre(portDot(page, 'laptop', 'usb1'));
  const to = { x: body.x + (host.x - own.x) - 14, y: body.y + (host.y - own.y) + 12 };
  await page.mouse.move(body.x + 8, body.y + 6, { steps: 2 });
  await page.mouse.move((body.x + to.x) / 2, (body.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await expect(page.locator('.bench-mate-glow')).toBeVisible();
  await page.mouse.up();
}

for (const vp of [
  { width: 1280, height: 720 },
  { width: 1600, height: 1000 },
]) {
  test(`ham bench: drag wiring and stable layout at ${vp.width}x${vp.height}`, async ({ page, missionControlPage: mc }) => {
    test.setTimeout(120000);
    await page.setViewportSize(vp);
    await openTechScenario(page, mc, 'ham-tech-s01');
    await reviewMissionBrief(page, mc);
    await openStationTab(page, mc);
    const conn = page.getByTestId('ham-bench-conn-sdr-usb-laptop-usb1');
    await expect(page.getByTestId(tid('ham-port', 'sdr', 'usb'))).toBeVisible();
    const size = `${vp.width}x${vp.height}`;
    const wire = page.locator('.bench-drag-wire');

    // Escape puts a dragged plug down, and the docked checklist stays open while it is held
    let from = await pressablePortCentre(page, { device: 'sdr', port: 'usb' });
    const docked = await page.locator('.is-docked-left').count();
    expect(docked).toBeGreaterThan(0);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 30, from.y - 150, { steps: 6 });
    await expect(wire).toBeVisible();
    await expect(page.locator('.is-docked-left')).toHaveCount(docked);
    await page.keyboard.press('Escape');
    await expect(wire).toHaveCount(0);
    await page.mouse.up();
    await expect(conn).toHaveCount(0);
    await expect(page.locator('.is-docked-left')).toHaveCount(docked);

    // A drop on empty space puts it down too (the press is measured again: a dialog may have opened over the bench)
    from = await pressablePortCentre(page, { device: 'sdr', port: 'usb' });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 10, from.y - 200, { steps: 8 });
    await expect(wire).toBeVisible();
    await expect(page.locator('.bench-drag-plug.is-snapped')).toHaveCount(0);
    await page.screenshot({ path: `shots/bench-drag-wire-${size}.png` });
    await page.mouse.up();
    await expect(wire).toHaveCount(0);
    await expect(conn).toHaveCount(0);

    // A wire onto the laptop jack makes nothing: the dongle plugs straight in, and the bench says so
    from = await pressablePortCentre(page, { device: 'sdr', port: 'usb' });
    const to = await pressablePortCentre(page, { device: 'laptop', port: 'usb1' });
    await page.mouse.move(from.x, from.y);
    await mouseDrag(page, from, to);
    await expect(page.locator('.bench-note')).toContainText('plugs straight in');
    await expect(conn).toHaveCount(0);

    // Dragging the part itself onto the jack plugs it in
    await plugSdrByBody(page);
    await expect(conn).toBeVisible();
    await page.screenshot({ path: `shots/bench-plugged-${size}.png` });

    // Layout stability: selecting a device holds it up, and the other items keep their place in the bench
    const before = await deviceRects(page);
    const beforeScene = await deviceRects(page, true);
    await settleBench(page);
    await page.screenshot({ path: `shots/bench-before-select-${size}.png` });
    await page.getByTestId(tid('ham-bench-dev', 'laptop')).dispatchEvent('click');
    await expect(page.getByTestId(tid('ham-bench-dev', 'laptop'))).toHaveAttribute('aria-pressed', 'true');
    expect(await deviceRects(page, true)).toEqual(beforeScene);
    await page.screenshot({ path: `shots/bench-after-select-${size}.png` });
    await page.getByTestId(tid('ham-bench-dev', 'sdr')).dispatchEvent('click');
    expect(await deviceRects(page, true)).toEqual(beforeScene);
    // Putting it down restores the exact prior layout
    await page.keyboard.press('Escape');
    expect(await deviceRects(page)).toEqual(before);
  });
}

test('ham bench: click then click still plugs a lead in (the keyboard path)', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(90000);
  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  const a = page.getByTestId(tid('ham-port', 'sdr', 'usb'));
  await a.focus();
  await page.keyboard.press('Enter');
  const b = page.getByTestId(tid('ham-port', 'laptop', 'usb1'));
  await b.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ham-bench-conn-sdr-usb-laptop-usb1')).toBeVisible();
});

test('ham bench: dragging the SDR onto the laptop jack plugs it in', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(90000);
  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  await plugSdrByBody(page);
  await expect(page.getByTestId('ham-bench-conn-sdr-usb-laptop-usb1')).toBeVisible();
});

test('ham bench: something opening over the bench between the press and the drag does not lose the drag', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(90000);
  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  const cover = (on: boolean) =>
    page.evaluate((show) => {
      document.getElementById('e2e-cover')?.remove();
      if (!show) return;
      const d = document.createElement('div');
      d.id = 'e2e-cover';
      d.style.cssText = 'position:fixed;inset:0;z-index:99999';
      document.body.append(d);
    }, on);
  const svg = page.locator('.ham-bench-svg');

  // Released on the cover without moving: the press is over, so a later move with no button drags nothing
  let body = await holdSdr(page);
  await cover(true);
  await page.mouse.up();
  await cover(false);
  await page.mouse.move(body.x + 60, body.y - 90, { steps: 6 });
  await expect(svg).not.toHaveClass(/is-dragging/u);

  // Moved under the cover: the part follows the pointer and the release puts it down
  body = await holdSdr(page);
  await cover(true);
  await page.mouse.move(body.x + 10, body.y - 120, { steps: 6 });
  await expect(svg).toHaveClass(/is-dragging/u);
  await page.mouse.up();
  await expect(svg).not.toHaveClass(/is-dragging/u);
  await cover(false);
});
