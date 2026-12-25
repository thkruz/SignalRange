import { expect, test } from '@playwright/test';

/**
 * Other browser engines than Chromium: do the main pages and one mission of each campaign open, and does a mission go
 * on for a while under the player's hands? Runs only with `pnpm run test:engines` (see docs/browser-support.md).
 * SR_ENGINES_SECONDS is the time in each mission.
 */
const SECONDS = Number(process.env.SR_ENGINES_SECONDS || 20);

/** A test machine without a graphics card is not asked about it. The rooms start on foot. */
test.use({
  viewport: { width: 1366, height: 768 },
  storageState: {
    cookies: [{ name: 'sr-graphics', value: 'software', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
    origins: [],
  },
});

const PAGES = [
  ['campaigns', '/', '.campaign-card'],
  ['missions-c1', '/campaigns/nats', '.scenario-list-item:visible'],
  ['missions-c3', '/campaigns/ham-sdr', '.scenario-list-item:visible'],
  ['missions-c6', '/campaigns/frontline', '.scenario-list-item:visible'],
] as const;

/** `picture` is on the page when the 3D picture of the mission is drawn, or the desk of a mission without one */
const MISSIONS = [
  { name: 'c1-room', path: '/campaigns/nats/scenarios/nats-scenario1', picture: '.station-room[data-seat="standing"]:not(.is-flat) canvas' },
  { name: 'c2-room', path: '/campaigns/nats-eu/scenarios/nats-eu-scenario1', picture: '.station-room[data-seat="standing"]:not(.is-flat) canvas' },
  { name: 'c3-bench', path: '/campaigns/ham-sdr/scenarios/ham-tech-s01', picture: '[data-testid="ham-bench-scene"][data-bench="3d"] canvas' },
  { name: 'c4-seat', path: '/campaigns/signal-hunter/scenarios/signal-hunter-scenario1', picture: '#app-shell-page :text("Ground Stations")', isFlat: true },
  { name: 'c5-seat', path: '/campaigns/ccs/scenarios/ccs-scenario1', picture: '#app-shell-page :text("Ground Stations")', isFlat: true },
  { name: 'c6-camp', path: '/campaigns/frontline/scenarios/frontline-scenario1', picture: '#site-stage canvas.site3d-canvas' },
] as const;

for (const [name, path, item] of PAGES) {
  test(`page ${name} opens`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(path);
    await expect(page.locator(item).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#startup-screen')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
    expect(errors).toEqual([]);
  });
}

for (const { name, path, picture, ...rest } of MISSIONS) {
  test(`mission ${name} opens and goes on for ${SECONDS} s`, async ({ page }, info) => {
    test.setTimeout(330_000 + SECONDS * 1000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => Object.assign(window, { AUTO_CLOSE_DIALOGS: true, UNLOCK_ALL_SCENARIOS: true }));
    const from = Date.now();
    await page.goto(path);
    const start = page.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true });
    await start.waitFor({ timeout: 200_000 }).catch(() => undefined);
    await page.screenshot({ path: info.outputPath(`${name}-start.png`) });
    if (await start.isVisible()) await start.click();
    const isDrawn = await page
      .locator(picture)
      .first()
      .waitFor({ timeout: 60_000 })
      .then(
        () => true,
        () => false
      );
    const openS = Math.round((Date.now() - from) / 1000);
    await page.evaluate(() => {
      const w = window as unknown as { __frames: number[] };
      w.__frames = [];
      let last = 0;
      const step = (now: number): void => {
        if (last) w.__frames.push(now - last);
        last = now;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const shots = [await page.screenshot({ path: info.outputPath(`${name}-0.png`) })];
    for (const end = Date.now() + SECONDS * 1000, i = { n: 0 }; Date.now() < end; i.n++) {
      const key = i.n % 6 < 4 ? 'ArrowRight' : 'ArrowLeft';
      await page.keyboard.down(key);
      await page.waitForTimeout(600);
      await page.keyboard.up(key);
      await page.waitForTimeout(400);
    }
    shots.push(await page.screenshot({ path: info.outputPath(`${name}-1.png`) }));
    const frames = (await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames)).sort((a, b) => a - b);
    const at = (part: number): number => Math.round(frames[Math.floor(part * (frames.length - 1))] ?? -1);
    console.log(
      `ENGINE ${info.project.name} ${name} drawn=${isDrawn} open=${openS}s frames=${frames.length} median=${at(0.5)}ms p95=${at(0.95)}ms worst=${at(1)}ms errors=${JSON.stringify([...new Set(errors)].slice(0, 5))}`
    );
    expect(isDrawn, 'the picture is drawn').toBe(true);
    expect(errors).toEqual([]);
    if (!('isFlat' in rest)) expect(shots[0].equals(shots[1]), 'the picture moves').toBe(false);
  });
}
