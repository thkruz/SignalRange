import { existsSync, mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { installAudioTap } from '../utils/audio-tap';
import { centre, mouseDrag } from '../utils/bench-build-helpers';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';
import { nextPaint } from '../utils/test-clock';

/**
 * Riley's Backyard (ham-sdr-sandbox): the bench's antenna, feed line and connections set the level of every station the SDR
 * program shows. The signal meter on 99.1 MHz is read, the feed line at the bench is made 60 m long, then the jumper is
 * pulled off the adapter, each through the real bench (a tag, a mouse drag), and the meter must fall each time.
 * SANDBOX_ANTENNA_SHOTS=<dir> saves the screenshots of the walk-through (audit use).
 */
const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
const SHOTS = process.env.SANDBOX_ANTENNA_SHOTS;

test.use({ viewport: { width: 1366, height: 768 }, video: 'off', ...(SHOTS && existsSync(BRAVE) ? { launchOptions: { executablePath: BRAVE } } : {}) });

/** The paper tag on the jumper opens its type and length control (keyboard: Enter on the tag). */
const openTag = async (page: Page): Promise<void> => {
  await page.getByTestId('ham-bench-tag-sdr-coax').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ham-bench-tagcard-sdr-coax')).toBeVisible();
};

const openTab = async (page: Page, id: string): Promise<void> => {
  await page.locator(`[data-tab-id="${id}"]`).first().dispatchEvent('click');
  await expect(page.locator(id === 'sdr-console' ? '[data-testid="ham-sdr-app"]' : '[data-testid="ham-bench-dev-laptop"]')).toBeVisible();
};

/** The signal meter, dBFS: the median of a few reads, so one block's wobble does not decide. */
async function meter(page: Page): Promise<number> {
  // A station built on first view delays the first number, so wait for a number and not only the unit
  await expect(page.getByTestId('ham-sdr-sdr-level')).toContainText(/-?\d+(?:\.\d+)?\s*dBFS/u, { timeout: 20000 });
  await page.waitForTimeout(1500);
  // The meter goes blank for a moment whenever the source restarts (a gain change does it), so collect seven numbers over as long as
  // that takes and not over a fixed window that a restart can fill with blanks
  const reads: number[] = [];
  const until = Date.now() + 20000;
  while (reads.length < 7 && Date.now() < until) {
    const t = (await page.getByTestId('ham-sdr-sdr-level').textContent()) ?? '';
    const m = /(-?\d+(?:\.\d+)?)\s*dBFS/u.exec(t);
    if (m) reads.push(Number(m[1]));
    await page.waitForTimeout(250);
  }
  expect(reads.length, 'the meter shows a dBFS reading').toBeGreaterThan(3);

  return reads.sort((a, b) => a - b)[Math.floor(reads.length / 2)] as number;
}

test('changing the antenna feed at the bench changes the level of a station in the SDR program', async ({ page }) => {
  test.setTimeout(150000);
  await page.addInitScript(installAudioTap);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  const shot = async (name: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await nextPaint(page);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  };

  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);
  await page.getByTestId('ham-bench-dev-laptop').dispatchEvent('dblclick');
  await page.getByTestId('ham-open-sdr').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  // The receiver channel (and its power reading) runs once the learner starts audio
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-audio-state', 'playing', { timeout: 20000 });
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('99.1');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('aria-valuenow', '99.1');
  // The strongest station now overloads the converter at 19.7 dB (real locals do too), so read at 8.7 dB
  await page.getByTestId('ham-engine-tuner-gain').selectOption('8.7');
  // The gain change restarts the source; the meter is blank until its first block
  await page.waitForTimeout(500);
  await expect(page.getByTestId('ham-sdr-sdr-level')).not.toContainText('No samples yet', { timeout: 30000 });
  const base = await meter(page);
  await shot('1-default-antenna');

  // At the bench: the tag on the jumper opens its length control; 60 m of RG-58 is a lot of feed line at 97 MHz
  await openTab(page, 'ham-station');
  await shot('0-bench');
  await openTag(page);
  await page.getByTestId('ham-bench-tag-len-sdr-coax').focus();
  await page.keyboard.press('End');
  await expect(page.getByTestId('ham-bench-tag-len-sdr-coax')).toHaveAttribute('aria-valuetext', '60 m');
  await page.keyboard.press('Escape');
  await openTab(page, 'sdr-console');
  const longLine = await meter(page);
  await shot('2-long-feed-line');
  expect(longLine, `60 m feed line: ${base} to ${longLine} dBFS`).toBeLessThan(base - 6);

  // Pull the jumper off the adapter: nothing reaches the receiver but leakage
  await openTab(page, 'ham-station');
  await openTag(page);
  await page.getByTestId('ham-bench-tag-len-sdr-coax').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Escape');
  await mouseDrag(page, await centre(page, 'ham-port-sdr-coax-a'), { x: 300, y: 600 });
  await expect(page.getByTestId('ham-bench-conn-sdr-adp-coax')).toHaveCount(0);
  await openTab(page, 'sdr-console');
  const open = await meter(page);
  await shot('3-antenna-disconnected');
  expect(open, `jumper off: ${longLine} to ${open} dBFS`).toBeLessThan(base - 6);
  expect(open).toBeLessThan(longLine);
  // biome-ignore lint/suspicious/noConsole: figures for the result report
  console.log(`antenna-levels 99.1 MHz meter: default ${base} dBFS, 60 m feed ${longLine} dBFS, jumper off ${open} dBFS`);
});
