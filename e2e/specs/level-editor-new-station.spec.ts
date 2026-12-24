import { type ChildProcess, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { expect, type FrameLocator, type Page, test } from '@playwright/test';

/** A station made from another one opens at once in the editor and in the game, with nothing but new layout files */
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

const LAYOUTS = 'src/site3d/layout';
const KINDS = ['', '-cables', '-light', '-site'];
/** An id that no station has */
const ID = 'xx-90';
const MISSION = 'nats-eu-scenario26';

let trial: ChildProcess | undefined;
test.afterEach(() => {
  trial?.kill();
  trial = undefined;
});

/** The built copy on a port of its own, with a folder to save in that holds only the files of Galway */
async function trialServer(repo: string): Promise<string> {
  mkdirSync(`${repo}/${LAYOUTS}`, { recursive: true });
  for (const kind of KINDS) copyFileSync(`${LAYOUTS}/gw-01${kind}.json`, `${repo}/${LAYOUTS}/gw-01${kind}.json`);
  trial = spawn(process.execPath, ['scripts/e2e/serve-dist.mjs', '--port', '0', '--save-layouts', repo], { stdio: ['ignore', 'pipe', 'inherit'] });

  return new Promise((resolve, reject) => {
    trial?.once('exit', (code) => reject(new Error(`the trial server ended with ${code}`)));
    trial?.stdout?.on('data', (chunk) => {
      const url = /http:\/\/127\.0\.0\.1:\d+/u.exec(String(chunk))?.[0];
      if (url) resolve(url);
    });
  });
}

const text = (page: Page): Promise<string> => page.evaluate(() => window.levelEditor?.text ?? '');

async function open(page: Page, site: string, server = ''): Promise<void> {
  await page.addInitScript(() => {
    Object.assign(window, { DEVELOPER_MODE: true, AUTO_CLOSE_DIALOGS: true, SR_E2E_FAST_UI: true });
    // The game in the editor's frame gets a copy of this: the test presses the buttons of the room with a cursor
    localStorage.__SR_DISPLAY__ ??= '{"lookAround":"drag"}';
  });
  page.on('dialog', (d) => void d.accept());
  await page.goto(`${server}/level-editor/${site}`);
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  const rooms = await page.request.head('/cctv/galway/indoor/rooms.json');
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');
  await expect(page.locator('.level-editor')).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
}

async function play(page: Page): Promise<FrameLocator> {
  const editor = page.locator('.level-editor');
  await editor.getByRole('combobox', { name: 'Mission to play' }).selectOption(MISSION);
  await editor.getByRole('button', { name: 'Play this layout', exact: true }).click();
  await expect(page.locator('.level-editor-play .level-editor-bar')).toContainText('Test run');
  const game = page.frameLocator('.level-editor-play iframe');
  const [start, room] = [game.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true }), game.locator('.station-room')];
  await expect(start.or(game.locator('.station-room[data-seat="standing"]')).first()).toBeVisible({ timeout: 120000 });
  if (await start.isVisible()) await start.click();
  await expect(room).toHaveAttribute('data-seat', 'standing', { timeout: 90000 });

  return game;
}

async function goTo(page: Page, game: FrameLocator, name: string): Promise<void> {
  const room = game.locator('.station-room');
  const place = room.getByRole('button', { name, exact: true }).and(room.locator('.station-room-spot'));
  if (!(await place.isVisible())) await room.getByRole('button', { name: 'All places' }).click();
  await place.click();
  await page.waitForTimeout(6000);
}

const shot = (page: Page, name: string): Promise<Buffer> => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test('a station is made from Galway, opened, changed, saved and played', async ({ page }) => {
  test.setTimeout(420000);
  test.skip(!process.env.E2E_STATIC, 'needs the built copy');
  const repo = test.info().outputPath('repo');
  const server = await trialServer(repo);
  const files = KINDS.map((kind) => `${repo}/${LAYOUTS}/${ID}${kind}.json`);
  await open(page, 'gw-01', server);
  const editor = page.locator('.level-editor');
  const dialog = page.getByRole('dialog', { name: 'New station' });
  // The record of the baked light came along with the page
  await expect(editor.getByRole('region', { name: 'Light' })).not.toContainText('Out of date');
  await editor.getByRole('button', { name: 'New station from this one' }).click();
  await dialog.getByLabel('Station id').fill('GW-01');
  await dialog.getByLabel('Station name').fill('Trial');
  await dialog.getByRole('button', { name: 'Make the station' }).click();
  await expect(dialog).toContainText('there is a station GW-01 already');
  await dialog.getByLabel('Station id').fill('xx-90');
  await shot(page, '1-dialog');
  await dialog.getByRole('button', { name: 'Make the station' }).click();

  await expect(page).toHaveURL(new RegExp(`/level-editor/${ID}$`, 'u'));
  await expect.poll(() => text(page), { timeout: 60000 }).toContain('"station": "XX-90"');
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
  expect(files.filter((f) => !existsSync(f))).toEqual([]);
  expect(await editor.count()).toBe(1);

  // A background model of the library, which the source does not have in this place
  const model = 'filing-cabinet';
  await editor.getByRole('combobox', { name: 'Go to' }).selectOption('operations');
  await editor.getByRole('combobox', { name: 'Part to add' }).selectOption(model);
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => text(page)).toContain(`"model":"${model}"`);
  await page.waitForTimeout(3000);
  await shot(page, `2-copy-with-${model}`);
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => readFileSync(files[0], 'utf8')).toContain(`"model":"${model}"`);

  const game = await play(page);
  await goTo(page, game, 'Operations room');
  await shot(page, '3-copy-played');
  for (const kind of KINDS) expect(readFileSync(`${repo}/${LAYOUTS}/gw-01${kind}.json`, 'utf8')).toBe(readFileSync(`${LAYOUTS}/gw-01${kind}.json`, 'utf8'));

  // After a new load the station comes from its files, though this build does not know it
  await page.goto(`${server}/level-editor/${ID}`);
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
  expect(await text(page)).toContain('"station": "XX-90"');
});

test('Shetland has rooms and light of its own', async ({ page }) => {
  test.setTimeout(420000);
  const own: string[] = [];
  page.on('response', (r) => {
    const file = /\/cctv\/(sh-02\/indoor\/.+)$/u.exec(new URL(r.url()).pathname);
    if (file && r.ok()) own.push(file[1]);
  });
  await open(page, 'sh-02');
  const editor = page.locator('.level-editor');
  await expect
    .poll(() => own)
    .toEqual(expect.arrayContaining(['sh-02/indoor/rooms.json', expect.stringMatching(/\/ops-room-light(?:-night)?\.webp$/u), 'sh-02/indoor/surfaces/ops-room-back.webp']));
  await expect(editor.getByRole('region', { name: 'Light' })).not.toContainText('Out of date');
  console.log(`Shetland problems: ${(await editor.getByRole('region', { name: /^Problems/u }).allTextContents()).join(' | ')}`);
  for (const spot of ['operations', 'window', 'workstation', 'equipment', 'racks']) {
    await editor.getByRole('combobox', { name: 'Go to' }).selectOption(spot);
    await page.waitForTimeout(2500);
    await shot(page, `4-editor-${spot}`);
  }
  const game = await play(page);
  for (const spot of ['Operations room', 'Window', 'Equipment room']) {
    await goTo(page, game, spot);
    await shot(page, `5-game-${spot.toLowerCase().replaceAll(' ', '-')}`);
  }
});
