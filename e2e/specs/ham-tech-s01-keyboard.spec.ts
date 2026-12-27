import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { quizAnswer } from '../utils/ham-tech-helpers';
import { Keys } from '../utils/keyboard';
import { advanceUntil, simAdvance } from '../utils/test-clock';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/**
 * Campaign 3 S1 "The First Signal" on the 3D bench, with the keyboard alone: everything is reached with Tab.
 */
interface Hooks {
  __bench3d?: { status(): string; walking(): boolean };
  debugObjective?: (id: string) => { isCompleted?: boolean } | undefined;
}

const bench = (page: Page): Promise<{ status: string; walking: boolean } | null> =>
  page.evaluate(() => {
    const b = (window as unknown as Hooks).__bench3d;

    return b ? { status: b.status(), walking: b.walking() } : null;
  });

test('ham-tech-s01 is played to the end with the keyboard only', async ({ page }, info) => {
  test.setTimeout(300000);
  const keys = new Keys(page);
  const id = (testId: string): Locator => page.getByTestId(testId);
  const still = (): Promise<void> => expect.poll(async () => (await bench(page))?.walking, { timeout: 15000 }).toBe(false);
  const picture = (name: string): Promise<Buffer> => page.screenshot({ path: info.outputPath(`${name}.png`) });
  const panel = (name: string): Locator => page.locator('.pv-panel').getByRole('button', { name });
  const held = page.locator('.immersive-view[open]');

  /** Enter on a thing on the bench */
  const use = async (testId: string): Promise<void> => {
    await keys.listen();
    await still();
    await keys.press(id(testId), testId);
    await still();
  };
  /** Lean over a thing, press a button beside it, and step back */
  const work = async (testId: string, button: string): Promise<void> => {
    await use(testId);
    await keys.press(panel(button), `${button} of ${testId}`);
    await simAdvance(page, 300);
    if (await page.locator('.pv-panel').isVisible()) await page.keyboard.press('Escape');
    await still();
  };
  const putDown = async (): Promise<void> => {
    for (let i = 0; i < 4 && (await held.count()) > 0; i++) await page.keyboard.press('Escape');
    await expect(held).toHaveCount(0);
  };
  const logbook = async (leaf: string): Promise<void> => {
    await putDown();
    await keys.listen();
    await keys.press(page.locator('[data-field-kit="logbook"]'), 'the logbook');
    await expect(held).toBeVisible();
    await keys.press(page.locator(`.field-kit-sheets ${leaf}`), `the page ${leaf}`);
  };
  const quizzes = async (count: number): Promise<void> => {
    await putDown();
    for (let i = 0; i < count; i++) {
      await keys.listen();
      const open = page.locator('.pending-quiz-indicator__open-btn');
      await advanceUntil(page, () => open.isVisible(), { maxMs: 30000, message: 'a question waits' });
      await keys.press(open, 'Open Quiz');
      await expect(page.locator('#quiz-question')).toBeVisible();
      const { answer } = await quizAnswer(page);
      await keys.press(page.locator('.quiz-option-btn', { hasText: answer }).first(), 'the answer');
      await expect(page.locator('#quiz-continue-btn')).toBeVisible();
      await keys.press(page.locator('#quiz-continue-btn'), 'Continue');
    }
  };
  const done = async (objective: string): Promise<void> => {
    await advanceUntil(page, () => page.evaluate((o) => (window as unknown as Hooks).debugObjective?.(o)?.isCompleted === true, objective), {
      maxMs: 45000,
      message: `${objective} is done`,
    });
  };
  const program = async (): Promise<void> => {
    await putDown();
    await use('ham-bench-dev-laptop');
    await expect(id('ham-sdr-console')).toBeVisible();
  };
  const slide = async (testId: string, value: number): Promise<void> => {
    await keys.to(id(testId), testId);
    for (let i = 0; i < 40; i++) {
      const now = Number(await id(testId).inputValue());
      if (now === value) return;
      await page.keyboard.press(now < value ? 'ArrowRight' : 'ArrowLeft');
    }
    throw new Error(`${testId} stays at ${await id(testId).inputValue()}`);
  };

  await keys.watchPointer();
  await page.goto('/campaigns/ham-sdr/scenarios/ham-tech-s01');
  const start = page.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true });
  await expect(start).toBeVisible({ timeout: 60000 });
  await keys.press(start, 'Start');
  await expect.poll(async () => (await bench(page))?.status, { timeout: 60000 }).not.toMatch(/loading|idle/u);
  test.skip((await bench(page))?.status === 'failed', 'This machine has no 3D hardware');
  await simAdvance(page, 2000);

  await test.step('read the brief', async () => {
    await logbook('[data-field-mission="brief"]');
    await simAdvance(page, 1000);
    await picture('01-brief');
    // The brief stays open beside the bench until it is closed
    await expect(page.locator('#draggable-html-box-mission-brief')).toBeVisible();
    await keys.press(page.locator('#draggable-html-box-mission-brief-close'), 'Close of the brief');
    await expect(page.locator('#draggable-html-box-mission-brief')).toBeHidden();
  });

  await test.step('trace the receive path', async () => {
    for (const [part, job] of [
      ['sdr-ant', 'Antenna: Captures the radio wave'],
      ['sdr-coax', 'Coax jumper: Carries the signal to the receiver'],
      ['sdr-adapter', 'SMA adapter: Changes the connector style'],
      ['sdr', 'USB SDR: Turns radio signals into data'],
    ]) {
      await use(`ham-bench-dev-${part}`);
      await keys.press(panel(job), job);
      await expect(panel(job)).toHaveAttribute('aria-pressed', 'true');
      if (part === 'sdr') await picture('02-close-look');
      await page.keyboard.press('Escape');
      await still();
    }
    // Enter on the laptop starts its program; its menu has the rest
    await keys.to(id('ham-bench-dev-laptop'), 'the laptop');
    await page.keyboard.press('Shift+F10');
    const item = (name: string): Locator => page.locator('.pp-menu-item', { hasText: name });
    await keys.arrowTo(item('More'), 'More');
    await page.keyboard.press('Enter');
    await keys.arrowTo(item('Shows the waterfall and plays the audio'), 'the job of the laptop');
    await picture('03-menu');
    await page.keyboard.press('Enter');
    await logbook('[data-field-object="ham-worksheets"]');
    await keys.press(id('ham-ws-s01-trace-submit'), 'Check');
    await expect(id('ham-ws-s01-trace-status')).toContainText('correct');
    await putDown();

    await use('ham-port-sdr-usb');
    await expect(id('ham-port-sdr-usb')).toHaveAttribute('data-held', '');
    await picture('04-plug-in-hand');
    await use('ham-port-laptop-usb1');
    await quizzes(2);
    await done('trace-receive-path');
  });

  await test.step('identify the receiver', async () => {
    await program();
    await keys.press(id('ham-usb-warning'), 'the new receiver');
    await keys.press(id('ham-install-driver'), 'install receiver driver');
    await expect(id('ham-usb-warning')).toContainText('USB SDR receiver');
    await putDown();
    await done('install-receiver-driver');
  });
  await test.step('inspect the antenna plug', async () => {
    await use('ham-bench-conn-sdr-sma');
    await expect(page.locator('.pv-panel-state')).toContainText('finger-loose');
    await page.keyboard.press('Escape');
    await work('ham-bench-conn-sdr-usb-laptop-usb1', 'Unplug');
    await work('ham-bench-conn-sdr-sma', 'Tighten');
    await use('ham-port-sdr-usb');
    await use('ham-port-laptop-usb1');
    await done('inspect-antenna-plug');
  });

  await test.step('find the training signal', async () => {
    await program();
    await keys.type(id('ham-sdr-sdr-freq-input'), '146.55', 'the frequency');
    await page.keyboard.press('Enter');
    await keys.press(id('ham-sdr-sdr-bw-15000'), 'the 15 kHz filter');
    await picture('05-program');
    await done('find-training-signal');
  });

  await test.step('open the audio path', async () => {
    await putDown();
    await program();
    await slide('ham-sdr-sdr-volume', 10);
    await simAdvance(page, 3000);
    await slide('ham-sdr-sdr-squelch', 0);
    await quizzes(3);
    await done('open-audio-path');
  });

  await test.step('compare the filters', async () => {
    await program();
    await keys.press(id('ham-sdr-sdr-bw-6000'), 'the 6 kHz filter');
    await simAdvance(page, 3000);
    await keys.press(id('ham-sdr-sdr-bw-15000'), 'the 15 kHz filter');
    await quizzes(3);
    await done('compare-filter-settings');
  });

  await test.step('write the message down', async () => {
    await logbook('[data-field-object="ham-worksheets"]');
    await keys.pick(id('ham-ws-s01-message-text'), "Saturday's antenna workshop begins at nine thirty", 'the message');
    await keys.press(id('ham-ws-s01-message-submit'), 'Check');
    await quizzes(2);
    const complete = page.locator('#level-complete-modal');
    await advanceUntil(page, () => complete.isVisible(), { maxMs: 45000, message: 'Mission Complete' });
    await expect(complete.locator('.complete-modal__title')).toContainText('Mission Complete');
    await keys.to(complete.getByRole('button').first(), 'a button of the results');
    await picture('06-complete');
  });
  expect((await bench(page))?.status).toBe('ready');
  await keys.expectNoPointer();
});
