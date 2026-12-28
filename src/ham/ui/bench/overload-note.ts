/**
 * @file overload-note - The receiver's overload, said where the learner looks: at the RF gain slider and on the spectrum
 * @description It measures nothing: the words come from the read-out of the radio source. The place of the note at the
 * slider is always kept, so nothing moves when it shows.
 */

import { h } from '../ui-kit';

/** It stays this long after the last overloaded reading, so a level near the threshold does not make it flicker, ms */
export const OVERLOAD_HOLD_MS = 1000;

const SIGN =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.2 15.4 14.5H.6z" fill="currentColor"/><path d="M8 5.6v4.6M8 11.5v1.6" stroke="#1c1c1c" stroke-width="1.7"/></svg>';

const note = (place: string): HTMLElement => {
  const sign = h('span', { class: 'sdr-overload-sign' });
  sign.innerHTML = SIGN;

  // Read out once, by the status element, and not at both places
  return h('span', { class: `sdr-overload sdr-overload-${place}`, 'data-testid': `ham-overload-${place}`, 'aria-hidden': 'true' }, sign, h('span', { class: 'sdr-overload-text' }));
};

export class OverloadNote {
  readonly atGain = note('gain');
  readonly onSpectrum = note('spectrum');
  readonly status = h('div', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'data-testid': 'ham-overload-status' });
  private seenMs_ = Number.NEGATIVE_INFINITY;
  private shown_ = '';

  constructor() {
    this.show_('');
  }

  /** `advice`: what to do about the overload; null when there is none. A stopped receiver has none to hold. */
  sync(advice: string | null, isRunning: boolean, nowMs = performance.now()): void {
    if (advice) {
      this.seenMs_ = nowMs;
      this.show_(`Overload. ${advice}`);
    } else if (this.shown_ && (!isRunning || nowMs - this.seenMs_ >= OVERLOAD_HOLD_MS)) {
      this.show_('');
    }
  }

  private show_(text: string): void {
    for (const el of [this.atGain, this.onSpectrum]) el.classList.toggle('is-on', text !== '');
    if (text === this.shown_) return;
    // The words stay in the hidden notes: only the class decides whether they are seen
    if (text) for (const el of [this.atGain, this.onSpectrum]) el.lastElementChild!.textContent = text;
    this.status.textContent = text || 'The overload is over.';
    this.shown_ = text;
  }
}
