import type { Page } from '@playwright/test';

/**
 * The campaign clock drives the same fixed steps as the render loop, including RF,
 * objectives and sim timers. Paints and Playwright actionability checks are still
 * native. Don't apply this to live audio, browser timing or display-rate tests.
 */
const campaigns = new WeakSet<Page>();
const EPSILON_MS = 1e-6;

type CampaignWindow = Window & {
  __SR_MANUAL_CLOCK__?: boolean;
  SR_E2E_FAST_UI?: boolean;
  __srTest?: { advance(ms: number): Promise<number>; steppedMs(): number; canAdvance(): boolean; manualClock: boolean; playSkip(): void };
};

/** Call before navigation, including pages created manually in beforeAll. */
export async function installCampaignClock(page: Page): Promise<void> {
  if (campaigns.has(page)) return;
  await page.addInitScript((manual) => {
    const w = window as CampaignWindow;
    w.SR_E2E_FAST_UI = true;
    w.__SR_MANUAL_CLOCK__ = manual;
    if (!manual) return;
    // The quiz opener normally slides into position over 300 ms. Keep its
    // real visibility, pointer handling and final position for actual clicks.
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        const style = document.createElement('style');
        style.textContent = '.pending-quiz-indicator, .pending-quiz-indicator__open-btn { transition: none !important; }';
        document.head.appendChild(style);
      },
      { once: true }
    );
    // UI adapters throttle on Date.now(). Give them credit for stepped time too.
    // Keep performance.now() real for worker deadlines and the burst watchdog.
    const start = Date.now();
    Date.now = () => start + Math.floor(w.__srTest?.steppedMs() ?? 0);
  }, burstWanted());
  campaigns.add(page);
}

/** Explicit diagnostic baseline only. A missing test hook must fail a fast run. */
export function burstWanted(): boolean {
  return process.env.SR_E2E_BURST !== '0';
}

export async function steppedMs(page: Page): Promise<number> {
  return page.evaluate(() => (window as CampaignWindow).__srTest!.steppedMs());
}

/** Boot involves real asynchronous work. Never substitute elapsed time for readiness. */
export async function waitForClock(page: Page): Promise<void> {
  if (!burstWanted()) return;
  await page.waitForFunction(
    (manual) => {
      const hook = (window as CampaignWindow).__srTest;
      if (!hook?.canAdvance || (manual && !hook.manualClock)) throw new Error('Campaign clock unavailable. Rebuild the development E2E bundle.');
      return hook.canAdvance();
    },
    campaigns.has(page),
    { timeout: 30000 }
  );
}

/** Only after a player clicked Skip. Preserve every progress event and the final clock checks. */
export async function playSkip(page: Page): Promise<void> {
  if (burstWanted()) await page.evaluate(() => (window as CampaignWindow).__srTest!.playSkip());
  await page.locator('#time-skip-overlay').waitFor({ state: 'hidden', timeout: 20000 });
}

/** A layout boundary for checks that depend on a paint, independent of simulated time. */
export async function nextPaint(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function advanceSlice(page: Page, ms: number): Promise<number> {
  if (!burstWanted()) {
    await page.waitForTimeout(ms);
    return ms;
  }
  const advanced = await page.evaluate(async (amount) => {
    const hook = (window as CampaignWindow).__srTest;
    if (!hook?.advance) throw new Error('Missing __srTest.advance: rebuild the development E2E bundle');
    return hook.advance(amount);
  }, ms);
  if (!Number.isFinite(advanced) || advanced <= 0) {
    throw new Error(`Simulation did not advance (${advanced} of ${ms} ms). Check scene readiness, visibility and menu state.`);
  }
  return advanced;
}

/** Consume the entire interval in real simulation steps. An engine wall cap is
 * a yield, never permission to sleep away the rest of an observation window. */
export async function simAdvance(page: Page, ms: number): Promise<void> {
  if (!Number.isFinite(ms) || ms < 0) throw new RangeError(`Invalid simulation interval: ${ms}`);
  let left = ms;
  while (left > EPSILON_MS) left -= await advanceSlice(page, left);
}

/** Run both clocks together: the simulated radio measures in real time, and a mission reads it on simulation steps. */
export async function advanceInRealTime(page: Page, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 250) {
    if (burstWanted()) await page.waitForTimeout(250);
    await simAdvance(page, 250);
  }
}

export interface AdvanceUntilOptions {
  maxMs?: number;
  stepMs?: number;
  message?: string;
  /** The simulated radio and the save at mission end run in real time, whatever the clock says. After `maxMs`, wait
   * this much longer in real time while the simulation goes on at normal speed. */
  realMs?: number;
}

/** Check now, between slices and at the last permitted tick. The Playwright test
 * timeout remains an independent real-world watchdog. Do not swallow failures. */
export async function advanceUntil(page: Page, check: () => Promise<boolean>, options: AdvanceUntilOptions = {}): Promise<void> {
  const { maxMs = 60000, stepMs = 500, message = 'condition', realMs = 0 } = options;
  if (!Number.isFinite(maxMs) || !Number.isFinite(stepMs) || stepMs <= 0 || maxMs < 0) throw new RangeError('Invalid simulation polling interval');
  let spent = 0;
  let realUntil = 0;
  while (!(await check())) {
    if (maxMs - spent < EPSILON_MS && realMs > 0) {
      realUntil ||= Date.now() + realMs;
      if (Date.now() < realUntil) {
        await page.waitForTimeout(stepMs);
        await advanceSlice(page, stepMs);
        continue;
      }
    }
    if (maxMs - spent < EPSILON_MS) throw new Error(`advanceUntil: ${message} not met after ${Number(spent.toFixed(3))} ms of simulation time`);
    spent += await advanceSlice(page, Math.min(stepMs, maxMs - spent));
  }
  if (process.env.E2E_CLOCK_TRACE) console.log('advanceUntil', message, spent, realUntil ? `and ${Date.now() - realUntil + realMs} ms real` : '');
}
