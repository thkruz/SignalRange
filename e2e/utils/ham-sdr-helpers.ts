import { expect, Locator, Page } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { advanceUntil, simAdvance } from './test-clock';

/**
 * Shared helpers for the ham-sdr (Campaign 3) full-completion specs.
 *
 * The backyard stations expose only the SignalBench + Observations tabs, so
 * everything an operator does - tuning, rotator, polarization, AFC - happens
 * through the SignalBench console selectors here.
 *
 * Timing rule: objective maintain windows (maintainDuration) tick on
 * simulation steps, not skipped time. advanceClock may be used to reach a
 * pass, but never inside a maintain window - a jump leaps the Doppler, drops
 * the lock, and resets the window.
 */

/**
 * Skip the scenario clock forward (minutes) and let the sim settle. One clock
 * since Phase 19.0: the sky and every mission-elapsed schedule (gnssThreat
 * spoof windows, interference envelopes) move together. Objective
 * maintainDuration windows run on simulation steps and are not skipped.
 */
export async function advanceClock(page: Page, minutes: number): Promise<void> {
  await page.waitForFunction(() => typeof (window as any).advanceClock === 'function');
  await page.evaluate((ms) => (window as any).advanceClock(ms), minutes * 60_000);
  await simAdvance(page, 3000);
}

/**
 * Skip the scenario clock forward to an absolute scenario UTC time (no-op if
 * already past it). Removes the guesswork of chaining relative jumps across tests
 * whose real-time duration varies (ride loops, quiz timing).
 */
export async function advanceMissionClockToUtc(page: Page, targetIsoUtc: string): Promise<void> {
  await page.waitForFunction(() => typeof (window as any).advanceClock === 'function' && typeof (window as any).simClockMs === 'function');
  await page.evaluate((targetMs) => {
    const deltaMs = targetMs - (window as any).simClockMs();
    if (deltaMs > 0) (window as any).advanceClock(deltaMs);
  }, Date.parse(targetIsoUtc));
  await simAdvance(page, 2500);
}

/** True when the bench HUD replaces the station computer's chrome (no tab bar, no sidebar, no command bar) */
export async function isMinimalHud(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.classList.contains('mc-minimal-hud'));
}

/** Put down whatever is held fullscreen (the logbook, the laptop, a close-up) */
export async function putDownHeld(page: Page): Promise<void> {
  const held = page.locator('.immersive-view[open] .immersive-leave');
  for (let i = 0; i < 3 && (await held.last().isVisible()); i++) await held.last().click();
}

/**
 * Campaign 3 bench HUD (phase 44): the mission papers are pages of the logbook beside the bench. Pick the
 * logbook up from the kit tray and turn to the paper (it opens in its own window and the logbook is put down).
 */
export async function openLogbookMission(page: Page, mission: 'brief' | 'checklist' | 'dialog-history' | 'ops-log' | 'working-doc' | 'campaign-record'): Promise<void> {
  await putDownHeld(page);
  await page.locator('[data-field-kit="logbook"]').click();
  const leaf = page.locator(`.field-kit-sheets [data-field-mission="${mission}"]`);
  if (await leaf.isVisible().catch(() => false)) await leaf.click();
}

/** Open the objectives checklist: the sidebar button, or the logbook's checklist page under the bench HUD */
async function ensureChecklist(missionControl: MissionControlPage): Promise<void> {
  if (await missionControl.objectivesChecklist.isVisible().catch(() => false)) return;
  const page = missionControl.objectivesChecklist.page();
  if (await isMinimalHud(page)) {
    await openLogbookMission(page, 'checklist');
    await expect(missionControl.objectivesChecklist).toBeVisible();

    return;
  }
  await missionControl.openChecklist();
}

/** The checklist `.objective-item` whose title matches, regardless of collapse. */
export function objectiveItem(missionControl: MissionControlPage, title: string): Locator {
  return missionControl.objectivesChecklist.locator('.objective-item', { hasText: title });
}

/** Poll the checklist until the named objective carries the `completed` class. */
export async function waitForObjectiveComplete(missionControl: MissionControlPage, title: string, timeout = 45000): Promise<void> {
  await ensureChecklist(missionControl);
  try {
    const page = missionControl.objectivesChecklist.page();
    // Run the simulation until the row completes; the expect below then passes at once.
    // evaluateAll, not getAttribute: a title can match more than one row (strict mode would throw)
    const row = objectiveItem(missionControl, title);
    await advanceUntil(page, () => row.evaluateAll((els) => els.some((el) => el.classList.contains('completed'))), {
      maxMs: timeout,
      message: `'${title}' completed`,
      realMs: 15000,
    });
    await expect(objectiveItem(missionControl, title)).toHaveClass(/completed/, { timeout });
  } catch (error) {
    // Name the rows still open: "not completed" alone cannot tell a stuck
    // action from a requiresChange row or an off-screen signal
    const open = await objectiveItem(missionControl, title)
      .locator('.condition-item.incomplete .condition-text')
      .allInnerTexts()
      .catch(() => [] as string[]);
    const state = await objectiveItem(missionControl, title).evaluateAll((rows) => {
      const inspect = (window as unknown as { debugObjective?: (id: string) => unknown }).debugObjective;
      return rows.map((row) => inspect?.(row.getAttribute('data-objective-id') ?? ''));
    });
    throw new Error(`'${title}' not completed; open rows: ${open.join(' | ') || '(none shown)'}
${JSON.stringify(state)}
${String(error)}`);
  }
}

/** Click via DOM dispatch, immune to overlapping draggable boxes. */
export async function domClick(page: Page, selector: string): Promise<void> {
  await page.locator(selector).evaluate((el) => (el as HTMLElement).click());
}
