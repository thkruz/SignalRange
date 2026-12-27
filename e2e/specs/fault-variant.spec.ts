import { type ChildProcess, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type FrameLocator, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { goTo, stationRoom } from '../utils/room-helpers';
import { answerQuizByText, waitForQuizToAppear } from '../utils/simulation-helpers';

/** Deliberate faults on top of a station: made in the level editor, played there, and a pilot mission that has one */
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

const DIST = process.env.E2E_DIST || 'dist-e2e';
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

const prepare = (page: Page): Promise<void> =>
  page.addInitScript(() => {
    Object.assign(window, { DEVELOPER_MODE: true, AUTO_CLOSE_DIALOGS: true, SR_E2E_FAST_UI: true });
    // The game in the editor's frame gets a copy of this. These tests press the buttons of the room with a cursor.
    localStorage.__SR_DISPLAY__ ??= '{"lookAround":"drag"}';
  });

async function skipWithoutRooms(page: Page): Promise<void> {
  const rooms = await page.request.head(new URL('/cctv/vermont/indoor/rooms.json', page.url()).href);
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');
}

/** Not every mission has an opening scene */
async function begin(game: Page | FrameLocator): Promise<void> {
  const start = game.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true });
  await expect(start.or(game.locator('.station-room[data-seat="standing"]')).first()).toBeVisible({ timeout: 120000 });
  if (await start.isVisible()) await start.click();
  await expect(game.locator('.station-room')).toHaveAttribute('data-seat', 'standing', { timeout: 90000 });
}

test.describe('in the level editor', () => {
  let repo: string;
  let server: ChildProcess;
  let address: string;

  // The server of the other specs cannot save. This one saves in a copy, so that nothing is left in the repository.
  test.beforeAll(async () => {
    repo = mkdtempSync(join(tmpdir(), 'fault-variant-'));
    cpSync('src/site3d/layout', join(repo, 'src/site3d/layout'), { recursive: true });
    server = spawn(process.execPath, ['scripts/e2e/serve-dist.mjs', '--port', '0', '--dir', DIST, '--save-layouts', repo], { windowsHide: true });
    address = await new Promise<string>((done, fail) => {
      server.stdout?.on('data', (text) => {
        const found = /http:\/\/127\.0\.0\.1:\d+/u.exec(String(text));
        if (found) done(found[0]);
      });
      server.on('exit', (code) => fail(new Error(`the server ended with ${code}`)));
    });
  });
  test.afterAll(() => {
    server?.kill();
    rmSync(repo, { recursive: true, force: true });
  });

  test('a variant is made, saved, opened again and played', async ({ page }) => {
    test.setTimeout(420000);
    await prepare(page);
    page.on('dialog', (d) => void d.accept());
    await page.goto(`${address}/level-editor/vt-01`);
    await skipWithoutRooms(page);
    const editor = page.locator('.level-editor');
    const faults = editor.locator('[data-section="faults"]');
    const button = (name: string) => faults.getByRole('button', { name, exact: true });
    await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
    const station = await page.evaluate(() => window.levelEditor?.text);
    const problems = await editor.locator('.level-editor-problems').allTextContents();

    await editor.getByRole('combobox', { name: 'Go to' }).selectOption('racks');
    await page.mouse.move(600, 450);
    await page.mouse.wheel(0, 700);
    const select = async (part: string): Promise<void> => {
      const point = await page.evaluate((p) => window.levelEditor?.screenOfPart(p), part);
      const canvas = await editor.locator('.level-editor-canvas').boundingBox();
      if (!point || !canvas) throw new Error(`${part} is not on screen`);
      await page.mouse.click(canvas.x + point.x, canvas.y + point.y);
    };
    const selectCable = (id: string) => editor.getByRole('button', { name: new RegExp(`^${id}:`, 'u') }).click();

    await button('New variant').click();
    await select('rx-modem.A');
    await selectCable('link-48');
    await button('Take this cable away').click();
    await select('gpsdo.A');
    await selectCable('link-59');
    await faults.getByRole('combobox', { name: 'Wrong port for the plug' }).selectOption('to gpsdo.A:10 MHz out 3');
    await select('tx-modem.1');
    await button('Take the power from this part').click();
    await expect(faults.locator('li')).toHaveCount(3);
    await expect(faults.locator('li small')).toHaveText(['Room and simulation', 'Room and simulation', 'Room and simulation']);
    await faults.getByRole('textbox', { name: 'Variant name' }).fill('Three faults');
    await button('Save variant').click();
    const file = join(repo, 'src/site3d/layout/variants/three-faults.json');
    await expect.poll(() => readdirSync(join(repo, 'src/site3d/layout/variants'))).toContain('three-faults.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      name: 'Three faults',
      station: 'VT-01',
      faults: [{ cable: 'link-48' }, { cable: 'link-59' }, { part: 'tx-modem.1' }],
    });
    await faults.scrollIntoViewIfNeeded();
    await shot(page, '1-editor');
    // The faults are no problems of the station, and the station is as it was
    expect(await editor.locator('.level-editor-problems').allTextContents()).toEqual(problems);
    expect(await page.evaluate(() => window.levelEditor?.text)).toBe(station);

    await page.reload();
    await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
    await faults.getByRole('combobox', { name: 'Fault variant to open' }).selectOption({ label: 'Three faults' });
    await expect(faults.locator('li')).toHaveCount(3);

    // The pilot in the play list gets the open variant, not its own
    await editor.getByRole('combobox', { name: 'Mission to play' }).selectOption('nats-pilot-wrong-port');
    await editor.getByRole('button', { name: 'Play this layout', exact: true }).click();
    const game = page.frameLocator('.level-editor-play iframe');
    await begin(game);
    const room = game.locator('.station-room');
    const walk = async (name: string): Promise<void> => {
      const place = room.getByRole('button', { name, exact: true }).and(room.locator('.station-room-spot'));
      if (!(await place.isVisible())) await room.getByRole('button', { name: 'All places' }).click();
      await place.click();
      await page.waitForTimeout(6000);
    };
    await walk('Rack 1');
    await shot(page, '2-played-rack');
    await room.getByRole('button', { name: 'Transmit modem 1', exact: true }).click();
    await page.waitForTimeout(5000);
    await shot(page, '3-played-dark-modem');
    await page.keyboard.press('Escape');
    await walk('Behind rack 1');
    await shot(page, '4-played-behind');
    const cables = await room.locator('.station-room-cables option').allTextContents();
    expect(cables.filter((c) => /Receive modem A, Receiver A input/u.test(c))).toEqual([]);
    expect(cables.filter((c) => /GPS antenna A to GPS frequency reference A, 10 MHz out 3/u.test(c))).toHaveLength(1);
  });
});

test('the pilot is played from its address to the end', async ({ page }) => {
  test.setTimeout(420000);
  await prepare(page);
  await page.goto('/campaigns');
  await expect(page.locator('body')).toContainText('North Atlantic');
  await expect(page.locator('body')).not.toContainText('Pilots');

  const mission = new MissionControlPage(page);
  await mission.gotoScenario('nats-pilots', 'nats-pilot-wrong-port');
  await skipWithoutRooms(page);
  await begin(page);
  const room = stationRoom(page);

  await goTo(page, 'Sit down at the computer');
  await expect(room).toHaveAttribute('data-seat', 'seated', { timeout: 15000 });
  await mission.selectGroundStation('VT-01');
  await mission.selectTab('gps-timing');
  await expect(page.locator('#gpsdo-gnss-badge')).toHaveText(/NO SIGNAL/iu, { timeout: 30000 });
  await shot(page, '5-console');
  await waitForQuizToAppear(page);
  await answerQuizByText(page, 'It has power, but no GNSS signal');

  await page.getByRole('button', { name: 'Stand up' }).click();
  await expect(room).toHaveAttribute('data-seat', 'standing', { timeout: 15000 });
  await goTo(page, 'Rack 1');
  await goTo(page, 'GPSDO A');
  await waitForQuizToAppear(page);
  await shot(page, '6-gpsdo-front');
  await answerQuizByText(page, 'The display works, the antenna lamp is off and the alarm lamp is red');

  // Behind the rack: the cable is looked up by its name, and the room says where its plug is
  await goTo(page, 'Behind rack 1');
  const cables = room.locator('.station-room-cables select');
  const gps = cables.locator('option').filter({ hasText: /GPS.*10 MHz out 3/u });
  await expect(gps).toHaveCount(1);
  await cables.selectOption((await gps.getAttribute('value')) as string);
  await expect(room.locator('.station-room-cable')).toContainText('10 MHz out 3');
  await page.waitForTimeout(5000);
  await shot(page, '7-behind-the-rack');

  await waitForQuizToAppear(page);
  await answerQuizByText(page, 'To 10 MHz out 3 of GPSDO A. The antenna input is empty.');
  await waitForQuizToAppear(page);
  await answerQuizByText(page, 'The GPS antenna cable of GPSDO A is in 10 MHz out 3. It belongs in the antenna input. I did not move it.');
  const complete = page.locator('#level-complete-modal');
  await expect(complete).toBeVisible({ timeout: 60000 });
  await expect(complete.locator('.complete-modal__title')).toContainText('Mission Complete');
  await shot(page, '8-complete');
});
