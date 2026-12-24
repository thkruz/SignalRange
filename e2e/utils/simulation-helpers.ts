import { expect, Page, test } from '@playwright/test';
import { advanceUntil, canBurst, hasTestClock, simAdvance } from './test-clock';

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

  // Give the simulation time to start the game loop
  await simAdvance(page, 2000);
}

/**
 * Wait for a specific DOM state in the simulation.
 * Useful for waiting on equipment state changes.
 */
export async function waitForDomState(page: Page, selector: string, expectedText: string, timeout = 30000): Promise<void> {
  await page.waitForFunction(
    ({ sel, text }) => {
      const element = document.querySelector(sel);
      return element?.textContent?.includes(text) ?? false;
    },
    { sel: selector, text: expectedText },
    { timeout }
  );
}

/**
 * Wait for an objective to become active.
 */
export async function waitForObjectiveActive(page: Page, objectiveId: string): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const objective = document.querySelector(`[data-objective-id="${id}"]`);
      return objective?.classList.contains('active') ?? false;
    },
    objectiveId,
    { timeout: 30000 }
  );
}

/**
 * Wait for an objective to be completed.
 */
export async function waitForObjectiveCompleted(page: Page, objectiveId: string): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const objective = document.querySelector(`[data-objective-id="${id}"]`);
      // The element must EXIST before its state means anything: without this
      // guard a missing objective resolved as `undefined !== null` -> true,
      // so a typo'd id or an unrendered checklist passed instantly.
      if (!objective) return false;
      return objective.classList.contains('completed') || objective.querySelector('.completed') !== null;
    },
    objectiveId,
    { timeout: 30000 }
  );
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
  await page.waitForTimeout(500);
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
 * Press a quiz opener within a few seconds. A bare click() retries until the test timeout while the element is
 * re-rendered under it (the checklist rebuilds its rows) or moved by the indicator's re-homing, so on a loaded machine
 * one stuck click ran the whole test budget out before any wait could name its reason (nats-eu-25 stop 7). If the real
 * click cannot land in time, deliver the same click event straight to the element.
 */
async function pressOpener(opener: import('@playwright/test').Locator): Promise<void> {
  try {
    await opener.click({ timeout: 4000 });
  } catch {
    await opener.dispatchEvent('click', undefined, { timeout: 4000 });
  }
}

/**
 * Wait for the quiz modal to appear.
 * If the quiz isn't auto-shown, clicks the pending quiz indicator to open it.
 */
export async function waitForQuizToAppear(page: Page, timeout = 30000): Promise<void> {
  const quizModal = page.locator('#quiz-modal, .quiz-box');

  // Test clock: fast-forward until the quiz or one of its openers is on screen, then open it at once
  // (the pending indicator shows after a 5 s page-time delay)
  if (hasTestClock(page)) {
    // The checklist quiz button is not a reliable opener (it can show before the quiz is ready), so wait
    // for the modal itself or the pending indicator/toast; anything else falls through to the chain below
    const openers = [
      page.locator('.pending-quiz-indicator__open-btn'),
      page.locator('.pending-quiz-toast button:has-text("Open Quiz"), .toast button:has-text("Open Quiz")').first(),
    ];
    const shown = async (l: import('@playwright/test').Locator): Promise<boolean> => l.isVisible().catch(() => false);
    const ready = await advanceUntil(page, async () => (await shown(quizModal)) || (await Promise.all(openers.map(shown))).some(Boolean), {
      maxMs: timeout,
      stepMs: 1000,
    }).then(
      () => true,
      () => false
    );
    if (ready) {
      if (await shown(quizModal)) {
        return;
      }
      for (const opener of openers) {
        if (await shown(opener)) {
          await pressOpener(opener);
          await expect(quizModal).toBeVisible({ timeout: 5000 });
          return;
        }
      }
    }
  }

  // One wait for "quiz already open OR an opener on screen" (no failed probe of the modal first), then open if needed
  const pendingIndicator = page.locator('.pending-quiz-indicator__open-btn');
  // The generic "Open Quiz" button in the pending quiz toast (bottom left)
  const openQuizBtn = page.locator('.pending-quiz-toast button:has-text("Open Quiz"), .toast button:has-text("Open Quiz")');
  try {
    await expect(quizModal.first().or(pendingIndicator).or(openQuizBtn.first()).first()).toBeVisible({ timeout: 8000 });
    if (await quizModal.first().isVisible()) {
      return;
    }
    const opener = (await pendingIndicator.isVisible()) ? pendingIndicator : openQuizBtn.first();
    await pressOpener(opener);
    await expect(quizModal).toBeVisible({ timeout: 5000 });
    return;
  } catch {
    // No quiz or opener yet, try checklist
  }

  // Try clicking quiz button in checklist
  const checklistQuizBtn = page.locator('.condition-quiz-btn, .quiz-btn, [data-quiz-btn]');
  try {
    await expect(checklistQuizBtn.first()).toBeVisible({ timeout: 5000 });
    await pressOpener(checklistQuizBtn.first());
    await expect(quizModal).toBeVisible({ timeout: 5000 });
    return;
  } catch {
    // Still no quiz, wait for it with full timeout
  }

  // Final attempt: the quiz can register late (it waits on its prerequisite objective), and the hidden indicator is
  // out of hit-testing until it shows, so wait for the Open Quiz button for the full timeout, then open the quiz
  if (
    !(await quizModal
      .first()
      .isVisible()
      .catch(() => false))
  ) {
    // Give the wait room inside the test budget: the prerequisite objective can run for minutes of sim time
    const lateMs = Math.max(timeout, 200000);
    test.info().setTimeout(test.info().timeout + lateMs);
    if (canBurst(page)) {
      // The prerequisite runs on sim time: advance it instead of waiting in real time (the expect below still has to pass)
      await advanceUntil(
        page,
        () =>
          pendingIndicator
            .or(quizModal.first())
            .first()
            .isVisible()
            .catch(() => false),
        {
          maxMs: lateMs,
          stepMs: 1000,
          message: 'quiz or opener visible',
        }
      ).catch(() => undefined);
    }
    await expect(pendingIndicator.or(quizModal.first()).first()).toBeVisible({ timeout: lateMs });
    if (
      !(await quizModal
        .first()
        .isVisible()
        .catch(() => false))
    ) {
      await pressOpener(pendingIndicator);
    }
  }
  await expect(quizModal).toBeVisible({ timeout: 5000 });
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
  // A following quiz can reuse the modal at once, so a modal that stays up is not an error
  await expect(quizModal.first())
    .toBeHidden({ timeout: 2000 })
    .catch(() => undefined);
}

/**
 * Assert that the open decision modal shows every named evidence item as
 * latched. Decisions are graded on simulator state, so an e2e that answers
 * by label without first proving the evidence was in hand proves nothing -
 * the same rule as expectDashboardAlarm before a sweep quiz.
 */
/**
 * Bring the pending decision modal on screen. Like a quiz, a decision is
 * registered silently and surfaces through the pending indicator after a
 * delay, so open it from there when it is not already visible.
 */
export async function waitForDecisionToAppear(page: Page, timeout = 30000): Promise<void> {
  const modal = page.locator('#decision-modal');
  const pendingIndicator = page.locator('.pending-quiz-indicator__open-btn');
  if (hasTestClock(page)) {
    const shown = async (l: import('@playwright/test').Locator): Promise<boolean> => l.isVisible().catch(() => false);
    await advanceUntil(page, async () => (await shown(modal)) || (await shown(pendingIndicator)), {
      maxMs: timeout + 10000,
      stepMs: 1000,
      message: 'decision or pending indicator visible',
    });
    if (await shown(modal)) {
      return;
    }
    await pendingIndicator.click();
    await expect(modal).toBeVisible({ timeout: 10000 });
    return;
  }
  try {
    await expect(modal.or(pendingIndicator).first()).toBeVisible({ timeout: 8000 });
    if (await modal.isVisible()) {
      return;
    }
    await pendingIndicator.click();
    await expect(modal).toBeVisible({ timeout: 10000 });
    return;
  } catch {
    // not surfaced yet - wait longer below
  }
  // The hidden indicator is out of hit-testing until it shows, so a late decision needs a long wait, not a click-retry
  const lateMs = Math.max(timeout, 200000);
  test.info().setTimeout(test.info().timeout + lateMs);
  await expect(pendingIndicator).toBeVisible({ timeout: lateMs });
  await pendingIndicator.click();
  await expect(modal).toBeVisible({ timeout: 10000 });
}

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

/** Longest wait for a reading, ms: a reading whose value is not true yet belongs to a later step */
const READING_LIMIT_MS = 15000;

/**
 * Stay on the open tab until the game has counted the readings this objective takes there. A reading needs 2 s of game
 * time, and on a busy machine (3 frames a second, each capped at 250 ms) a fixed 3 s wait ends before that; leaving the
 * tab then resets the reading and strands the mission.
 */
export async function finishReading(page: Page, objectiveId: string): Promise<void> {
  await page.waitForTimeout(3000);
  const isRead = (): Promise<boolean> =>
    page.evaluate((id) => {
      type Dump = { isActive?: boolean; isCompleted?: boolean; conditions?: { observationActive: boolean; isSatisfied: boolean }[] } | undefined;
      const dump = (window as unknown as { debugObjective?: (id: string) => Dump }).debugObjective?.(id);

      return !dump?.isActive || dump.isCompleted === true || !dump.conditions?.some((c) => c.observationActive && !c.isSatisfied);
    }, objectiveId);
  await expect
    .poll(isRead, { timeout: READING_LIMIT_MS })
    .toBe(true)
    .catch(() => undefined);
}
