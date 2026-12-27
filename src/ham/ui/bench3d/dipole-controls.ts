/**
 * @file dipole-controls - Length and direction of a dipole, set beside its close look on the 3D bench
 * @description The antenna in the picture changes at once, as the real one does under the hand. What the antenna panel
 * (panels/antenna-panel.ts) offers stays there too, with the signal of the receiver.
 *
 * Test ids (<a> = antenna device id): ham-bench-dipole-<a>-len-a, -len-b, -shorter, -longer, -vertical, -horizontal
 */
import type { AntennaState } from '@app/ham/rf/antenna-model';
import { h, tid } from '@app/ham/ui/ui-kit';
import type { PanelContext } from '../station-panel';

const STEP_CM = 1;
const LONGEST_CM = 200;
const SHORTEST_CM = 6;
const ORIENTATIONS = [
  ['vertical', 'Upright'],
  ['horizontal', 'Level'],
] as const;

const cm = (m: number): string => String(Math.round(m * 1000) / 10);

export class DipoleControls {
  readonly el: HTMLElement;
  private readonly lengths_: readonly HTMLInputElement[];
  private readonly turns_ = new Map<string, HTMLButtonElement>();

  constructor(
    private readonly ctx_: PanelContext,
    private readonly id_: string
  ) {
    this.lengths_ = ['a', 'b'].map((key) => {
      const input = h('input', {
        type: 'number',
        min: String(SHORTEST_CM),
        max: String(LONGEST_CM),
        step: '0.1',
        'aria-label': `Element ${key.toUpperCase()}, cm`,
        'data-testid': tid('ham-bench-dipole', id_, `len-${key}`),
      });
      input.addEventListener('change', () => this.setLengths_(this.lengths_.map((i) => Number(i.value))));

      return input;
    });
    const step = (key: string, text: string, by: number): HTMLButtonElement =>
      this.button_(key, text, () => this.setLengths_((this.antenna_()?.elementLengthsM ?? []).map((m) => Math.min(LONGEST_CM, Math.max(SHORTEST_CM, Number(cm(m)) + by)))));
    for (const [value, text] of ORIENTATIONS)
      this.turns_.set(
        value,
        this.button_(value, text, () => this.act_({ orientation: value }))
      );
    this.el = h(
      'div',
      { class: 'ham-dipole-controls', role: 'group', 'aria-label': 'Settings of the antenna' },
      h('label', {}, h('span', { text: 'Element A (cm)' }), this.lengths_[0]),
      h('label', {}, h('span', { text: 'Element B (cm)' }), this.lengths_[1]),
      h('div', {}, step('shorter', `Both −${STEP_CM} cm`, -STEP_CM), step('longer', `Both +${STEP_CM} cm`, STEP_CM)),
      h('div', {}, ...this.turns_.values())
    );
    this.sync();
  }

  /** Show how the antenna is now; a field that is being typed in is left alone */
  sync(): void {
    const antenna = this.antenna_();
    if (!antenna) return;
    this.lengths_.forEach((input, i) => {
      if (document.activeElement !== input) input.value = cm(antenna.elementLengthsM[i]);
    });
    for (const [value, button] of this.turns_) button.setAttribute('aria-pressed', String(antenna.orientation === value));
  }

  private antenna_(): Readonly<AntennaState> | undefined {
    return this.ctx_.manager.device(this.id_)?.antenna;
  }

  private button_(key: string, text: string, run: () => void): HTMLButtonElement {
    const button = h('button', { type: 'button', text, 'data-testid': tid('ham-bench-dipole', this.id_, key) });
    button.addEventListener('click', run);

    return button;
  }

  private setLengths_(lengthsCm: readonly number[]): void {
    const [a, b] = lengthsCm.map((n) => Math.round(n * 10) / 1000);
    const isSet = this.act_({ elementLengthsM: [a, b] });
    // A length that was refused goes back, also in the field that was typed in
    if (!isSet) this.antenna_()?.elementLengthsM.forEach((m, i) => (this.lengths_[i].value = cm(m)));
  }

  private act_(change: { elementLengthsM?: [number, number]; orientation?: AntennaState['orientation'] }): boolean {
    const { ok } = this.ctx_.act({ type: 'antenna.adjust', deviceId: this.id_, ...change });
    this.sync();

    return ok;
  }
}
