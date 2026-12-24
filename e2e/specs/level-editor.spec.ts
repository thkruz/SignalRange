import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

const FILE = readFileSync('src/site3d/layout/vt-01.json', 'utf8');
type Point = { x: number; y: number };

/** A place on the canvas, in page pixels, from the editor's own projection */
async function at(page: Page, method: 'screenOfPart' | 'screenOfSlot' | 'screenOfPort', ...args: (string | number)[]): Promise<Point> {
  const canvas = await page.locator('.level-editor-canvas').boundingBox();
  const point = await page.evaluate(
    ([name, list]) => (window.levelEditor as unknown as Record<string, (...a: unknown[]) => Point | undefined>)[name as string](...(list as unknown[])),
    [method, args] as const
  );
  expect(point, `${method} ${args.join(' ')} is on screen`).toBeTruthy();

  return { x: (canvas?.x ?? 0) + (point as Point).x, y: (canvas?.y ?? 0) + (point as Point).y };
}

async function take(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
}

const text = (page: Page): Promise<string> => page.evaluate(() => window.levelEditor?.text ?? '');
const uOf = (page: Page, part: string): Promise<number | undefined> =>
  page.evaluate((p) => window.levelEditor?.layout.racks.flatMap((r) => r.units).find((u) => u.part === p)?.u, part);
const zoom = async (page: Page, by: number): Promise<void> => {
  await page.mouse.move(600, 450);
  await page.mouse.wheel(0, by);
};

test('a developer moves, wires and saves a station', async ({ page }) => {
  test.setTimeout(420000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    (window as unknown as { DEVELOPER_MODE: boolean }).DEVELOPER_MODE = true;
  });
  // The dev server writes the file; here the request is only caught, so the repo file is never touched
  let sent = '';
  await page.route('**/__site3d/layout/vt-01', async (route) => {
    sent = route.request().postData() ?? '';
    await route.fulfill({ json: { file: 'src/site3d/layout/vt-01.json' } });
  });
  await page.goto('/level-editor/vt-01');
  const rooms = await page.request.head('/cctv/vermont/indoor/rooms.json');
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');

  const editor = page.locator('.level-editor');
  const status = editor.locator('.level-editor-status');
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  const goTo = (name: string) => editor.getByRole('combobox', { name: 'Go to' }).selectOption(name);
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
  expect(await text(page)).toBe(FILE);
  console.log(
    `level editor problems at open: ${(
      await editor
        .getByRole('region', { name: /^Problems/u })
        .getByRole('button')
        .allTextContents()
    ).join(' | ')}`
  );
  await shot('1-overview');

  // Move a unit into a free slot. Rack 1 is full, so a blank panel comes out first.
  await goTo('racks');
  await zoom(page, 250);
  const takeOut = async (part: string) => {
    const p = await at(page, 'screenOfPart', part);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.press('Delete');
    await expect.poll(() => uOf(page, part)).toBeUndefined();
  };
  await takeOut('blank-1u.5');
  await take(page, await at(page, 'screenOfPart', 'blank-1u.1'), await at(page, 'screenOfSlot', 'rack-1', 14));
  await expect(status).toContainText('U15: free');
  await shot('2-dragging');
  await page.mouse.up();
  await expect.poll(() => uOf(page, 'blank-1u.1')).toBe(14);
  await expect(editor.getByRole('region', { name: 'Light' })).toContainText('Out of date');

  // A slot that does not fit says why, and nothing moves
  await zoom(page, 250);
  await take(page, await at(page, 'screenOfPart', 'ups.A'), await at(page, 'screenOfSlot', 'rack-1', 42));
  await expect(status).toContainText('stick out of');
  await shot('3-refused');
  await page.mouse.up();
  expect(await uOf(page, 'ups.A')).toBe(0);

  await button('Undo').click();
  await expect.poll(() => uOf(page, 'blank-1u.1')).toBe(21);
  await button('Redo').click();
  await expect.poll(() => uOf(page, 'blank-1u.1')).toBe(14);
  await button('Undo').click();
  await button('Undo').click();
  await expect.poll(() => text(page)).toBe(FILE);

  // Cables follow a unit while it is dragged, seen from behind
  // From the front, where the blank panel shows
  await takeOut('blank-1u.3');
  await goTo('racks-rear');
  await zoom(page, 150);
  const modem = await at(page, 'screenOfPart', 'rx-modem.A');
  await take(page, modem, await at(page, 'screenOfSlot', 'rack-1', 16));
  for (const u of [29, 16, 32, 16, 29, 16]) {
    const to = await at(page, 'screenOfSlot', 'rack-1', u);
    await page.mouse.move(to.x, to.y, { steps: 3 });
  }
  await expect(status).toContainText('U17');
  await shot('4-cables-following');
  await page.mouse.up();
  await expect.poll(() => uOf(page, 'rx-modem.A')).toBe(16);
  const moves = await page.evaluate(() => [...(window.levelEditor?.moveMs ?? [])].sort((a, b) => a - b));
  const median = moves[Math.floor(moves.length / 2)];
  console.log(`level editor move ms: median ${median.toFixed(1)}, worst ${moves.at(-1)?.toFixed(1)}, of ${moves.length}`);
  expect(median).toBeLessThan(50);
  await button('Undo').click();
  await button('Undo').click();
  await expect.poll(() => text(page)).toBe(FILE);

  // Move a lamp on the bench, then by a key
  const lamp = () => page.evaluate(() => window.levelEditor?.layout.items.find((i) => i.part === 'desk-lamp.2')?.at);
  const was = await lamp();
  await goTo('bench');
  await page.evaluate(() => window.levelEditor?.lookAtPart('desk-lamp.2'));
  const from = await at(page, 'screenOfPart', 'desk-lamp.2');
  await take(page, from, { x: from.x + 90, y: from.y });
  await page.mouse.up();
  await expect.poll(async () => (await lamp())?.[0]).not.toBe(was?.[0]);
  expect((await lamp())?.[1]).toBe(was?.[1]);
  const dragged = await lamp();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await lamp())?.join()).not.toBe(dragged?.join());
  await shot('5-lamp');
  await button('Undo').click();
  await button('Undo').click();
  await expect.poll(() => text(page)).toBe(FILE);

  // Cables: take two off, be refused, put one back
  await goTo('racks-rear');
  const out = 'tx-modem.1:Transmit IF out (J7)';
  const out2 = 'tx-modem.2:Transmit IF out (J7)';
  const input = 'if-hybrid:Combiner input 1';
  const cables = () => page.evaluate(() => window.levelEditor?.layout.cables.length ?? 0);
  const count = await cables();
  const click = async (ref: string) => {
    await page.evaluate((r) => window.levelEditor?.lookAt(r, 0.5), ref);
    const p = await at(page, 'screenOfPort', ref);
    await page.mouse.click(p.x, p.y);
  };
  for (const part of ['tx-modem.1', 'tx-modem.2']) {
    const p = await at(page, 'screenOfPart', part);
    await page.mouse.click(p.x, p.y);
    const id = part.endsWith('1') ? 'link-4' : 'link-5';
    await editor
      .getByRole('listitem')
      .filter({ hasText: `${id}:` })
      .getByRole('button', { name: 'Remove cable' })
      .click();
    await expect(status).toHaveText(`Removed ${id}.`);
  }
  expect(await cables()).toBe(count - 2);
  await button('Cables').click();
  await click(out);
  await click(out2);
  await expect(status).toContainText('No cable:');
  await shot('6-refused-cable');
  await click(out);
  await click(input);
  await expect(status).toContainText('Added link-');
  expect(await cables()).toBe(count - 1);
  await shot('7-cable-added');
  await button('Cables').click();

  // The problem list takes the camera there
  const problems = editor.getByRole('region', { name: /^Problems/u });
  console.log(`level editor problems: ${(await problems.getByRole('button').allTextContents()).join(' | ')}`);
  await problems.getByRole('button').first().click();
  await shot('8-problem');
  await editor.getByRole('region', { name: 'Tray and lacing fill' }).scrollIntoViewIfNeeded();
  await editor.getByRole('region', { name: 'Tray and lacing fill' }).getByRole('button').first().click();
  await shot('9-fill');

  // Work survives a reload, and Save gives the file in its own text
  const kept = await text(page);
  await page.reload();
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
  expect(await text(page)).toBe(kept);
  const downloading = page.waitForEvent('download');
  await button('Save').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('vt-01.json');
  expect(readFileSync(await download.path(), 'utf8')).toBe(kept);
  await expect.poll(() => sent).toBe(kept);
  await expect(status).toContainText('written to src/site3d/layout/vt-01.json');
  expect(readFileSync('src/site3d/layout/vt-01.json', 'utf8')).toBe(FILE);
  expect(errors).toEqual([]);
});
