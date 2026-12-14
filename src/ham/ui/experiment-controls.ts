/**
 * @file experiment-controls - Reset and Leave for an experiment session, with an in-place confirm
 * @description One small control group used on the bench (the session tag) and inside the SDR program's menu bar,
 * so both stay reachable while the SDR window is open. A click that would throw work away swaps the buttons for a
 * one-line question ("Reset the station?  Yes / Keep going"); Escape or "Keep going" puts the buttons back and
 * returns focus to the button that was pressed.
 */

import { h } from './ui-kit';

export interface ExperimentControlsOptions {
  onReset: () => void;
  onLeave: () => void;
  /** Reset asks first only when this is true (the learner has readings that a reset would discard) */
  resetNeedsConfirm: () => boolean;
  labels?: { reset: string; leave: string };
  /** Class on the group; the buttons get `<prefix>__reset` and `<prefix>__leave` */
  className: string;
  buttonClass?: string;
  idPrefix?: string;
}

export function experimentControls(opts: ExperimentControlsOptions): HTMLElement {
  const labels = opts.labels ?? { reset: 'Reset', leave: 'Leave' };
  const btnClass = opts.buttonClass ?? '';
  const group = h('span', { class: opts.className, role: 'group', 'aria-label': 'Experiment controls' });
  const make = (kind: 'reset' | 'leave'): HTMLButtonElement => {
    const b = h('button', { type: 'button', class: `${btnClass} ${opts.className}__${kind}`.trim(), text: labels[kind] }) as HTMLButtonElement;
    if (opts.idPrefix) b.id = `${opts.idPrefix}-${kind}`;
    b.title = kind === 'reset' ? 'Put the station back to how the experiment starts' : 'Leave the experiment and return to the campaigns';

    return b;
  };
  const reset = make('reset');
  const leave = make('leave');

  const ask = (origin: HTMLButtonElement, question: string, yes: string, run: () => void): void => {
    const q = h('span', { class: `${opts.className}__ask`, role: 'alertdialog', 'aria-label': question }, h('span', { class: `${opts.className}__question`, text: question }));
    const confirm = h('button', { type: 'button', class: `${btnClass} ${opts.className}__yes`.trim(), text: yes }) as HTMLButtonElement;
    const keep = h('button', { type: 'button', class: `${btnClass} ${opts.className}__keep`.trim(), text: 'Keep going' }) as HTMLButtonElement;
    const cancel = (): void => {
      group.replaceChildren(reset, leave);
      origin.focus();
    };
    q.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    });
    confirm.addEventListener('click', run);
    keep.addEventListener('click', cancel);
    q.append(confirm, keep);
    group.replaceChildren(q);
    keep.focus();
  };

  reset.addEventListener('click', () => {
    if (opts.resetNeedsConfirm()) ask(reset, 'Reset the station? Your recorded readings are cleared.', 'Yes, reset', opts.onReset);
    else opts.onReset();
  });
  leave.addEventListener('click', () => ask(leave, 'Leave the experiment? The station is not saved.', 'Yes, leave', opts.onLeave));
  group.append(reset, leave);

  return group;
}
