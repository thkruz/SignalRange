import { expect, type Page, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

const DESK = 'sit-stand-desk.1';
type Placed = { at: readonly number[]; on?: string };

async function open(page: Page, station: string): Promise<void> {
  await page.goto(`/level-editor/${station}`);
  await expect(page.locator('.level-editor')).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
}
const items = (page: Page): Promise<Record<string, Placed>> =>
  page.evaluate(() => Object.fromEntries((window.levelEditor?.layout.items ?? []).map((i) => [i.part, { at: i.at, on: i.on }])));
const text = (page: Page): Promise<string> => page.evaluate(() => window.levelEditor?.text ?? '');

test('a developer moves a desk with everything on it, and copies it to another station', async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    (window as unknown as { DEVELOPER_MODE: boolean }).DEVELOPER_MODE = true;
  });
  await page.goto('/level-editor/vt-01');
  const rooms = await page.request.head('/cctv/vermont/indoor/rooms.json');
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');

  const editor = page.locator('.level-editor');
  const status = editor.locator('.level-editor-status');
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  const selected = editor.getByRole('region', { name: /^Selected/u });
  const settled = () => expect(editor).toHaveAttribute('data-checked', 'true', { timeout: 20000 });
  const desk = async () => {
    const canvas = await page.locator('.level-editor-canvas').boundingBox();
    const find = () => page.evaluate((p) => window.levelEditor?.screenOfPart(p), DESK);
    await expect.poll(find).toBeTruthy();
    const point = await find();

    return { x: (canvas?.x ?? 0) + (point?.x ?? 0), y: (canvas?.y ?? 0) + (point?.y ?? 0) };
  };
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
  await settled();
  const file = await text(page);
  const before = await items(page);

  // One click for the desk and one for what stands on it
  await page.evaluate((p) => window.levelEditor?.lookAtPart(p), DESK);
  const from = await desk();
  await page.mouse.click(from.x, from.y);
  await expect(selected).toContainText(`(${DESK})`);
  await button('Select what stands on it').click();
  await expect(status).toHaveText(/^\d+ parts selected\.$/u);
  const count = Number((await status.textContent())?.split(' ')[0]);
  expect(count).toBeGreaterThan(8);
  await expect(selected.getByRole('heading')).toHaveText(`Selected (${count})`);

  // One drag
  const movesBefore = await page.evaluate(() => window.levelEditor?.moveMs.length ?? 0);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 120, from.y + 40, { steps: 12 });
  await page.mouse.up();
  await expect(status).toHaveText(`Moved ${count} parts.`);
  await settled();
  const after = await items(page);
  expect(after[DESK].at).not.toEqual(before[DESK].at);
  expect(after['monitor.1A']).toEqual(before['monitor.1A']);
  const moves = (await page.evaluate(() => [...(window.levelEditor?.moveMs ?? [])])).slice(movesBefore).sort((a, b) => a - b);
  // Printed only: it doubles when the machine is busy. level-editor.spec.ts holds the limit for a drag.
  console.log(`group of ${count}, ms per move: ${moves.map((n) => n.toFixed(0)).join(' ')}`);
  const tilt = async (to: number) => {
    await page.keyboard.down('Control');
    await page.mouse.move(700, 400);
    await page.mouse.down();
    await page.mouse.move(700, 400 + to, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Control');
  };
  await tilt(80);
  await page.evaluate((p) => window.levelEditor?.lookAtPart(p, 3), DESK);
  await page.mouse.wheel(0, 700);
  await page.screenshot({ path: test.info().outputPath('group.png') });
  await tilt(-80);
  await page.evaluate((p) => window.levelEditor?.lookAtPart(p), DESK);

  // One undo
  await page.keyboard.press('Control+z');
  await settled();
  expect(await text(page)).toBe(file);

  // A box takes what is in view, but nothing behind a wall
  await page.keyboard.press('Escape');
  await page.evaluate((p) => window.levelEditor?.lookAtPart(p), DESK);
  const canvas = await page.locator('.level-editor-canvas').boundingBox();
  const [x, y] = [canvas?.x ?? 0, canvas?.y ?? 0];
  await page.keyboard.down('Alt');
  await page.mouse.move(x + 20, y + 20);
  await page.mouse.down();
  await page.mouse.move(x + (canvas?.width ?? 0) - 20, y + (canvas?.height ?? 0) - 20, { steps: 4 });
  await page.screenshot({ path: test.info().outputPath('box.png') });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(selected).toContainText(`(${DESK})`);
  await expect(selected).not.toContainText('(hpa.');
  await page.keyboard.press('Escape');

  // Duplicate, then to the other station
  const again = await desk();
  await page.mouse.click(again.x, again.y);
  await page.keyboard.press('Control+d');
  await expect(status).toHaveText(/^Added \d+ parts and \d+ cables\.$/u);
  await settled();
  expect(Object.keys(await items(page)).length).toBe(Object.keys(before).length + count);
  await page.keyboard.press('Control+z');
  await settled();
  expect(await text(page)).toBe(file);
  const back = await desk();
  await page.mouse.click(back.x, back.y);
  await page.keyboard.press('Control+c');
  await expect(status).toHaveText(/^Copied/u);
  await open(page, 'gw-01');
  await settled();
  const there = Object.keys(await items(page)).length;
  await button('Paste').click();
  await expect(status).toHaveText(/^Added \d+ parts and \d+ cables\.$/u);
  await settled();
  expect(Object.keys(await items(page)).length).toBe(there + count);
  await expect(selected.getByRole('heading')).toHaveText(`Selected (${count})`);
  await page.screenshot({ path: test.info().outputPath('pasted.png') });
  expect(errors).toEqual([]);
});
