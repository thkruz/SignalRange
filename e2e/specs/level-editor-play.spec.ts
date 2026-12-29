import { expect, type FrameLocator, type Page, test } from '@playwright/test';

/** The level editor plays a mission with its unsaved draft, and nothing of that is kept */
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

type Point = { x: number; y: number };

async function at(page: Page, method: 'screenOfPart' | 'screenOfSlot', ...args: (string | number)[]): Promise<Point> {
  const canvas = await page.locator('.level-editor-canvas').boundingBox();
  const point = await page.evaluate(
    ([name, list]) => (window.levelEditor as unknown as Record<string, (...a: unknown[]) => Point | undefined>)[name as string](...(list as unknown[])),
    [method, args] as const
  );
  expect(point, `${method} ${args.join(' ')} is on screen`).toBeTruthy();

  return { x: (canvas?.x ?? 0) + (point as Point).x, y: (canvas?.y ?? 0) + (point as Point).y };
}

const text = (page: Page): Promise<string> => page.evaluate(() => window.levelEditor?.text ?? '');
const uOf = (page: Page, part: string): Promise<number | undefined> =>
  page.evaluate((p) => window.levelEditor?.layout.racks.flatMap((r) => r.units).find((u) => u.part === p)?.u, part);
/** Everything the browser keeps for the game, without the draft of the editor itself */
const saved = (page: Page): Promise<string> =>
  page.evaluate(() =>
    JSON.stringify([
      Object.entries(localStorage)
        .filter(([key]) => !key.startsWith('sr-level-editor:'))
        .sort(),
      Object.entries(sessionStorage).sort(),
      document.cookie,
    ])
  );

/** Not every mission has an opening scene */
async function begin(game: Page | FrameLocator): Promise<void> {
  const [start, room] = [game.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true }), game.locator('.station-room')];
  await expect(start.or(game.locator('.station-room[data-seat="standing"]')).first()).toBeVisible({ timeout: 120000 });
  if (await start.isVisible()) await start.click();
  await expect(room).toHaveAttribute('data-seat', 'standing', { timeout: 90000 });
}

// wheel: how far back the camera goes; the wall map of Galway is close behind it. ask: without its first cable GPSDO A has no
// antenna signal and the GPS antenna no power (two problems), and the modem has no data (one)
const RUNS = [
  {
    site: 'vt-01',
    mission: 'nats-scenario1',
    campaign: 'nats',
    part: 'gpsdo.A',
    blank: 'blank-1u.5',
    spot: 'GPSDO A',
    wheel: 700,
    ask: 'This draft has 2 connection problems. Play it anyway?',
  },
  {
    site: 'gw-01',
    mission: 'nats-eu-scenario26',
    campaign: 'nats-eu',
    part: 'tx-modem.1',
    blank: 'blank-1u.13',
    spot: 'Transmit modem 1',
    wheel: 100,
    ask: 'This draft has 1 connection problem. Play it anyway?',
  },
];

for (const { site, mission, campaign, part, blank, spot, wheel, ask } of RUNS) {
  test(`${mission} is played with the draft of ${site}`, async ({ page }) => {
    test.setTimeout(420000);
    await page.addInitScript(() => {
      Object.assign(window, { DEVELOPER_MODE: true, AUTO_CLOSE_DIALOGS: true, SR_E2E_FAST_UI: true });
      // The game in the editor's frame gets a copy of this: the test presses the buttons of the room with a cursor
      localStorage.__SR_DISPLAY__ ??= '{"lookAround":"drag"}';
      if (window === window.top && !localStorage.getItem('test-progress')) localStorage.setItem('test-progress', 'real');
    });
    const writes: string[] = [];
    page.on('request', (r) => {
      if (!['GET', 'HEAD'].includes(r.method())) writes.push(`${r.method()} ${r.url()}`);
    });
    const asked: string[] = [];
    let isYes = true;
    page.on('dialog', (d) => {
      asked.push(d.message());
      void (isYes ? d.accept() : d.dismiss());
    });
    await page.goto(`/level-editor/${site}`);
    const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
    const rooms = await page.request.head(`/cctv/${site === 'vt-01' ? 'vermont' : 'galway'}/indoor/rooms.json`);
    test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');

    const editor = page.locator('.level-editor');
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });
    await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });

    // The unit goes from the top of the rack to the slot of a blank panel
    await editor.getByRole('combobox', { name: 'Go to' }).selectOption('racks');
    await page.mouse.move(600, 450);
    await page.mouse.wheel(0, wheel);
    const panel = await at(page, 'screenOfPart', blank);
    await page.mouse.click(panel.x, panel.y);
    await page.keyboard.press('Delete');
    await expect.poll(() => uOf(page, blank)).toBeUndefined();
    const [from, to] = [await at(page, 'screenOfPart', part), await at(page, 'screenOfSlot', 'rack-1', 14)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => uOf(page, part)).toBe(14);

    // A part that the mission needs is taken away only after a yes
    isYes = false;
    await page.keyboard.press('Delete');
    await expect.poll(() => asked.at(-1)).toContain('Missions need this part');
    expect(await uOf(page, part)).toBe(14);
    isYes = true;
    await shot('1-draft');

    const draft = await text(page);
    const view = await at(page, 'screenOfPart', part);
    const selection = editor.getByRole('region', { name: 'Selected', exact: true });
    const chosen = await selection.textContent();
    const kept = await saved(page);
    const sent = writes.length;
    const play = async () => {
      await editor.getByRole('combobox', { name: 'Mission to play' }).selectOption(mission);
      await button('Play this layout').click();
    };
    await play();
    console.log(`${site} asked: ${asked.join(' | ')}`);
    const bar = page.locator('.level-editor-play .level-editor-bar');
    await expect(bar).toContainText('Test run');
    const game = page.frameLocator('.level-editor-play iframe');
    const room = game.locator('.station-room');
    await begin(game);
    const goTo = async (name: string) => {
      const place = room.getByRole('button', { name, exact: true }).and(room.locator('.station-room-spot'));
      if (!(await place.isVisible())) await room.getByRole('button', { name: 'All places' }).click();
      await place.click();
      await page.waitForTimeout(6000);
    };
    await goTo('Rack 1');
    await shot('2-played-rack');
    await goTo(spot);
    await expect(room.locator('.station-room-readout')).not.toBeEmpty();
    await expect(bar).toBeVisible();
    await shot('3-played-unit');

    // What the game writes there stays there
    const frame = page.frames().find((f) => f.url().includes(mission));
    await frame?.evaluate(() => localStorage.setItem('test-progress', 'played'));
    expect(await frame?.evaluate(() => localStorage.getItem('test-progress'))).toBe('played');
    expect(await saved(page)).toBe(kept);

    await button('Back to the editor').click();
    await expect(page.locator('.level-editor-play')).toHaveCount(0);
    expect(await text(page)).toBe(draft);
    expect(await at(page, 'screenOfPart', part)).toEqual(view);
    expect(await selection.textContent()).toBe(chosen);
    await shot('4-back');
    await button('Undo').click();
    await expect.poll(() => uOf(page, part)).not.toBe(14);
    await button('Redo').click();
    await expect.poll(() => text(page)).toBe(draft);

    // A draft with a connection problem is played after one question
    await page.mouse.click(view.x, view.y);
    await selection.getByRole('button', { name: 'Remove cable' }).first().click();
    await expect.poll(() => text(page)).not.toBe(draft);
    const broken = await text(page);
    await play();
    await expect(bar).toBeVisible();
    expect(asked.at(-1)).toBe(ask);

    // Loading the page again in the middle ends the test run, and the mission itself has no draft
    await page.reload();
    await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
    await expect(page.locator('.level-editor-play')).toHaveCount(0);
    expect(await text(page)).toBe(broken);
    expect(await saved(page)).toBe(kept);
    expect(writes.slice(sent)).toEqual([]);
    await page.goto(`/campaigns/${campaign}/scenarios/${mission}`);
    expect(await page.evaluate(() => [window.frameElement, Object.prototype.toString.call(localStorage), localStorage.getItem('test-progress')])).toEqual([
      null,
      '[object Storage]',
      'real',
    ]);
    await begin(page);
    const normal = page.locator('.station-room');
    await normal.getByRole('button', { name: 'All places' }).click();
    await normal.getByRole('button', { name: 'Rack 1', exact: true }).and(normal.locator('.station-room-spot')).click();
    await page.waitForTimeout(6000);
    await shot('5-normal-mission');
  });
}
