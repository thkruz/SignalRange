/**
 * @file build-shelf - Parts and cables of a bench that can be built on (`build` in the station config)
 * @description A list beside the 3D picture: take a part off the shelf or put it away, set the type and length of each
 * cable, and undo. It only calls BenchModel; plugging in is done on the bench itself.
 */

import { h } from '@app/ham/ui/ui-kit';
import type { BenchModel } from '../bench/bench-model';
import { coaxLabel, coaxTypesOf, formatLength } from '../bench/bench-wiring';
import type { PanelContext } from '../station-panel';

export class BuildShelf {
  readonly el = h('details', { class: 'ham-build', 'data-testid': 'ham-build' });
  private readonly body_ = h('div', { class: 'ham-build-body' });
  private sig_ = '';

  constructor(
    private readonly model_: BenchModel,
    private readonly ctx_: PanelContext
  ) {
    this.el.append(h('summary', { text: 'Parts and cables' }), this.body_);
    // Keys and pointers here are the list's own, not the picture's behind it
    for (const type of ['pointerdown', 'keydown', 'wheel'] as const) this.el.addEventListener(type, (e) => e.stopPropagation());
    this.el.addEventListener('keydown', (e) => {
      // Undo works from the list too; in a field it stays the field's own
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.target as Element).closest('input, select')) return;
      e.preventDefault();
      this.model_.undo();
    });
    this.render();
  }

  /** "Change type or length" of a cable: the list opens with that cable's fields under the keyboard */
  openCable(coaxId: string): void {
    this.el.open = true;
    this.render();
    this.body_.querySelector<HTMLElement>(`[data-testid="ham-bench-tag-type-${coaxId}"]`)?.focus();
  }

  /** The key that opens the parts: the list opens with the first part that can be taken under the keyboard */
  openParts(): void {
    this.el.open = true;
    this.render();
    this.body_.querySelector<HTMLElement>('[data-testid^="ham-bench-part-"]:not(:disabled)')?.focus();
  }

  render(): void {
    const build = this.model_.build;
    if (!build) return;
    const m = this.ctx_.manager;
    const shelf = this.model_.shelf();
    const out = m.devices().filter((d) => !d.spare && !d.removed && d.kind !== 'coax' && this.model_.isEditable(d.id));
    const cables = this.model_.cables().filter((c) => this.model_.isEditable(c.coaxId));
    const sig = JSON.stringify([shelf, out.map((d) => d.id), cables.map((c) => [c.coaxId, c.type, c.lengthM]), this.model_.undoDepth]);
    if (sig === this.sig_) return;
    this.sig_ = sig;
    const focused = this.body_.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.testid : undefined;

    const button = (testId: string, text: string, label: string, isOff: boolean, run: () => void): HTMLButtonElement => {
      const el = h('button', { type: 'button', 'data-testid': testId, 'aria-label': label, text });
      el.disabled = isOff;
      el.addEventListener('click', run);

      return el;
    };
    const parts = shelf.map((p) =>
      h(
        'li',
        {},
        h('span', { text: `${p.label} (${p.note ?? `${p.left} left`})` }),
        // Spare coax is not taken out: a cable is cut when two connectors are joined
        p.kind === 'coax' && p.note !== 'put away'
          ? ''
          : button(`ham-bench-part-${p.partId}`, 'Take out', `Take out: ${p.label}`, p.left <= 0, () => this.model_.addPart(p.partId, null))
      )
    );
    const away = out.map((d) =>
      h(
        'li',
        {},
        h('span', { text: d.label }),
        button(`ham-build-away-${d.id}`, 'Put away', `Put away: ${d.label}`, false, () => this.model_.putAway(d.id))
      )
    );
    const runs = cables.map((c, i) => {
      const name = `Cable ${i + 1}`;
      const type = h('select', { 'data-testid': `ham-bench-tag-type-${c.coaxId}`, 'aria-label': `${name} type` });
      for (const t of coaxTypesOf(build)) type.append(h('option', { value: t, text: coaxLabel(t) }));
      type.value = c.type;
      type.addEventListener('change', () => this.model_.setCoax(c.coaxId, { type: type.value as typeof c.type }));
      const length = h('input', { type: 'number', step: '0.5', 'data-testid': `ham-bench-tag-len-${c.coaxId}`, 'aria-label': `${name} length in meters` });
      length.min = String(build.limits?.minCoaxM ?? 0.5);
      length.max = String(build.limits?.maxCoaxM ?? 100);
      length.value = String(Math.round(c.lengthM * 10) / 10);
      length.addEventListener('change', () => {
        const meters = Number(length.value);
        if (meters > 0) this.model_.setCoax(c.coaxId, { lengthM: meters });
      });

      return h('li', {}, h('span', { text: `${name}: ${coaxLabel(c.type)}, ${formatLength(c.lengthM)}` }), type, length);
    });
    const section = (title: string, rows: HTMLElement[], none: string): HTMLElement[] => [h('h3', { text: title }), rows.length ? h('ul', {}, ...rows) : h('p', { text: none })];

    this.body_.replaceChildren(
      button('ham-build-undo', 'Undo', 'Undo the last change to the bench', this.model_.undoDepth === 0, () => this.model_.undo()),
      ...section('Parts shelf', parts, 'The shelf is empty.'),
      ...section('Cables (length in meters)', runs, 'No cables yet. Pick up one connector, then another.'),
      ...section('On the bench', away, 'Nothing to put away.')
    );
    if (focused) this.body_.querySelector<HTMLElement>(`[data-testid="${focused}"]`)?.focus();
  }
}
