import { expect, type Page } from '@playwright/test';
import { dismissDialogIfPresent } from './simulation-helpers';

/** What a player does with the parts of the 3D bench: by keyboard, by mouse, and at the parts list beside the picture */

interface Bench3dHook {
  status(): string;
  walking(): boolean;
}

const hook = (page: Page): Promise<{ status: string; walking: boolean } | null> =>
  page.evaluate(() => {
    const bench = (window as unknown as { __bench3d?: Bench3dHook }).__bench3d;

    return bench ? { status: bench.status(), walking: bench.walking() } : null;
  });

/** The camera is still and everything can be clicked */
export async function still(page: Page): Promise<void> {
  await expect.poll(async () => (await hook(page))?.walking, { timeout: 30000 }).toBe(false);
}

export async function benchReady(page: Page): Promise<void> {
  await expect.poll(async () => (await hook(page))?.status, { timeout: 60000 }).toBe('ready');
  await still(page);
}

/** A part or connector, from a place in the room where it is in the picture */
export async function reach(page: Page, testId: string): Promise<void> {
  await benchReady(page);
  const part = page.getByTestId(testId);
  // A part that was just made gets its place in the picture a moment later
  const appeared = await part.waitFor({ state: 'visible', timeout: 3000 }).then(
    () => true,
    () => false
  );
  if (appeared) return;
  const spots = await page.locator('[data-testid^="ham-bench-spot-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
  for (const spot of spots) {
    const button = page.getByTestId(spot);
    if (!(await button.isVisible())) continue;
    await button.click();
    await still(page);
    if (await part.isVisible()) return;
  }
  throw new Error(`${testId} cannot be reached from any place at the bench (${spots.join(', ')})`);
}

/** Use a part or a connector by keyboard: focus it, press Enter */
export async function press(page: Page, testId: string): Promise<void> {
  await dismissDialogIfPresent(page);
  await reach(page, testId);
  await page.getByTestId(testId).focus();
  await page.keyboard.press('Enter');
}

/** A button of the panel beside the part in use, by keyboard */
export async function panelAction(page: Page, name: string): Promise<void> {
  const button = page.locator('.pv-panel').getByRole('button', { name, exact: true });
  await button.focus();
  await page.keyboard.press('Enter');
}

/** Unplug what a connection joins, or coil up a cable, from its panel */
export async function partAction(page: Page, testId: string, action: string): Promise<void> {
  await press(page, testId);
  await panelAction(page, action);
  await still(page);
  // The panel may close with the part; Escape with no panel would open the pause menu
  if (await page.locator('.pv-panel').isVisible()) await page.keyboard.press('Escape');
  await still(page);
}

/** A place on the screen where the pointer really reaches a part */
export async function pointOn(page: Page, testId: string): Promise<{ x: number; y: number }> {
  await dismissDialogIfPresent(page);
  await reach(page, testId);
  let at: { x: number; y: number } | null = null;
  await expect
    .poll(async () => {
      at = await page.getByTestId(testId).evaluate((el) => {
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

/** A real mouse drag in small steps */
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 6, { steps: 2 });
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** On the 3D bench the laptop itself starts SignalBench */
export async function openProgram(page: Page): Promise<void> {
  await dismissDialogIfPresent(page);
  if (await page.getByTestId('ham-sdr-console').isVisible()) return;
  await press(page, 'ham-bench-dev-laptop');
  await expect(page.getByTestId('ham-sdr-console')).toBeVisible();
}

/** The "Parts and cables" list beside the picture, opened */
export async function openShelf(page: Page): Promise<void> {
  const shelf = page.getByTestId('ham-build');
  if ((await shelf.getAttribute('open')) === null) await shelf.locator('summary').click();
  await expect(page.getByTestId('ham-build-undo')).toBeVisible();
}

/** The ids of the devices in the picture */
export const devicesShown = (page: Page): Promise<string[]> =>
  page.locator('[data-testid^="ham-bench-dev-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-dev') ?? ''));

/** Take a part off the shelf by keyboard; returns the new device id (the last "Put away" row the list gained) */
export async function takeOut(page: Page, partId: string): Promise<string> {
  await openShelf(page);
  const rows = (): Promise<string[]> =>
    page.locator('[data-testid^="ham-build-away-"]').evaluateAll((els) => els.map((e) => (e.getAttribute('data-testid') ?? '').replace('ham-build-away-', '')));
  const before = new Set(await rows());
  await page.getByTestId(`ham-bench-part-${partId}`).focus();
  await page.keyboard.press('Enter');
  let id = '';
  await expect
    .poll(async () => {
      id = (await rows()).find((r) => !before.has(r)) ?? '';

      return id;
    })
    .not.toBe('');
  await still(page);

  return id;
}
