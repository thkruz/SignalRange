import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    // The read on opening goes to the server as it would
    if (route.request().method() === 'GET') return route.fallback();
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

let trial: ChildProcess | undefined;
test.afterEach(() => {
  trial?.kill();
  trial = undefined;
});

/** The built copy on its own port, started so that it saves into the given folder instead of the repository */
async function trialServer(repo: string): Promise<string> {
  trial = spawn(process.execPath, ['scripts/e2e/serve-dist.mjs', '--port', '0', '--save-layouts', repo], { stdio: ['ignore', 'pipe', 'inherit'] });

  return new Promise((resolve, reject) => {
    trial?.once('exit', (code) => reject(new Error(`the trial server ended with ${code}`)));
    trial?.stdout?.on('data', (chunk) => {
      const url = /http:\/\/127\.0\.0\.1:\d+/u.exec(String(chunk))?.[0];
      if (url) resolve(url);
    });
  });
}

test('a developer adds, replaces, deletes and types places', async ({ page }) => {
  test.setTimeout(420000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    (window as unknown as { DEVELOPER_MODE: boolean }).DEVELOPER_MODE = true;
  });
  test.skip(!process.env.E2E_STATIC, 'needs the built copy');
  const repo = test.info().outputPath('repo');
  mkdirSync(`${repo}/src/site3d/layout`, { recursive: true });
  const copy = `${repo}/src/site3d/layout/vt-01.json`;
  writeFileSync(copy, FILE);
  const url = await trialServer(repo);
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/__site3d/')) posts.push(r.url());
  });

  // From the developer menu: no page load, so the console switch is still set
  await page.goto(`${url}/`);
  const rooms = await page.request.head('/cctv/vermont/indoor/rooms.json');
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');
  await page.locator('#dev-menu-btn').click();
  await page.locator('#dev-level-editor').click();

  const editor = page.locator('.level-editor');
  const status = editor.locator('.level-editor-status');
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  const goTo = (name: string) => editor.getByRole('combobox', { name: 'Go to' }).selectOption(name);
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  const rackOf = (part: string) => page.evaluate((p) => window.levelEditor?.layout.racks.find((r) => r.units.some((u) => u.part === p))?.id, part);
  const item = (part: string) => page.evaluate((p) => window.levelEditor?.layout.items.find((i) => i.part === p), part);
  const parts = () => page.evaluate(() => [...(window.levelEditor?.layout.racks.flatMap((r) => r.units) ?? []), ...(window.levelEditor?.layout.items ?? [])].map((p) => p.part));
  const select = async (part: string) => {
    const p = await at(page, 'screenOfPart', part);
    await page.mouse.click(p.x, p.y);
    await expect(button('Delete')).toBeVisible();
  };
  const addOne = async (model: string, rack = 'rack-1') => {
    const before = await parts();
    await editor.getByRole('combobox', { name: 'Part to add' }).selectOption(model);
    await editor.getByRole('combobox', { name: 'Rack to add to' }).selectOption(rack);
    await button('Add').click();
    await expect.poll(async () => (await parts()).length).toBe(before.length + 1);

    return (await parts()).find((p) => !before.includes(p)) as string;
  };
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });

  // Delete a unit, add one in its place, replace it
  await goTo('racks');
  await zoom(page, 250);
  await select('blank-1u.5');
  await button('Delete').click();
  await expect.poll(() => rackOf('blank-1u.5')).toBeUndefined();
  await expect(status).toContainText('Deleted blank-1u.5');
  const added = await addOne('blank-1u');
  expect(await rackOf(added)).toBe('rack-1');
  expect(await uOf(page, added)).toBe(14);
  const before = await parts();
  await editor.getByRole('combobox', { name: 'Replace with' }).selectOption('brush-panel');
  await expect(status).toContainText(`Replaced ${added}`);
  const brush = (await parts()).find((p) => !before.includes(p)) ?? added;
  expect(await page.evaluate((p) => window.levelEditor?.layout.racks.flatMap((r) => r.units).find((u) => u.part === p)?.model, brush)).toBe('brush-panel');
  await shot('a1-replaced');

  // From rack 1 to rack 2
  await goTo('equipment');
  await goTo('racks');
  await zoom(page, 500);
  await select('blank-2u.5.R2');
  await button('Delete').click();
  await expect.poll(() => rackOf('blank-2u.5.R2')).toBeUndefined();
  await take(page, await at(page, 'screenOfPart', 'blank-1u.1'), await at(page, 'screenOfSlot', 'rack-2', 31));
  await expect(status).toContainText('free');
  await shot('a2-to-rack-2');
  await page.mouse.up();
  await expect.poll(() => rackOf('blank-1u.1')).toBe('rack-2');

  // A thing of the room: add, type its place and turn, lift it with Shift, replace, delete
  await goTo('bench');
  // A solid thing: the middle of a lamp is empty, and a drag from there selects with a box
  const box = await addOne('cardboard-box-closed');
  await page.keyboard.press('Escape');
  await page.evaluate((p) => window.levelEditor?.lookAtPart(p), box);
  await select(box);
  const type = async (name: string, value: number) => {
    await editor.locator(`input[name="${name}"]`).fill(String(value));
    await editor.locator(`input[name="${name}"]`).press('Tab');
  };
  const was = (await item(box))?.at as number[];
  const x = Math.round((was[0] + 0.1) * 1000) / 1000;
  await type('x', x);
  await expect.poll(async () => (await item(box))?.at[0]).toBe(x);
  await type('y', 1);
  await expect.poll(async () => (await item(box))?.at[1]).toBe(1);
  await type('z', Math.round((was[2] + 0.05) * 1000) / 1000);
  await type('turn', 90);
  await expect.poll(async () => (await item(box))?.rot[1]).toBe(90);
  await page.evaluate((p) => window.levelEditor?.lookAtPart(p), box);
  const placed = (await item(box))?.at as number[];
  const from = await at(page, 'screenOfPart', box);
  await page.keyboard.down('Shift');
  await take(page, from, { x: from.x, y: from.y - 80 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect.poll(async () => (await item(box))?.at[1]).toBeGreaterThan(placed[1]);
  expect((await item(box))?.at[0]).toBe(placed[0]);
  expect((await item(box))?.at[2]).toBe(placed[2]);
  await shot('a3-lifted');
  await select(box);
  const others = await parts();
  await editor.getByRole('combobox', { name: 'Replace with' }).selectOption('desk-phone');
  await expect(status).toContainText(`Replaced ${box}`);
  const phone = (await parts()).find((p) => !others.includes(p)) ?? box;
  expect((await item(phone))?.model).toBe('desk-phone');
  await select(phone);
  await page.keyboard.press('Delete');
  await expect.poll(() => item(phone)).toBeUndefined();

  // Doors off and on again
  const doors = () =>
    page.evaluate(() => {
      const drawn = (window.levelEditor as unknown as { room_: { drawn_: Map<string, { kind: string; object: { visible: boolean } }> } }).room_.drawn_;

      return [...drawn.values()].filter((d) => /^rack-(?:rear-)?door/u.test(d.kind)).map((d) => d.object.visible);
    });
  await goTo('racks');
  expect((await doors()).length).toBeGreaterThan(0);
  expect(new Set(await doors())).toEqual(new Set([true]));
  await shot('a4-doors');
  await button('Hide doors').click();
  expect(new Set(await doors())).toEqual(new Set([false]));
  await shot('a5-no-doors');
  await button('Show doors').click();
  expect(new Set(await doors())).toEqual(new Set([true]));

  // A write that fails says why and keeps the work
  const kept = await text(page);
  expect(kept).not.toBe(FILE);
  mkdirSync(`${copy}.tmp`);
  await button('Save').click();
  await expect(status).toContainText('the file could not be written');
  expect(await text(page)).toBe(kept);
  expect(readFileSync(copy, 'utf8')).toBe(FILE);
  expect(await page.evaluate(() => window.localStorage.getItem('sr-level-editor:vt-01'))).not.toBeNull();
  await shot('a6-save-failed');

  // With the cause gone, two presses at once write once
  rmSync(`${copy}.tmp`, { recursive: true, force: true });
  posts.length = 0;
  await button('Save').evaluate((b: HTMLButtonElement) => {
    b.click();
    b.click();
  });
  await expect(status).toContainText('written to src/site3d/layout/vt-01.json');
  expect(posts).toHaveLength(1);
  expect(readFileSync(copy, 'utf8')).toBe(kept);
  expect(await page.evaluate(() => window.localStorage.getItem('sr-level-editor:vt-01'))).toBeNull();

  // After a reload the built copy shows the saved file, and nothing is left over as a draft
  await page.reload();
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
  expect(await text(page)).toBe(kept);
  expect(await rackOf('blank-1u.1')).toBe('rack-2');
  await expect(status).not.toContainText('changed since your last visit');
  // Saving the layout does not bake the light
  await expect(editor.getByRole('region', { name: 'Light' })).toContainText('Out of date');
  await goTo('racks');
  await zoom(page, 500);
  await shot('a7-after-reload');

  // Open a file: refused ones change nothing, a good one is one step that Undo takes back
  const open = async (name: string, content: string) => {
    const chooser = page.waitForEvent('filechooser');
    await button('Open file').click();
    await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
  };
  for (const [name, content, why] of [
    ['broken.json', '{"version":1,', 'damaged'],
    ['newer.json', FILE.replace('"version": 1', '"version": 2'), 'newer than this editor'],
    ['gw-01.json', readFileSync('src/site3d/layout/gw-01.json', 'utf8'), 'layout of GW-01'],
  ]) {
    await open(name, content);
    await expect(status).toContainText(why);
    expect(await text(page)).toBe(kept);
  }
  await open('vt-01.json', FILE);
  await expect(status).toContainText('Opened vt-01.json');
  expect(await text(page)).toBe(FILE);
  await button('Undo').click();
  await expect.poll(() => text(page)).toBe(kept);

  expect(readFileSync('src/site3d/layout/vt-01.json', 'utf8')).toBe(FILE);
  expect(errors).toEqual([]);
});
