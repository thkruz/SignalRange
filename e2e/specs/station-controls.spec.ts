import { expect, type Locator, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, dismissDialogIfPresent, waitForQuizToAppear } from '../utils/simulation-helpers';

/**
 * The controls of the rooms: a question lies clear of the unit at every size and zoom of the window, it folds and opens,
 * and a gamepad or the keyboard alone gets through. Zoom of the browser is the same as a smaller window with more
 * pixels, so 125% and 150% are the window sizes they leave. SR_SHOTS=<folder> keeps the pictures.
 */
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1920, height: 1080 } });
test.setTimeout(400_000);

const SHOTS = process.env.SR_SHOTS;
const SIZES = [
  [1920, 1080],
  [1366, 768],
  [1280, 720],
  [1024, 576],
  [853, 480],
] as const;
const PAD = { a: 0, b: 1, x: 2, y: 3, down: 13, right: 15 } as const;

const room = (page: Page): Locator => page.locator('.station-room');
const button = (page: Page, name: string): Locator => room(page).getByRole('button', { name, exact: true }).and(page.locator('.station-room-spot'));
const quiz = (page: Page): Locator => page.locator('#quiz-modal');

async function go(page: Page, name: string): Promise<void> {
  if (!(await button(page, name).isVisible())) await button(page, 'All places').click();
  await button(page, name).click();
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** One press of a button of the pretended gamepad, long enough for a slow frame */
async function press(page: Page, index: number): Promise<void> {
  const hold = (isDown: boolean) =>
    page.evaluate(([i, down]) => (window as unknown as { padHold: (i: number, down: boolean) => void }).padHold(i as number, down as boolean), [index, isDown] as const);
  await hold(true);
  await page.waitForTimeout(250);
  await hold(false);
  await page.waitForTimeout(250);
}

/** The place of the focus, and whether the player can see it */
async function focused(page: Page): Promise<{ text: string; isSeen: boolean; ring: string }> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const { left, top, right, bottom } = el.getBoundingClientRect();
    const isInside = left >= -1 && top >= -1 && right <= innerWidth + 1 && bottom <= innerHeight + 1;
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return { text: el.textContent?.trim().slice(0, 60) ?? '', isSeen: isInside && !!hit && (el.contains(hit) || hit.contains(el)), ring: getComputedStyle(el).outlineStyle };
  });
}

test('the controls of the rooms, with every device', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: 'Test pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 };
    const state = { isIn: false };
    Object.assign(window, {
      padConnect: () => {
        state.isIn = true;
        window.dispatchEvent(new Event('gamepadconnected'));
      },
      padHold: (i: number, isDown: boolean) => {
        buttons[i].pressed = isDown;
      },
    });
    navigator.getGamepads = () => (state.isIn ? [pad] : []) as unknown as ReturnType<Navigator['getGamepads']>;
  });
  const mission = new MissionControlPage(page);
  await mission.gotoScenario('nats', 'nats-scenario1');
  await page.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true }).click({ timeout: 90_000 });
  await expect(room(page)).toHaveAttribute('data-seat', 'standing', { timeout: 60_000 });

  // The brief beside the room
  await room(page).getByRole('button', { name: 'Mission brief' }).click();
  const brief = page.locator('#draggable-html-box-mission-brief');
  await expect(brief).toBeVisible();
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(1200);
    const dock = (await room(page).locator('.station-room-dock').boundingBox())!;
    const box = (await brief.boundingBox())!;
    expect(box.y, `the brief at ${width}`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(dock.y + 1);
    await shot(page, `brief-${width}`);
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await mission.closeMissionBrief();
  await waitForQuizToAppear(page);
  await answerQuizByText(page, "Yes, I've read the mission brief and I'm ready to proceed.");

  // At the computer, up to the question that is asked at the unit
  await go(page, 'Sit down at the computer');
  await expect(room(page)).toHaveAttribute('data-seat', 'seated', { timeout: 20_000 });
  await mission.selectGroundStation('VT-01');
  await mission.selectTab('gps-timing');
  await waitForQuizToAppear(page);
  await answerQuizByText(page, 'Locked (green) - stable frequency reference');
  await dismissDialogIfPresent(page);

  // From here on with the gamepad: stand up, to rack 1, to the unit
  await page.evaluate(() => (window as unknown as { padConnect: () => void }).padConnect());
  await page.waitForTimeout(300);
  await press(page, PAD.y);
  await expect(room(page)).toHaveAttribute('data-seat', 'standing', { timeout: 20_000 });
  await page.waitForTimeout(3000);
  await go(page, 'Rack 1');
  await page.waitForTimeout(3000);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(1200);
    // Nothing a finger needs is smaller than 44 px
    const small = await room(page)
      .locator('.station-room-dock :is(button, select):visible')
      .evaluateAll((els) => els.filter((el) => Math.min(el.clientWidth, el.getBoundingClientRect().height) < 43.5).map((el) => el.textContent));
    expect(small, `at ${width}`).toEqual([]);
    await shot(page, `rack-${width}`);
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await press(page, PAD.down);
  await press(page, PAD.down);
  await expect(room(page).locator('.station-room-hints')).toContainText('LB RB');
  expect((await focused(page)).isSeen).toBe(true);
  await shot(page, 'pad-focus');
  await button(page, 'GPSDO A').focus();
  await press(page, PAD.a);
  await expect(room(page)).toHaveAttribute('data-spot', 'gpsdo');
  await waitForQuizToAppear(page);
  await page.waitForTimeout(1500);
  const answers = await quiz(page).locator('.quiz-option-btn').allInnerTexts();

  const unitBottom = async (): Promise<number> =>
    page.evaluate(() => {
      // GPSDO A: 44 mm high, seen from 0.29 m or less with a field of 54 degrees, looked at in the middle
      const picture = document.querySelector('.station-room > canvas') as HTMLElement;
      return picture.clientHeight * (0.5 + 0.022 / 0.28 / (2 * Math.tan((27 * Math.PI) / 180)));
    });
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(1500);
    const open = (await quiz(page).boundingBox())!;
    expect(open.y, `the question at ${width}`).toBeGreaterThanOrEqual(await unitBottom());
    expect(open.y + open.height).toBeLessThanOrEqual(height);
    // Fold and Close are both there to press
    await quiz(page).getByRole('button', { name: 'Fold', exact: true }).click({ trial: true });
    await quiz(page).locator('#quiz-modal-close').click({ trial: true });
    // The last answer can be reached
    await quiz(page).locator('.quiz-option-btn').last().scrollIntoViewIfNeeded();
    await expect(quiz(page).locator('.quiz-option-btn').last()).toBeInViewport();
    await quiz(page)
      .locator('.draggable-box__content')
      .evaluate((el) => el.scrollTo(0, 0));
    await quiz(page).evaluate((el) => el.focus());
    await press(page, PAD.down);
    const now = await focused(page);
    expect(now.isSeen, `${now.text} at ${width}`).toBe(true);
    expect(now.ring).not.toBe('none');
    await shot(page, `question-${width}`);
    await press(page, PAD.b);
    await expect(quiz(page)).toHaveClass(/is-folded/u);
    expect((await quiz(page).boundingBox())!.height).toBeLessThan(50);
    await expect(button(page, 'Step back')).toBeVisible();
    expect((await focused(page)).isSeen).toBe(true);
    await shot(page, `folded-${width}`);
    await press(page, PAD.x);
    await expect(quiz(page)).not.toHaveClass(/is-folded/u);
    expect(await quiz(page).locator('.quiz-option-btn').allInnerTexts()).toEqual(answers);
  }

  // The keyboard alone: fold, step back, forward again with Tab and Enter
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.keyboard.press('Escape');
  await expect(quiz(page)).toHaveClass(/is-folded/u);
  await expect(room(page).locator('.station-room-hints')).toContainText('Esc');
  await page.keyboard.press('Escape');
  await expect(room(page)).toHaveAttribute('data-spot', 'racks');
  for (let i = 0; i < 20 && !(await focused(page)).text.startsWith('GPSDO A'); i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(room(page)).toHaveAttribute('data-spot', 'gpsdo');
  await page.waitForTimeout(2500);
  await page.keyboard.press('f');
  await expect(quiz(page)).not.toHaveClass(/is-folded/u);
  await page.keyboard.press('ArrowDown');
  await shot(page, 'keys-question');
  await page.keyboard.press('Escape');

  // The checklist at the unit, then a cable at the rack
  await room(page).getByRole('button', { name: 'Checklist' }).click();
  await page.waitForTimeout(1500);
  await shot(page, 'unit-checklist');
  const list = page.locator('#draggable-html-box-checklist');
  await expect(list).toBeVisible();
  expect((await list.boundingBox())!.y).toBeGreaterThanOrEqual(await unitBottom());
  await press(page, PAD.b);
  await expect(list).toBeHidden();
  await press(page, PAD.b);
  await expect(room(page)).toHaveAttribute('data-spot', 'racks');
  await page.waitForTimeout(2500);
  await room(page).locator('select').focus();
  await press(page, PAD.a);
  await press(page, PAD.down);
  await expect(room(page).locator('.station-room-cable')).toBeVisible();
  await shot(page, 'pad-cable');
  await press(page, PAD.a);
  await press(page, PAD.b);
  await expect(room(page).locator('.station-room-cable')).toBeHidden();
  await press(page, PAD.y);
  await expect(room(page)).toHaveAttribute('data-seat', 'seated', { timeout: 20_000 });
});
