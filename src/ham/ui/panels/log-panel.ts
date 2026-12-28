/**
 * @file log-panel - Station log: receptions, measurements, contacts and notes
 * @description Read-only views of what the station has logged, plus a note box (`log.note`).
 * Measurements carry a current/stale badge (stale = taken under an earlier configuration).
 * Test ids: ham-log-tab-<receptions|measurements|contacts|notes>, ham-log-<...>-list,
 * ham-log-note-input, ham-log-note-add.
 */

import type { HamStationManager } from '../../ham-station-manager';
import type { HamMeasurement } from '../../ham-types';
import type { PanelContext, StationPanel } from '../station-panel';
import { button, emitterLabel, fmt, h, heardList, Rebuilder, textInput, tid, transcriptList } from '../ui-kit';
import { emptyLine, sheet, stamp } from './paper';

type TabId = 'receptions' | 'measurements' | 'contacts' | 'notes';
const TABS: { id: TabId; label: string }[] = [
  { id: 'receptions', label: 'Receptions' },
  { id: 'measurements', label: 'Measurements' },
  { id: 'contacts', label: 'Contacts' },
  { id: 'notes', label: 'Events & notes' },
];

/** Lines per radio in the station log */
const LOG_HEARD_LINES = 12;

/** What the station caught when a radio lost its voltage: too short to read off a meter, so the log keeps it */
function resetLines(m: HamStationManager): { tS: number; text: string }[] {
  return m.events('brownout').flatMap((e) => {
    const { vSource, vRadio, currentA } = e.data ?? {};
    if (typeof vSource !== 'number' || typeof vRadio !== 'number' || typeof currentA !== 'number') return [];

    return [{ tS: e.tS, text: `Radio reset. Just before it: supply ${fmt(vSource, 1)} V, radio ${fmt(vRadio, 1)} V, current ${fmt(currentA, 1)} A.` }];
  });
}

/** A radio that only receives still draws current, and one that restarts draws none, so its readings only say whether it transmitted */
function loadText(m: HamStationManager, x: HamMeasurement): string {
  if (m.config.devices.some((d) => d.id === x.placement.target && d.dcSystem)) return x.underLoad ? 'transmitting' : 'not transmitting';

  return x.underLoad ? 'under load' : 'no load';
}

export class LogPanel implements StationPanel {
  readonly id = 'log';
  readonly title = 'Station log';
  private ctx_!: PanelContext;
  private root_: HTMLElement | null = null;
  private readonly lists_: Record<TabId, HTMLElement> = {} as Record<TabId, HTMLElement>;
  private readonly tabBtns_: Record<TabId, HTMLElement> = {} as Record<TabId, HTMLElement>;
  private readonly rebuilders_: Record<TabId, Rebuilder> = { receptions: new Rebuilder(), measurements: new Rebuilder(), contacts: new Rebuilder(), notes: new Rebuilder() };
  private transcriptHost_!: HTMLElement;
  private readonly heardHost_ = h('div', { class: 'hl-transcripts' });

  isRelevant(): boolean {
    return true;
  }

  mount(host: HTMLElement, ctx: PanelContext): void {
    this.ctx_ = ctx;
    const c = sheet('ham-log-card', this.title);
    this.root_ = c.root;
    const nav = h('ul', { class: 'hl-tabs', role: 'tablist', 'aria-label': 'Log sections' });
    for (const t of TABS) {
      const b = button(tid('ham-log-tab', t.id), t.label, () => this.show_(t.id), 'hl-tab');
      b.setAttribute('role', 'tab');
      this.tabBtns_[t.id] = b;
      nav.append(h('li', { role: 'presentation' }, b));
      this.lists_[t.id] = h('div', { 'data-testid': tid('ham-log', t.id, 'list'), role: 'tabpanel', 'aria-label': t.label });
    }
    this.transcriptHost_ = h('div', { class: 'hl-transcripts', 'data-testid': 'ham-log-transcripts' });
    this.lists_.receptions.append(this.heardHost_, this.transcriptHost_, h('div', { 'data-testid': 'ham-log-reception-rows' }));
    const note = textInput('ham-log-note-input', 'Log note', '');
    note.className = 'hl-input';
    note.placeholder = 'Write a note';
    const add = button(
      'ham-log-note-add',
      'Add note',
      () => {
        if (note.value.trim() === '') return;
        this.ctx_.act({ type: 'log.note', text: note.value.trim() });
        note.value = '';
      },
      'hl-btn'
    );
    this.lists_.notes.append(h('div', { class: 'hl-note-row' }, note, add), h('div', { 'data-testid': 'ham-log-note-rows' }));
    c.body.append(nav, ...TABS.map((t) => this.lists_[t.id]));
    host.append(c.root);
    this.show_('receptions');
    this.update(ctx.manager);
  }

  update(m: HamStationManager): void {
    this.heard_(m);
    transcriptList(m, this.transcriptHost_, null);
    this.rebuilders_.receptions.run(this.lists_.receptions.lastElementChild as HTMLElement, `${m.stateVersion}`, () => this.receptions_(m));
    this.rebuilders_.measurements.run(this.lists_.measurements, `${m.stateVersion}|${m.revision}`, () => this.measurements_(m));
    this.rebuilders_.contacts.run(this.lists_.contacts, `${m.stateVersion}`, () => this.contacts_(m));
    this.rebuilders_.notes.run(
      this.lists_.notes.lastElementChild as HTMLElement,
      `${m.notes().length}|${m.qsoNotes().length}|${this.ctx_.journal.length}|${m.events('brownout').length}`,
      () => this.notes_(m)
    );
  }

  dispose(): void {
    this.root_?.remove();
    this.root_ = null;
  }

  private show_(t: TabId): void {
    for (const x of TABS) {
      this.lists_[x.id].hidden = x.id !== t;
      this.tabBtns_[x.id].classList.toggle('active', x.id === t);
      this.tabBtns_[x.id].setAttribute('aria-selected', String(x.id === t));
    }
  }

  /** Each voice radio's last lines, so a later answer from the same station is not lost behind its best copy */
  private heard_(m: HamStationManager): void {
    for (const d of m.devices()) {
      if (m.heardOn(d.id).length === 0) continue;
      let list = this.heardHost_.querySelector<HTMLElement>(`[data-radio="${d.id}"]`);
      if (!list) {
        list = h('div', { 'data-radio': d.id, 'data-testid': tid('ham-log-heard', d.id) });
        this.heardHost_.append(h('div', { class: 'small text-secondary', text: `Last heard on ${d.label ?? d.id}, newest first` }), list);
      }
      heardList(m, list, d.id, LOG_HEARD_LINES, null);
    }
  }

  private empty_(host: HTMLElement, text: string): void {
    host.append(emptyLine(text));
  }

  private receptions_(m: HamStationManager): void {
    const host = this.lists_.receptions.lastElementChild as HTMLElement;
    const ids = new Set<string>([...Object.keys(m.transcripts()), ...m.config.emitters.map((e) => e.id), ...(m.config.remoteStations?.stations.map((s) => s.id) ?? [])]);
    const rows = [...ids]
      .flatMap((id) => m.getReception(id).map((r) => ({ id, r })))
      .sort((a, b) => b.r.seq - a.r.seq)
      .slice(0, 30);
    if (rows.length === 0) return this.empty_(host, 'No receptions logged yet.');
    const table = h('table', { class: 'hl-ledger' }, h('thead', {}, h('tr', {}, ...['Time', 'Source', 'Readable', 'SNR', 'Impairments'].map((t) => h('th', { text: t })))));
    const tb = h('tbody');
    for (const { id, r } of rows) {
      tb.append(
        h(
          'tr',
          { 'data-testid': tid('ham-log-reception', r.seq) },
          ...[`${fmt(r.tS, 0)} s`, emitterLabel(m, id), `${Math.round(r.intelligibility * 100)}%`, `${fmt(r.snrDb, 1)} dB`, r.impairments.join(', ') || '-'].map((t) =>
            h('td', { text: t })
          )
        )
      );
    }
    table.append(tb);
    host.append(table);
  }

  private measurements_(m: HamStationManager): void {
    const host = this.lists_.measurements;
    const rows = m.measurements().slice(-40).reverse();
    const resets = resetLines(m);
    if (resets.length > 0) {
      host.append(h('div', { class: 'hl-entry', 'data-testid': 'ham-log-reset', text: resets[resets.length - 1].text }));
      if (rows.length === 0) return;
    }
    if (rows.length === 0) return this.empty_(host, 'No measurements yet. Use the meters.');
    const table = h(
      'table',
      { class: 'hl-ledger' },
      h('thead', {}, h('tr', {}, ...['Instrument', 'Quantity', 'Value', 'Placement', 'Load', 'Status'].map((t) => h('th', { text: t }))))
    );
    const tb = h('tbody');
    for (const x of rows) {
      const cur = m.isCurrent(x);
      tb.append(
        h(
          'tr',
          { 'data-testid': tid('ham-log-measurement', x.id) },
          h('td', { text: x.instrument }),
          h('td', { text: x.quantity }),
          h('td', { text: x.context?.overload === true ? 'OL' : `${fmt(x.value, 3)} ${x.unit}` }),
          h('td', {
            text:
              Object.entries(x.placement)
                .map(([k, v]) => `${k}: ${v}`)
                .join(', ') || '-',
          }),
          h('td', { text: loadText(m, x) }),
          h('td', {}, stamp(cur ? 'current' : 'stale', cur ? 'good' : 'warn'))
        )
      );
    }
    table.append(tb);
    host.append(table);
  }

  private contacts_(m: HamStationManager): void {
    const host = this.lists_.contacts;
    const rows = m.contacts();
    if (rows.length === 0) return this.empty_(host, 'No contacts yet.');
    for (const c of rows) {
      host.append(
        h(
          'div',
          { class: 'hl-entry', 'data-testid': tid('ham-log-contact', c.id) },
          h('strong', { text: `${c.remoteCallsign} ` }),
          stamp(c.path),
          stamp(c.closed ? 'complete' : 'open', c.closed ? 'good' : 'open'),
          stamp(c.identified ? 'identified' : 'not identified', c.identified ? 'good' : 'warn'),
          h('div', { text: `${c.freqMHz.toFixed(4)} MHz ${c.mode}. Exchanged: ${c.exchanged.join(', ') || 'nothing yet'}. Heard them: ${c.playerHeardRemote ? 'yes' : 'no'}.` })
        )
      );
    }
  }

  private notes_(m: HamStationManager): void {
    const host = this.lists_.notes.lastElementChild as HTMLElement;
    // What the bench strip said (refusals, results) stays readable here after the toast has gone, newest first
    const said = [...this.ctx_.journal].reverse().map((j) => ({ tS: j.tS, text: j.text }));
    const all = [
      ...said,
      ...resetLines(m),
      ...m.notes().map((n) => ({ tS: n.tS, text: n.text })),
      ...m.qsoNotes().map((n: { tS?: number; text?: string }) => ({ tS: n.tS ?? 0, text: n.text ?? String(n) })),
    ];
    if (all.length === 0) return this.empty_(host, 'No notes yet.');
    for (const n of all.sort((a, b) => b.tS - a.tS)) host.append(h('div', { class: 'hl-entry', text: `[${fmt(n.tS, 0)} s] ${n.text}` }));
  }
}
