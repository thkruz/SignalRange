/**
 * @file worksheet-panel - Configured worksheets (choice, number and match fields)
 * @description One section per `config.worksheets` entry. Submit sends `worksheet.answer`;
 * the manager's feedback or explanation is shown inline, and a correct answer locks a badge.
 * Test ids: ham-ws-<id>-<field>, ham-ws-<id>-<field>-<key> (match rows), ham-ws-<id>-submit,
 * ham-ws-<id>-feedback.
 */

import type { Worksheet, WorksheetField, WorksheetValues } from '../../ham-station-config';
import type { HamStationManager } from '../../ham-station-manager';
import type { PanelContext, StationPanel } from '../station-panel';
import { button, h, labelled, select, textInput, tid } from '../ui-kit';
import { field, pencil, sheet, stamp } from './paper';
import { buildMatchField } from './worksheet-match';

const attempts = (n: number): string => `${n} ${n === 1 ? 'attempt' : 'attempts'}`;

type Answer = WorksheetValues[string];

export class WorksheetPanel implements StationPanel {
  readonly id = 'worksheets';
  readonly title = 'Worksheets';
  private ctx_!: PanelContext;
  private root_: HTMLElement | null = null;
  private readonly status_ = new Map<string, HTMLElement>();
  /** By sheet: puts the accepted values in its fields, and the explanation under them */
  private readonly shows_ = new Map<string, Array<() => void>>();
  /** The station can be restored after this page was made */
  private shown_: Record<string, string | undefined> = {};

  isRelevant(m: HamStationManager): boolean {
    return m.config.worksheets.length > 0;
  }

  mount(host: HTMLElement, ctx: PanelContext): void {
    this.ctx_ = ctx;
    const c = sheet('ham-ws-card', this.title);
    this.root_ = c.root;
    for (const ws of ctx.manager.config.worksheets) c.body.append(this.section_(ws));
    host.append(c.root);
    this.update(ctx.manager);
  }

  update(m: HamStationManager): void {
    for (const [id, el] of this.status_) {
      const rec = m.worksheet(id);
      el.replaceChildren(stamp(rec?.correct ? 'correct' : attempts(rec?.attempts ?? 0), rec?.correct ? 'good' : 'plain'));
      const values = rec?.values && JSON.stringify(rec.values);
      if (values === this.shown_[id]) continue;
      this.shown_[id] = values;
      for (const show of this.shows_.get(id) ?? []) show();
    }
  }

  dispose(): void {
    this.root_?.remove();
    this.root_ = null;
    this.status_.clear();
    this.shows_.clear();
    this.shown_ = {};
  }

  private section_(ws: Worksheet): HTMLElement {
    const reads = new Map<string, () => Answer>();
    const shows = new Map<string, () => void>();
    const sec = h('div', { class: 'hl-worksheet', 'data-testid': tid('ham-ws', ws.id) });
    const status = h('span', { 'data-testid': tid('ham-ws', ws.id, 'status') });
    this.status_.set(ws.id, status);
    sec.append(h('h3', { class: 'hl-ws-title' }, ws.title, ' ', status), h('p', { class: 'hl-ws-prompt', text: ws.prompt }));
    if (ws.figureUrl) sec.append(h('img', { src: ws.figureUrl, alt: `Figure for ${ws.title}`, class: 'hl-figure', 'data-testid': tid('ham-ws', ws.id, 'figure') }));
    for (const f of ws.fields) sec.append(this.field_(ws, f, reads, shows));
    const feedback = pencil(tid('ham-ws', ws.id, 'feedback'));
    feedback.hidden = true;
    const say = (correct: boolean, text: string): void => {
      feedback.hidden = false;
      feedback.className = `hl-pencil is-${correct ? 'good' : 'warn'}`;
      feedback.textContent = (correct ? 'Correct. ' : '') + text;
    };
    const explain = (): void => {
      if (this.ctx_.manager.worksheet(ws.id)?.correct) say(true, ws.explanation);
      else feedback.hidden = true;
    };
    this.shows_.set(ws.id, [...shows.values(), explain]);
    const submit = button(
      tid('ham-ws', ws.id, 'submit'),
      'Submit',
      () => {
        const values: WorksheetValues = {};
        for (const [k, read] of reads) values[k] = read();
        const r = this.ctx_.act({ type: 'worksheet.answer', id: ws.id, values });
        say(r.ok && r.data?.correct === true, r.message);
      },
      'hl-btn hl-btn-sign',
      `Submit ${ws.title}`
    );
    sec.append(submit, feedback);

    return sec;
  }

  private field_(ws: Worksheet, f: WorksheetField, reads: Map<string, () => Answer>, shows: Map<string, () => void>): HTMLElement {
    const base = tid('ham-ws', ws.id, f.id);
    const show = (input: HTMLInputElement | HTMLSelectElement): void => {
      input.value = String(this.ctx_.manager.worksheet(ws.id)?.values?.[f.id] ?? input.value);
    };
    if (f.kind === 'number') {
      const i = textInput(base, f.label, '', 'number');
      i.className = 'hl-input';
      i.setAttribute('step', 'any');
      reads.set(f.id, () => Number(i.value));
      shows.set(f.id, () => show(i));

      return field(labelled(base, f.label, i));
    }
    if (f.kind === 'choice') {
      const s = select(base, f.label, [{ value: '', label: 'Choose...' }, ...(f.options ?? []).map((o) => ({ value: o, label: o }))], '');
      s.className = 'hl-input';
      reads.set(f.id, () => s.value);
      shows.set(f.id, () => show(s));

      return field(labelled(base, f.label, s));
    }
    return buildMatchField(this.ctx_.manager, ws, f, reads, shows);
  }
}
