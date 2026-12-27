/** Where the next step is, best first: an open question, one that waits, the mission brief of the room or of the computer */
const NEXT_STEPS = [
  '#quiz-modal .quiz-option-btn:not(:disabled), #decision-modal .quiz-option-btn:not(:disabled)',
  '.pending-quiz-indicator.show button',
  '[data-item="brief"]',
  '.mission-brief-icon',
];

/** After a window has gone: focus goes back to where it was, and if that is gone, to the control of the next step */
export function focusNextStep(before: HTMLElement | null): void {
  const next = NEXT_STEPS.flatMap((step) => [...document.querySelectorAll<HTMLElement>(step)]);
  for (const el of [before, ...next]) {
    if (!el?.isConnected || el === document.body || !(el.checkVisibility?.({ visibilityProperty: true }) ?? true)) continue;
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
}

/** An answered question has closed: "Open Quiz" is gone, so the focus goes on, unless something else has it already */
export function leaveQuestion(box: HTMLElement | null): void {
  const el = document.activeElement;
  if (!el || el === document.body || box?.contains(el)) focusNextStep(null);
}
