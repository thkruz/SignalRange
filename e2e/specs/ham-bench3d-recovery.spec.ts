import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { openStationTab, openTechScenario, reviewMissionBrief, tuneRadio } from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';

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

/** Open the first mission at its bench, in 3D unless loading is made to fail */
async function openBench(page: Page, mc: Parameters<typeof openStationTab>[1]): Promise<void> {
  await openTechScenario(page, mc, 'ham-tech-s01');
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  await expect.poll(async () => (await hook(page))?.status, { timeout: 60000 }).not.toMatch(/loading|idle/u);
}

async function up(page: Page): Promise<void> {
  await expect.poll(async () => (await hook(page))?.status, { timeout: 60000 }).toBe('ready');
  await expect(page.locator('[data-bench="3d"] canvas')).toBeVisible();
  await dismissDialogIfPresent(page);
  await still(page);
}

const boxOf = async (page: Page, testId: string): Promise<{ x: number; y: number; width: number; height: number }> => {
  await still(page);

  return (await page.getByTestId(testId).boundingBox())!;
};

test('a failed first load is offered again and then comes up', async ({ page, missionControlPage: mc }, info) => {
  test.setTimeout(240000);
  let failed = 0;
  await page.route('**/shack-room.glb', (route) => (failed++ === 0 ? route.abort() : route.fallback()));
  await openBench(page, mc);
  test.skip(failed === 0, 'This machine has no 3D hardware');
  const retry = page.getByTestId('ham-bench3d-retry');
  await expect(retry).toBeVisible();
  await dismissDialogIfPresent(page);
  await page.screenshot({ path: info.outputPath('retry.png') });
  await retry.click();
  await up(page);
  await expect(retry).toHaveCount(0);
});

test('the bench keeps its parts, its place on the page and a clear view while it is used', async ({ page, missionControlPage: mc }, info) => {
  test.setTimeout(240000);
  await openBench(page, mc);
  test.skip((await hook(page))?.status === 'failed', 'This machine has no 3D hardware');
  await up(page);
  const picture = async (name: string): Promise<void> => {
    await still(page);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
  };
  const bench = page.getByTestId('ham-bench-scene');

  // A longer note from Riley lies over the room
  const before = (await bench.boundingBox())!;
  const noteGrew = await page.locator('.ham-station-tab > .ham-hint-strip').evaluate((el) => {
    const was = el.getBoundingClientRect().height;
    el.append(Object.assign(document.createElement('p'), { textContent: 'A longer note. '.repeat(60) }));
    const grew = el.getBoundingClientRect().height - was;
    el.lastElementChild!.remove();
    el.append(Object.assign(document.createElement('p'), { textContent: 'A longer note. '.repeat(60), className: 'e2e-note' }));

    return grew;
  });
  const after = (await bench.boundingBox())!;
  await page.locator('.e2e-note').evaluate((el) => el.remove());
  console.log(`MEASURE note grew ${noteGrew} px; bench ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  expect(noteGrew).toBeGreaterThan(0);
  expect(after).toEqual(before);
  await picture('bench');

  // A canceled drag puts the part back
  const home = await boxOf(page, 'ham-bench-dev-sdr-ant');
  const at = await press(page, 'ham-bench-dev-sdr-ant');
  await page.mouse.move(at.x - 150, at.y + 40, { steps: 10 });
  await expect(bench).toHaveClass(/is-moving-part/u);
  await bench.evaluate((el) => el.releasePointerCapture(1));
  await expect(bench).not.toHaveClass(/is-moving-part/u);
  await page.mouse.up();
  const back = await boxOf(page, 'ham-bench-dev-sdr-ant');
  console.log(`MEASURE canceled drag: antenna x ${home.x} -> ${back.x}`);
  expect(Math.abs(back.x - home.x)).toBeLessThan(2);

  // Arrow keys keep the keyboard on the part from press to press
  const antenna = page.getByTestId('ham-bench-dev-sdr-ant');
  await antenna.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  await expect(antenna).toBeFocused();
  const nudged = await boxOf(page, 'ham-bench-dev-sdr-ant');
  console.log(`MEASURE six arrow presses: antenna x ${back.x} -> ${nudged.x}`);
  expect(back.x - nudged.x).toBeGreaterThan(20);

  // The tag and the hint go while the camera travels
  const spots = await page.locator('.ham-bench3d-spots button').evaluateAll((all) => all.map((b) => (b as HTMLElement).dataset.spot!));
  const home3d = await page.locator('.ham-bench3d-spots button[aria-pressed="true"]').getAttribute('data-spot');
  for (const spot of spots.filter((s) => s !== home3d)) {
    const over = await pointOn(page, 'ham-bench-dev-sdr-ant');
    await page.mouse.move(over.x, over.y);
    await expect(page.locator('.pv-tag')).toBeVisible();
    const seen = await page.evaluate(
      (s) =>
        new Promise<{ walkingFrames: number; tagWhileWalking: number; hintWhileWalking: number }>((done) => {
          const sum = { walkingFrames: 0, tagWhileWalking: 0, hintWhileWalking: 0 };
          let frames = 0;
          const look = (): void => {
            if ((window as unknown as { __bench3d: { stage(): { isWalking(): boolean } } }).__bench3d.stage().isWalking()) {
              sum.walkingFrames++;
              if ((document.querySelector('.pv-tag') as HTMLElement).checkVisibility()) sum.tagWhileWalking++;
              sum.hintWhileWalking += document.querySelectorAll('.pp-menu-hint').length;
            }
            if (++frames < 120) requestAnimationFrame(look);
            else done(sum);
          };
          document.querySelector<HTMLElement>(`.ham-bench3d-spots button[data-spot="${s}"]`)!.click();
          look();
        }),
      spot
    );
    console.log(`MEASURE to ${spot}: ${JSON.stringify(seen)}`);
    expect(seen.tagWhileWalking + seen.hintWhileWalking).toBe(0);
    await still(page);
    await page.mouse.move(5, 5);
    await picture(`spot-${spot}`);
    await page.keyboard.press('Escape');
    await still(page);
    await expect(page.locator(`.ham-bench3d-spots button[data-spot="${home3d}"]`)).toHaveAttribute('aria-pressed', 'true');
    console.log(`MEASURE Escape from ${spot}: back at ${home3d}`);
  }

  // A loose cable end dragged to a jack it does not fit
  await click(page, 'ham-bench-conn-sdr-feed');
  await panel(page, 'Unplug').click();
  await page.keyboard.press('Escape');
  await still(page);
  const ports = await page.locator('[data-testid^="ham-port-"]').evaluateAll((all) => all.map((e) => e.getAttribute('data-testid')!));
  console.log(`MEASURE free ports: ${ports.join(' ')}`);
  const wrong = ports.find((p) => p.startsWith('ham-port-laptop'))!;
  const to = await pointOn(page, wrong);
  await press(page, 'ham-port-sdr-coax-b');
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  const feedback = page.getByTestId('ham-station-feedback');
  await expect(feedback).toContainText('does not fit');
  console.log(`MEASURE refusal on ${wrong}: ${await feedback.innerText()}`);
  await expect(page.getByTestId('ham-bench-conn-sdr-coax-b-sdr-ant-in')).toHaveCount(0);
  await picture('refused-end');

  // The laptop on the bench shows the running receiver
  await expect(bench).toHaveAttribute('data-screen', 'no-receiver');
  await page.screenshot({ path: info.outputPath('screen-none.png'), clip: (await page.getByTestId('ham-bench-dev-laptop').boundingBox())! });
  await click(page, 'ham-port-sdr-usb');
  await click(page, 'ham-port-laptop-usb1');
  await dismissDialogIfPresent(page);
  await expect(bench).toHaveAttribute('data-screen', /idle|live/u);
  console.log(`MEASURE screen once plugged in: ${await bench.getAttribute('data-screen')}`);
  // The antenna back on the cable, so there is something to hear
  await click(page, 'ham-port-sdr-coax-b');
  await click(page, 'ham-port-sdr-ant-in');
  await expect(page.getByTestId('ham-bench-conn-sdr-coax-b-sdr-ant-in')).toHaveCount(1);
  await dismissDialogIfPresent(page);
  await click(page, 'ham-bench-dev-laptop');
  await expect(page.getByTestId('ham-sdr-console')).toBeVisible();
  // A new receiver needs its driver before SignalBench can use it
  await page.getByTestId('ham-usb-warning').click();
  await page.getByTestId('ham-install-driver').click();
  await expect(page.getByText('USB SDR receiver connected')).toBeVisible();
  await page.getByTestId('ham-console-bench').click();
  await tuneRadio(page, 'sdr', 146.55);
  await openStationTab(page, mc);
  await up(page);
  await expect(bench).toHaveAttribute('data-screen', 'live');
  await page.waitForTimeout(6000);
  await picture('screen-live');
  const laptop = (await page.getByTestId('ham-bench-dev-laptop').boundingBox())!;
  await page.screenshot({ path: info.outputPath('screen-crop.png'), clip: laptop });
});
