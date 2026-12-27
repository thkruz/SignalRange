import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import {
  answerTechQuizzes,
  expectMissionComplete,
  openStationTab,
  openTechScenario,
  reveal,
  reviewMissionBrief,
  setFilterPreset,
  setSquelch,
  setVolume,
  submitWorksheet,
  tuneRadio,
  waitForObjectiveComplete,
} from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';
import { simAdvance } from '../utils/test-clock';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

interface Bench3dHook {
  status(): string;
  walking(): boolean;
}

const hook = (page: Page): Promise<{ status: string; walking: boolean } | null> =>
  page.evaluate(() => {
    const bench = (window as unknown as { __bench3d?: Bench3dHook }).__bench3d;

    return bench ? { status: bench.status(), walking: bench.walking() } : null;
  });

/** The bench is up in 3D, and the camera is still with everything clickable */
async function still(page: Page): Promise<void> {
  await expect.poll(async () => (await hook(page))?.walking, { timeout: 15000 }).toBe(false);
}

/** A place on a part where the pointer really reaches it */
async function pointOn(page: Page, testId: string): Promise<{ x: number; y: number }> {
  await still(page);
  const part = page.getByTestId(testId);
  await expect(part).toHaveCount(1);
  let at: { x: number; y: number } | null = null;
  await expect
    .poll(async () => {
      at = await part.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const found: { x: number; y: number; d: number }[] = [];
        for (let i = 1; i < 24; i++) {
          for (let k = 1; k < 24; k++) {
            const [x, y] = [r.x + (r.width * i) / 24, r.y + (r.height * k) / 24];
            if (document.elementFromPoint(x, y) === el) found.push({ x, y, d: Math.hypot(i - 12, k - 12) });
          }
        }

        return found.sort((a, b) => a.d - b.d)[0] ?? null;
      });

      return at;
    })
    .not.toBeNull();

  return at ?? { x: 0, y: 0 };
}

/** Press the pointer on a part. A conversation that opens just before takes the press: put it away and press again. */
async function press(page: Page, testId: string): Promise<{ x: number; y: number }> {
  for (let i = 0; i < 4; i++) {
    const at = await pointOn(page, testId);
    await page.evaluate(() => {
      const w = window as unknown as { __pressed?: string };
      w.__pressed = '';
      const note = (ev: Event): void => {
        const el = ev.target as Element;
        w.__pressed = el.closest('.dialog-overlay') ? 'conversation' : (el.getAttribute('data-testid') ?? el.tagName);
      };
      window.addEventListener('pointerdown', note, { capture: true, once: true });
    });
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    const hit = await page.evaluate(() => (window as unknown as { __pressed?: string }).__pressed);
    if (hit !== 'conversation') {
      expect(hit).toBe(testId);

      return at;
    }
    await page.mouse.up();
    await dismissDialogIfPresent(page);
  }
  throw new Error(`A conversation stays in front of ${testId}`);
}

async function click(page: Page, testId: string): Promise<void> {
  await press(page, testId);
  await page.mouse.up();
}

const panel = (page: Page, name: string | RegExp) => page.locator('.pv-panel').getByRole('button', { name });

test('ham-tech-s01 is played to the end on the 3D bench', async ({ page, missionControlPage: mc }, info) => {
  test.setTimeout(240000);
  const picture = async (name: string): Promise<void> => {
    await still(page);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
  };
  const step = async (title: string, quizzes = 0): Promise<void> => {
    const exit = page.locator('.immersive-view[open] .immersive-leave');
    if (await exit.isVisible()) await exit.click();
    if (quizzes > 0) await answerTechQuizzes(page, quizzes);
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(mc, title);
  };

  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  await expect.poll(async () => (await hook(page))?.status, { timeout: 60000 }).not.toMatch(/loading|idle/u);
  test.skip((await hook(page))?.status === 'failed', 'This machine has no 3D hardware');
  await expect(page.locator('[data-bench="3d"] canvas')).toBeVisible();
  await picture('01-bench');

  // Say what each part does, in its close look
  for (const [id, part, job] of [
    ['sdr-ant', 'Antenna', 'Captures the radio wave'],
    ['sdr-coax', 'Coax jumper', 'Carries the signal to the receiver'],
    ['sdr-adapter', 'SMA adapter', 'Changes the connector style'],
    ['sdr', 'USB SDR', 'Turns radio signals into data'],
  ]) {
    await click(page, `ham-bench-dev-${id}`);
    await panel(page, `${part}: ${job}`).click();
    await expect(panel(page, `${part}: ${job}`)).toHaveAttribute('aria-pressed', 'true');
    if (id === 'sdr') await picture('02-close-look');
    await still(page);
    await page.keyboard.press('Escape');
  }
  // The laptop opens its program on a click; its jobs are in its menu
  const laptop = await pointOn(page, 'ham-bench-dev-laptop');
  await page.mouse.click(laptop.x, laptop.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'More' }).click();
  await page
    .getByRole('menuitem', { name: 'Laptop: Shows the waterfall and plays the audio' })
    .or(page.getByRole('menuitemradio', { name: 'Laptop: Shows the waterfall and plays the audio' }))
    .click();
  await (await reveal(page, 'ham-ws-s01-trace-submit')).click();
  await expect(page.getByTestId('ham-ws-s01-trace-status')).toContainText('correct');
  await page.locator('.immersive-view[open] .immersive-leave').last().click();

  // A connector that does not fit is refused by name, and the plug stays in the hand
  await click(page, 'ham-bench-conn-sdr-feed');
  await panel(page, 'Unplug').click();
  await page.keyboard.press('Escape');
  await click(page, 'ham-port-sdr-usb');
  await expect(page.getByTestId('ham-port-laptop-usb1')).toHaveAttribute('data-fit', 'yes');
  await click(page, 'ham-port-sdr-ant-in');
  await expect(page.getByTestId('ham-station-feedback')).toContainText(
    'The USB-A plug of the USB SDR receiver does not fit the UHF jack (SO-239) of the Simple vertical antenna. They are different kinds of connector.'
  );
  await picture('03-refused');
  await expect(page.getByTestId('ham-port-sdr-usb')).toHaveAttribute('data-held', '');
  await click(page, 'ham-port-laptop-usb1');
  await simAdvance(page, 1000);
  // The quiz prompt makes Riley's note taller, which moves the bench down
  await expect(page.getByRole('button', { name: 'Take the quiz' })).toBeVisible();
  await picture('04-plugged-in');
  // The loose end of the cable lies on the bench; put it back
  await click(page, 'ham-port-sdr-coax-b');
  await click(page, 'ham-port-sdr-ant-in');
  await expect(page.getByTestId('ham-bench-conn-sdr-coax-b-sdr-ant-in')).toHaveCount(1);
  await step('Trace the Receive Path', 2);
  await page.getByTestId('ham-bench-dev-laptop').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ham-install-driver')).toBeDisabled();
  await page.getByTestId('ham-usb-keyboard').click();
  await page.getByTestId('ham-install-driver').click();
  await expect(page.getByText(/already works/u)).toBeVisible();
  await page.getByTestId('ham-usb-warning').click();
  await page.screenshot({ path: test.info().outputPath('usb-driver.png') });
  await page.getByTestId('ham-install-driver').click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByText('USB SDR receiver connected')).toBeVisible();
  await expect(page.getByTestId('ham-usb-warning')).toContainText('USB SDR receiver');
  await page.screenshot({ path: test.info().outputPath('usb-ready.png') });
  await step('Identify the Receiver');

  // Look at the antenna plug, pull the receiver out, tighten, and plug it in again, with the keyboard
  await click(page, 'ham-bench-conn-sdr-sma');
  await expect(page.locator('.pv-panel-state')).toContainText('finger-loose');
  await picture('05-loose-plug');
  await page.keyboard.press('Escape');
  await still(page);
  await page.getByTestId('ham-bench-conn-sdr-usb-laptop-usb1').focus();
  await page.keyboard.press('Enter');
  await still(page);
  await panel(page, 'Unplug').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await still(page);
  await page.getByTestId('ham-bench-conn-sdr-sma').focus();
  await page.keyboard.press('Enter');
  await still(page);
  await panel(page, 'Tighten').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await still(page);
  await page.getByTestId('ham-port-sdr-usb').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-held]')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ham-port-sdr-usb')).toHaveAttribute('data-held', '');
  await still(page);
  await page.getByTestId('ham-port-laptop-usb1').focus();
  await page.keyboard.press('Enter');
  await step('Inspect the Antenna Plug');

  // Drag the antenna: its cable follows
  const bench = page.getByTestId('ham-bench-scene');
  const antenna = await press(page, 'ham-bench-dev-sdr-ant');
  const steps: number[] = [];
  for (let i = 1; i <= 25; i++) {
    await page.mouse.move(antenna.x - i * 7, antenna.y + i * 3);
    if (i > 2) steps.push(Number(await bench.getAttribute('data-route-ms')));
  }
  await expect(bench).toHaveClass(/is-moving-part/u);
  await picture('06-dragging');
  await page.mouse.up();
  steps.sort((a, b) => a - b);
  const median = steps[Math.floor(steps.length / 2)];
  console.log(`re-route while dragging: median ${median} ms, slowest ${steps.at(-1)} ms`);
  expect(median).toBeGreaterThan(0);
  expect(median).toBeLessThan(15);
  const dropped = await pointOn(page, 'ham-bench-dev-sdr-ant');
  expect(Math.hypot(dropped.x - antenna.x, dropped.y - antenna.y)).toBeGreaterThan(80);
  await picture('07-dragged');

  // A click on the laptop starts the receiver program
  const program = async (): Promise<void> => {
    await dismissDialogIfPresent(page);
    await click(page, 'ham-bench-dev-laptop');
    await expect(page.getByTestId('ham-sdr-console')).toBeVisible();
  };
  await program();
  await tuneRadio(page, 'sdr', 146.55);
  await setFilterPreset(page, 'sdr', 15000);
  await step('Find the Training Signal');
  await program();
  await setVolume(page, 'sdr', 10);
  await simAdvance(page, 3000);
  await setSquelch(page, 'sdr', 0);
  await step('Open the Audio Path', 3);
  await program();
  await setFilterPreset(page, 'sdr', 6000);
  await simAdvance(page, 3000);
  await setFilterPreset(page, 'sdr', 15000);
  await step('Compare the Filter Settings', 3);
  await submitWorksheet(page, 's01-message', { text: "Saturday's antenna workshop begins at nine thirty" });
  await answerTechQuizzes(page, 2);
  await expectMissionComplete(page);
  expect((await hook(page))?.status).toBe('ready');
});
