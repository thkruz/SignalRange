import { expect, type Locator, Page } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { advanceUntil, simAdvance, waitForClock } from './test-clock';

/**
 * Wait for the simulation to initialize and stabilize.
 * The app has async initialization in MissionControlPage.
 */
export async function waitForSimulationReady(page: Page): Promise<void> {
  // Wait for the app shell to be visible
  await expect(page.locator('#app-shell-page')).toBeVisible({ timeout: 15000 });

  // A fresh mission waits for the player; resumed checkpoints skip this scene.
  await page.waitForFunction(() => !!document.querySelector('.scene-modal[open]') || document.querySelector<HTMLElement>('#app-shell-page')?.inert === false);
  const opening = page.locator('.scene-modal[open]');
  if (await opening.isVisible()) {
    await opening.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(opening).toHaveCount(0);
  }

  // Wait for ground stations to appear in the asset tree, or for the minimal HUD (C3 bench, C6 field), which hides it
  const gsItems = page.locator('[data-asset-type="ground-station"], .ground-station-item, .asset-tree-item');
  await expect(gsItems.first().or(page.locator('html.mc-minimal-hud #app-shell-page')).first()).toBeVisible({ timeout: 15000 });

  await waitForClock(page);
  // Exercise the initial equipment updates, including warm-up and adapter sync.
  await simAdvance(page, 2000);
}

/** Step through actual equipment updates until a panel shows the expected reading.
 * The final Playwright assertion still checks the control and its exact text. */
export async function expectSimText(control: Locator, expected: string | RegExp, maxMs = 10000): Promise<void> {
  await advanceUntil(
    control.page(),
    async () => {
      const value = (await control.textContent())?.trim() ?? '';
      return typeof expected === 'string' ? value === expected : expected.test(value);
    },
    { maxMs, stepMs: 250, message: control.toString() + ' displays ' + String(expected) }
  );
  await expect(control).toHaveText(expected);
}

/** Sample the real ACU readout once per second. Require three unchanged samples after the first,
 * including azimuth when tracking between two nearby slots. */
export async function waitForAntennaMovement(page: Page, timeout = 90000, bothAxes = false): Promise<void> {
  const axis = (name: string) => page.locator('[id^="' + name + '-fine"][id$="-value"]').first();
  const elevation = axis('el');
  const azimuth = axis('az');
  await simAdvance(page, 500);
  let last = '';
  let stable = 0;
  await advanceUntil(
    page,
    async () => {
      const el = (await elevation.textContent())?.trim();
      const az = bothAxes ? (await azimuth.textContent())?.trim() : '';
      if (!el || (bothAxes && !az)) throw new Error('ACU position missing');
      const position = az + '|' + el;
      stable = position === last ? stable + 1 : 0;
      last = position;
      return stable >= 3;
    },
    { maxMs: timeout, stepMs: 1000, message: 'ACU position stable for three seconds' }
  );
}

/** When a log entry completes the mission, the game closes this panel itself. */
export async function closeOpsLog(page: Page): Promise<void> {
  const close = page.locator('#ops-log-modal-close');
  if (await close.isVisible()) await close.click();
  await expect(close).toBeHidden();
}

/**
 * Wait for a specific DOM state in the simulation.
 * Useful for waiting on equipment state changes.
 */
export async function waitForDomState(page: Page, selector: string, expectedText: string, timeout = 30000): Promise<void> {
  await advanceUntil(page, () => page.evaluate(({ sel, text }) => document.querySelector(sel)?.textContent?.includes(text) ?? false, { sel: selector, text: expectedText }), {
    maxMs: timeout,
    message: selector + ' contains ' + expectedText,
  });
}

/**
 * Wait for an objective to become active.
 */
export async function waitForObjectiveActive(page: Page, objectiveId: string): Promise<void> {
  const row = page.locator(`.objective-item[data-objective-id="${objectiveId}"].active`);
  await advanceUntil(page, async () => (await row.count()) > 0, { maxMs: 30000, message: objectiveId + ' active' });
}

/**
 * Wait for an objective to be completed.
 */
export async function waitForObjectiveCompleted(page: Page, objectiveId: string): Promise<void> {
  // The checklist is unmounted when closed. Inspect the whole row, then put the panel back.
  const mc = new MissionControlPage(page);
  const wasOpen = await mc.objectivesChecklist.isVisible();
  if (!wasOpen) await mc.openChecklist();
  const row = mc.objectivesChecklist.locator(`.objective-item[data-objective-id="${objectiveId}"]`);
  await expect(row).toHaveCount(1);
  await advanceUntil(page, () => row.evaluate((el) => el.classList.contains('completed')), {
    maxMs: 30000,
    message: objectiveId + ' completed',
  });
  await expect(row).toHaveClass(/completed/u);
  if (!wasOpen) await mc.closeChecklist();
}

/**
 * Wait for a dialog/modal to appear.
 */
export async function waitForDialog(page: Page): Promise<void> {
  await page.locator('.dialog-box, .scenario-dialog, .modal-confirm').waitFor({ state: 'visible', timeout: 10000 });
}

/**
 * Dismiss any visible dialog.
 */
export async function dismissDialog(page: Page): Promise<void> {
  const dialog = page.locator('.dialog-box, .scenario-dialog');
  if (await dialog.isVisible()) {
    const closeButton = dialog.locator('.close-btn, button:has-text("Continue"), button:has-text("OK")').first();
    await closeButton.click();
    await expect(dialog).not.toBeVisible();
  }
}

/**
 * Clear browser storage to start fresh.
 */
export async function clearStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
}

/**
 * Wait for the quiz modal to appear and answer it.
 * @param optionIndex 0-based index of the correct answer
 */
export async function answerQuiz(page: Page, optionIndex: number): Promise<void> {
  const quizModal = page.locator('.quiz-modal');
  await expect(quizModal).toBeVisible({ timeout: 10000 });

  const options = quizModal.locator('.quiz-option');
  await options.nth(optionIndex).click();

  const continueButton = quizModal.locator('.quiz-continue-btn, .quiz-submit-btn, button:has-text("Continue")');
  await continueButton.click();

  // Wait for quiz to close or show result
  await simAdvance(page, 500);
}

/**
 * Check if an element exists and is visible.
 */
export async function isVisible(page: Page, selector: string): Promise<boolean> {
  const element = page.locator(selector);
  try {
    await expect(element).toBeVisible({ timeout: 1000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Wait for the actual active control. The previous indicator remains visible to
 * Playwright during its CSS fade, even though it no longer receives clicks.
 * A real click must work. Dispatching an event to a hidden button masks bugs.
 */
async function openPending(page: Page, selector: string, timeout: number): Promise<void> {
  const modal = page.locator(selector).first();
  const active = page.locator('.pending-quiz-indicator.show .pending-quiz-indicator__open-btn:visible');
  const toast = page.locator('.toast.show button:has-text("Open Quiz"):visible, .pending-quiz-toast.show button:has-text("Open Quiz"):visible');
  const opener = active.or(toast).first();
  await advanceUntil(page, async () => (await modal.isVisible()) || (await opener.isVisible()), {
    maxMs: Math.max(timeout, 200000),
    stepMs: 1000,
    message: selector + ' or its active opener',
  });
  if (!(await modal.isVisible())) {
    // Use the same real pointer action and actionability budget as other
    // controls. A timeout must fail, never fall through to a synthetic click.
    const started = performance.now();
    await opener.click({ timeout: 15000 });
    if (process.env.E2E_CLOCK_TRACE) console.log('Open Quiz click (wall ms)', Math.round(performance.now() - started));
  }
  await expect(modal).toBeVisible({ timeout: 10000 });
}

export async function waitForQuizToAppear(page: Page, timeout = 30000): Promise<void> {
  await openPending(page, '#quiz-modal, .quiz-box', timeout);
}

/**
 * Answer a quiz by finding the option with matching text content.
 * This handles shuffled quiz options by matching text rather than index.
 * @param answerText The text content of the correct answer option
 */
export async function answerQuizByText(page: Page, answerText: string): Promise<void> {
  const quizModal = page.locator('#quiz-modal, .quiz-box');
  await expect(quizModal).toBeVisible({ timeout: 10000 });

  const optionButtons = quizModal.locator('.quiz-option-btn');
  await expect(optionButtons.first()).toBeVisible({ timeout: 10000 });

  const normalize = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();

  const toWordSet = (value: string): Set<string> => {
    const cleaned = normalize(value).replace(/[^a-z0-9\s-]/g, ' ');
    return new Set(cleaned.split(/\s+/g).filter(Boolean));
  };

  const answerNorm = normalize(answerText);
  const answerWords = toWordSet(answerText);

  const optionTexts = await optionButtons.allTextContents();

  let bestIndex = -1;
  let bestScore = -1;

  for (let i = 0; i < optionTexts.length; i++) {
    const optionText = optionTexts[i] ?? '';
    const optionNorm = normalize(optionText);

    // Fast path: substring match ignoring whitespace/punctuation variants.
    if (optionNorm.includes(answerNorm) || answerNorm.includes(optionNorm)) {
      bestIndex = i;
      bestScore = Number.POSITIVE_INFINITY;
      break;
    }

    // Fallback: token overlap (helps when copy is tweaked slightly).
    const optionWords = toWordSet(optionText);
    if (answerWords.size === 0 || optionWords.size === 0) continue;

    let overlap = 0;
    for (const w of answerWords) {
      if (optionWords.has(w)) overlap++;
    }

    const score = overlap / Math.max(answerWords.size, optionWords.size);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  // Require a minimum similarity unless we hit the fast-path.
  if (!Number.isFinite(bestScore) && bestIndex < 0) {
    throw new Error(`No quiz options found (answer: ${answerText})`);
  }

  if (bestScore !== Number.POSITIVE_INFINITY && bestScore < 0.45) {
    const available = optionTexts.map((t) => `- ${t.trim()}`).join('\n');
    throw new Error(`Could not match quiz answer.\nAnswer: ${answerText}\nOptions:\n${available}`);
  }

  await optionButtons.nth(bestIndex).click();

  // Wait for the continue button to appear and click it
  // Exclude quiz option buttons that might contain text matching "Continue" (e.g., "continues")
  const continueButton = quizModal.locator('#quiz-continue-btn, .quiz-continue-btn, .quiz-submit-btn, button:has-text("Continue"):not(.quiz-option-btn)');
  await expect(continueButton.first()).toBeVisible({ timeout: 5000 });
  await continueButton.first().click();

  // The feedback's Continue button goes away once the answer is processed, and the modal must be fully gone
  // (it fades out) before the next click, or that click lands on the closing backdrop
  await expect(continueButton.first()).toBeHidden({ timeout: 5000 });
  await simAdvance(page, 100);
}

export async function waitForDecisionToAppear(page: Page, timeout = 30000): Promise<void> {
  await openPending(page, '#decision-modal', timeout);
}

/** Verify the decision evidence in the UI before choosing. */
export async function expectEvidenceLatched(page: Page, labels: string[]): Promise<void> {
  await waitForDecisionToAppear(page);
  const modal = page.locator('#decision-modal');
  for (const label of labels) {
    const item = modal.locator('.decision-evidence-item.ready', { hasText: label });
    await expect(item, `evidence "${label}" should be latched before deciding`).toBeVisible({ timeout: 15000 });
  }
}

/**
 * Choose a decision option by its text and press Continue. Refuses to run
 * until every listed evidence item is latched, so a passing spec cannot be
 * one that guessed.
 */
export async function answerDecision(page: Page, optionText: string, requiredEvidence: string[] = []): Promise<void> {
  await expectEvidenceLatched(page, requiredEvidence);

  const modal = page.locator('#decision-modal');
  const option = modal.locator('.quiz-option-btn', { hasText: optionText });
  await expect(option.first()).toBeVisible({ timeout: 10000 });
  await option.first().click();

  const continueButton = modal.locator('#decision-continue-btn');
  await expect(continueButton, `decision option "${optionText}" should grade correct`).toBeVisible({ timeout: 5000 });
  await continueButton.click();
  await expect(modal).toBeHidden({ timeout: 5000 });
  await simAdvance(page, 100);
}

/**
 * Dismiss dialog overlay if present.
 * Used to dismiss objective completion dialogs between quizzes.
 */
export async function dismissDialogIfPresent(page: Page): Promise<void> {
  const dialogOverlay = page.locator('.dialog-overlay.dialog-visible');
  try {
    if (await dialogOverlay.isVisible({ timeout: 2000 })) {
      const closeBtn = dialogOverlay.locator('button:has-text("Continue"), button:has-text("OK"), .close-btn, .dialog-close').first();
      if (await closeBtn.isVisible({ timeout: 1000 })) {
        await closeBtn.click();
        await expect(dialogOverlay).not.toBeVisible({ timeout: 5000 });
      }
    }
  } catch {
    // No dialog present, continue
  }
}

/** Longest wait for a reading, simulated ms: a reading whose value is not true yet belongs to a later step */
const READING_LIMIT_MS = 15000;

/**
 * Stay on the open tab until the game has counted the readings this objective takes there. A reading needs 2 s of game
 * time, and on a busy machine (3 frames a second, each capped at 250 ms) a fixed 3 s wait ends before that; leaving the
 * tab then resets the reading and strands the mission.
 */
export async function finishReading(page: Page, objectiveId: string): Promise<void> {
  await simAdvance(page, 3000);
  const isRead = (): Promise<boolean> =>
    page.evaluate((id) => {
      type Dump = { isActive?: boolean; isCompleted?: boolean; conditions?: { observationActive: boolean; isSatisfied: boolean }[] } | undefined;
      const dump = (window as unknown as { debugObjective?: (id: string) => Dump }).debugObjective?.(id);

      return !dump?.isActive || dump.isCompleted === true || !dump.conditions?.some((c) => c.observationActive && !c.isSatisfied);
    }, objectiveId);
  for (let spent = 0; spent < READING_LIMIT_MS && !(await isRead()); spent += 500) await simAdvance(page, 500);
}
