import { existsSync, mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { installAudioTap } from '../utils/audio-tap';
import { benchPoint, centre, mouseDrag } from '../utils/bench-build-helpers';
import { reveal } from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';
import { nextPaint } from '../utils/test-clock';

/**
 * Riley's Backyard (ham-sdr-sandbox): handling the antenna. The adjustable dipole is on the shelf and turns by its antenna
 * panel (99.1 MHz bears 40 degrees: the meter is read broadside and end-on); the dual-band Yagi is aimed at the 146.55 MHz
 * bulletin (bearing 120 degrees); the rubber duck cannot be put on the UHF jumper and the bench says why.
 * SANDBOX_UX_SHOTS=<dir> saves screenshots (audit use).
 */
const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
const SHOTS = process.env.SANDBOX_UX_SHOTS;

test.use({ viewport: { width: 1366, height: 768 }, video: 'off', ...(SHOTS && existsSync(BRAVE) ? { launchOptions: { executablePath: BRAVE } } : {}) });

const shot = async (page: Page, name: string): Promise<void> => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await nextPaint(page);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const openTab = async (page: Page, id: string): Promise<void> => {
  await page.locator(`[data-tab-id="${id}"]`).first().dispatchEvent('click');
  await expect(page.locator(id === 'sdr-console' ? '[data-testid="ham-sdr-app"]' : '[data-testid="ham-bench-dev-laptop"]')).toBeVisible();
};

async function start(page: Page): Promise<void> {
  await page.addInitScript(installAudioTap);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);
}

/** The ids of the devices drawn on the bench (the sandbox has no experiment probe: the drawing is the state) */
const drawn = (page: Page): Promise<string[]> =>
  page.locator('[data-testid^="ham-bench-dev-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-dev') ?? '').filter((v) => v !== ''));

/** Drag a part out of the drawer onto the bench; returns the new device id */
async function addPart(page: Page, partId: string, to: { x: number; y: number }): Promise<string> {
  const before = new Set(await drawn(page));
  if ((await page.getByTestId('ham-bench-drawer-handle').getAttribute('aria-expanded')) !== 'true') await page.getByTestId('ham-bench-drawer-handle').click();
  await mouseDrag(page, await centre(page, `ham-bench-part-${partId}`), to);
  let id = '';
  await expect
    .poll(async () => {
      id = (await drawn(page)).find((d) => !before.has(d)) ?? '';

      return id;
    })
    .not.toBe('');

  return id;
}

/** Take the jumper's far plug off the vertical and put it on a new part's jack */
async function moveJumperTo(page: Page, dev: string): Promise<void> {
  await mouseDrag(page, await centre(page, 'ham-port-sdr-coax-b'), await centre(page, `ham-port-${dev}-in`));
}

/** Run the SDR program on a station (the receiver channel, and so the meter, runs once audio is started) and come back to the bench */
async function runSdrAt(page: Page, mhz: string): Promise<void> {
  await page.getByTestId('ham-bench-dev-laptop').dispatchEvent('dblclick');
  await page.getByTestId('ham-open-sdr').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-audio-state', 'playing', { timeout: 20000 });
  await page.getByTestId('ham-sdr-sdr-freq-input').fill(mhz);
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('aria-valuenow', mhz);
  await openTab(page, 'ham-station');
  const close = page.getByTestId('ham-closeup-close');
  if (await close.isVisible()) await close.dispatchEvent('click');
}

/** The meter the antenna panel shows for the SDR program: the median of a few reads (dBFS) */
async function panelMeter(page: Page, dev: string): Promise<number> {
  const el = await reveal(page, `ham-antenna-${dev}-meter`, [dev]);
  // A station built on first view delays the first number, so wait for a number and not only the unit
  await expect(el).toContainText(/-?\d+(?:\.\d+)?\s*dBFS/u, { timeout: 20000 });
  await page.waitForTimeout(1500);
  const reads: number[] = [];
  for (let i = 0; i < 7; i++) {
    const m = /(-?\d+(?:\.\d+)?)\s*dBFS/u.exec((await el.textContent()) ?? '');
    if (m) reads.push(Number(m[1]));
    await page.waitForTimeout(250);
  }
  expect(reads.length).toBeGreaterThan(3);

  return reads.sort((a, b) => a - b)[Math.floor(reads.length / 2)] as number;
}

const turnTo = async (page: Page, dev: string, field: string, deg: number): Promise<void> => {
  const input = await reveal(page, `ham-antenna-${dev}-${field}`, [dev]);
  await input.fill(String(deg));
  await input.dispatchEvent('change');
  await expect(input).toHaveValue(String(deg));
};

test('the adjustable dipole is on the shelf, wired by hand, and turning it changes the 99.1 MHz station by more than 10 dB', async ({ page }) => {
  test.setTimeout(170000);
  await start(page);
  await runSdrAt(page, '99.1');
  const dipole = await addPart(page, 'dipole', await benchPoint(page, 0.62, 0.55));
  // Move the jumper's far plug from the vertical to the dipole's jack
  await moveJumperTo(page, dipole);
  await expect(page.getByTestId('ham-bench-live')).toContainText(/Connected .* to Adjustable dipole/u);

  await turnTo(page, dipole, 'az', 40);
  const broadside = await panelMeter(page, dipole);
  await shot(page, '4-dipole-broadside');
  await turnTo(page, dipole, 'az', 130);
  const endOn = await panelMeter(page, dipole);
  await shot(page, '5-dipole-end-on');
  // biome-ignore lint/suspicious/noConsole: figures for the result report
  console.log(`dipole 99.1 MHz meter: broadside ${broadside} dBFS, end-on ${endOn} dBFS`);
  expect(broadside - endOn, `broadside ${broadside}, end-on ${endOn} dBFS`).toBeGreaterThan(10);
});

test('the dual-band Yagi is aimed with its antenna panel, and aiming at the 146.55 MHz bulletin raises the meter', async ({ page }) => {
  test.setTimeout(170000);
  await start(page);
  await runSdrAt(page, '146.55');
  const yagi = await addPart(page, 'yagi', await benchPoint(page, 0.62, 0.55));
  // The Yagi has an N jack: lay a new cable from it to the adapter, which picks the adapters it needs from the shelf
  await mouseDrag(page, await centre(page, 'ham-port-sdr-coax-a'), await benchPoint(page, 0.3, 0.62));
  await mouseDrag(page, await centre(page, `ham-port-${yagi}-in`), await centre(page, 'ham-port-sdr-adapter-b'));
  await expect(page.getByTestId('ham-bench-live')).toContainText(/Cable laid/u);

  await turnTo(page, yagi, 'az', 300);
  const away = await panelMeter(page, yagi);
  await turnTo(page, yagi, 'az', 120);
  const aimed = await panelMeter(page, yagi);
  await shot(page, '6-yagi-aimed-at-bulletin');
  // biome-ignore lint/suspicious/noConsole: figures for the result report
  console.log(`yagi 146.55 MHz meter: away ${away} dBFS, aimed ${aimed} dBFS`);
  expect(aimed, `aimed ${aimed}, away ${away} dBFS`).toBeGreaterThan(away + 6);
});

test('a rubber duck cannot go on the UHF jumper, and the bench says why', async ({ page }) => {
  await start(page);
  const whip = await addPart(page, 'whip', await benchPoint(page, 0.62, 0.55));
  await moveJumperTo(page, whip);
  await expect(page.getByTestId('ham-bench-live')).toContainText(/UHF does not fit BNC/u);
  await shot(page, '7-rubber-duck-refused');
});
