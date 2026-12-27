import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { FIELD_HELD, FIELD_OPEN, isCommandKey, isFieldTalk, itemOf, oncePerPress, tellHeld } from '@app/modal/field-talk';
import type { EvidenceLog, HypothesisEntry } from '@app/physical/evidence-log';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { escapeHtml } from '@app/physical/ui/plant-ui-helpers';
import { getSimulatedNowMs } from '@app/simulation/sim-time';
import { conclusionsOf, groupEntries, type NotebookNames, NotedReadings } from './field-notebook-entries';
import './field-notebook-page.css';
import type { CauseOption, HypothesisConfidence, HypothesisScope, NotebookTarget } from './field-notebook-panel';

/** What the page needs from the notebook panel, which owns the log, the choices and the saving */
export interface NotebookBook {
  getLog(): EvidenceLog | null;
  getTargets(scope: HypothesisScope): NotebookTarget[];
  getCauseOptions(): CauseOption[] | null;
  getRequirements(): string[][];
  addHypothesis(input: { scope: HypothesisScope; targetId: string; cause?: string; confidence: HypothesisConfidence; citedEntryIds: string[] }): HypothesisEntry | string;
  /** The page was put away by the player */
  onClosed(): void;
}

const TICK_MS = 250;
const NOTICE_MS = 3000;
/** Entries shown per equipment before "Show older" */
const ROWS_SHOWN = 5;

const SCOPE_TAB: Record<HypothesisScope, string> = {
  part: 'Part or cable',
  segment: 'Service path',
  power: 'Power supply',
  provider: 'Provider',
  endpoint: 'Far end',
};
const SURE: Record<HypothesisConfidence, string> = { low: 'not sure', medium: 'fairly sure', high: 'sure' };

type Picker = 'cause' | 'place' | 'sure';

/** HH:MM on the clock of the watch; without a running plant, minutes and seconds since the start */
function timeOf(tS: number): string {
  const nowS = PhysicalPlantService.plantOrNull()?.getTimeSeconds();
  if (nowS === undefined) {
    const s = Math.max(0, Math.floor(tS));

    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  return new Date(getSimulatedNowMs() - (nowS - tS) * 1000).toISOString().slice(11, 16);
}

/**
 * The notebook in the field view: one page beside the scene. It lists what the mission has recorded, in plain words
 * and by equipment; the player writes only the conclusion, as one sentence built from choices, and clicks the entries
 * that support it. It never says whether a conclusion is right.
 */
export class FieldNotebookPage {
  private readonly root_ = document.createElement('section');
  private readonly notice_ = document.createElement('div');
  private readonly noted_: NotedReadings;
  private readonly names_: NotebookNames;
  private isOpen_ = false;
  /** The notebook workspace of the Site tab asked for the page */
  private isWanted_ = false;
  private lastTick_ = 0;
  private noticeTimer_: ReturnType<typeof setTimeout> | null = null;
  private returnFocus_: HTMLElement | null = null;

  private readonly cited_ = new Set<string>();
  private readonly unfolded_ = new Set<string>();
  private picker_: Picker | null = null;
  private tab_: HypothesisScope = 'segment';
  private place_: { scope: HypothesisScope; id: string; label: string } | null = null;
  private cause_ = '';
  private sure_: HypothesisConfidence = 'medium';
  private message_ = '';
  private readonly painted_ = new Map<string, string>();

  private readonly press_ = oncePerPress(() => (this.isOpen_ ? this.close(true) : this.open()));

  constructor(private readonly book_: NotebookBook) {
    this.names_ = { equipment: (id) => this.equipment_(id), time: timeOf };
    this.noted_ = new NotedReadings(this.names_);
    this.root_.className = 'fnp';
    this.root_.hidden = true;
    this.root_.tabIndex = -1;
    this.root_.setAttribute('role', 'dialog');
    this.root_.setAttribute('aria-modal', 'false');
    this.root_.setAttribute('aria-label', 'Notebook');
    this.root_.innerHTML = `<header class="fnp-head"><h2>Notebook</h2><button type="button" class="fnp-close" data-do="close"><kbd aria-hidden="true">Esc</kbd>Put away</button></header>
      <div class="fnp-entries">
        <section class="fnp-group" data-field-note="storm" hidden>
          <h3>Thunderstorm near the post</h3>
          <p>Well before the storm, follow the site shutdown plan. If authorized, shut down equipment and disconnect its power, wired network and antenna leads at the designated indoor disconnects. Leave protective ground bonds in place.</p>
          <p>At thunder, stop outside work immediately. Leave cables and plugs alone. Shelter in a substantial building or an enclosed hard-topped vehicle with the windows closed. A tent is unsafe.</p>
          <p>Wait at least 30 minutes after the last thunder before returning. Restart the count if you hear thunder again.</p>
        </section>
        <section class="fnp-group" data-field-note="temperature" hidden>
          <h3>Hot dish, cold start</h3>
          <p>A hot dish slows down to protect itself. Check the air vents and nearby heat sources. A restart cannot remove a blockage. Restore airflow, let the dish cool and check service again.</p>
          <p>Cold batteries supply less usable energy. Allow a cold terminal time to warm up. A “Heating” message means snow melt is using power. Check the battery forecast.</p>
        </section>
        <details class="fnp-group" data-network-guide hidden>
          <summary>From the laptop outward</summary>
          <ol>
            <li>Laptop — Open NetProbe, then Network. Check that the laptop has an address.</li>
            <li>Cable or Wi-Fi — Check the port and latch or match the network name to the intended terminal.</li>
            <li>Router — Check for a reply from the router.</li>
            <li>Terminal — Check power and registration in its app.</li>
            <li>Sky — Check for obstructions in the dish’s view.</li>
            <li>Provider — Look for a restriction or outage in the portal.</li>
            <li>Service — Try an outside address, then a name. If only the name fails, check DNS. Test the actual task last.</li>
          </ol>
        </details>
        <div data-part="entries"></div>
      </div>
      <div class="fnp-conclusion" data-part="conclusion"></div>`;
    this.notice_.className = 'fnp-notice';
    this.notice_.setAttribute('role', 'status');
    this.root_.addEventListener('click', this.onClick_);
    this.root_.addEventListener('input', this.onInput_);
    this.root_.addEventListener('keydown', this.onPageKey_);
    document.addEventListener('keydown', this.onKey_, true);
    document.addEventListener(FIELD_OPEN, this.onOpenAsked_);
    document.addEventListener(FIELD_HELD, this.onHeld_);
    EventBus.getInstance().on(Events.UPDATE, this.onUpdate_);
  }

  destroy(): void {
    this.close(false);
    document.removeEventListener('keydown', this.onKey_, true);
    document.removeEventListener(FIELD_OPEN, this.onOpenAsked_);
    document.removeEventListener(FIELD_HELD, this.onHeld_);
    EventBus.getInstance().off(Events.UPDATE, this.onUpdate_);
    if (this.noticeTimer_ !== null) clearTimeout(this.noticeTimer_);
    this.root_.remove();
    this.notice_.remove();
  }

  /** The Site tab shows or leaves its notebook workspace. Called on every sync: only a change counts. */
  want(isWanted: boolean): void {
    if (this.isWanted_ === isWanted) return;
    this.isWanted_ = isWanted;
    if (isWanted) this.open();
    else this.close(false);
  }

  open(): void {
    if (this.isOpen_ || !this.book_.getLog()) return;
    this.isOpen_ = true;
    this.returnFocus_ = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    this.message_ = '';
    this.painted_.clear();
    this.hideNotice_();
    document.body.append(this.root_);
    this.root_.hidden = false;
    this.paint_();
    this.root_.querySelector('.fnp-entries')!.scrollTop = 0;
    this.root_.focus({ preventScroll: true });
    tellHeld('notebook');
  }

  /** @param isAnnounced false when something else was taken instead, or the tab went away */
  close(isAnnounced: boolean): void {
    if (!this.isOpen_) return;
    this.isOpen_ = false;
    this.picker_ = null;
    const hadFocus = this.root_.contains(document.activeElement);
    this.root_.hidden = true;
    this.root_.remove();
    if (hadFocus && this.returnFocus_?.isConnected) this.returnFocus_.focus({ preventScroll: true });
    this.returnFocus_ = null;
    if (isAnnounced) tellHeld(null);
    if (this.isWanted_) {
      this.isWanted_ = false;
      this.book_.onClosed();
    }
  }

  /** Bring the page and the "Noted" line up to date with the log */
  refresh(): void {
    const log = this.book_.getLog();
    if (!log) return;
    const line = this.noted_.next(log.entries());
    if (line && !this.isOpen_) this.showNotice_(line);
    if (this.isOpen_) this.paint_();
  }

  // ------------------------------------------------------------------ events

  private readonly onUpdate_ = (): void => {
    const now = performance.now();
    if (now - this.lastTick_ < TICK_MS || !isFieldTalk()) return;
    this.lastTick_ = now;
    this.refresh();
  };

  private readonly onOpenAsked_ = (event: Event): void => {
    if (itemOf(event) === 'notebook' && isFieldTalk()) this.press_();
  };

  private readonly onHeld_ = (event: Event): void => {
    const item = itemOf(event);
    // The clipboard is held beside the page, whichever came first
    if (item !== null && item !== 'notebook' && item !== 'clipboard') this.close(false);
  };

  private readonly onKey_ = (event: KeyboardEvent): void => {
    if (!isFieldTalk()) return;
    if (event.key === 'Escape' && this.isOpen_ && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      // One press puts one thing away: the clipboard listens on the same node
      event.stopImmediatePropagation();
      // One step back: first the open choice, then the page
      if (this.picker_) this.pick_(null);
      else this.close(true);
    } else if (event.key.toLowerCase() === 'n' && isCommandKey(event)) {
      event.preventDefault();
      this.press_();
    }
  };

  /** Tab stays with the page; arrow keys walk its buttons */
  private readonly onPageKey_ = (event: KeyboardEvent): void => {
    if (event.key === 'Tab') event.stopPropagation();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = [...this.root_.querySelectorAll<HTMLElement>('button, input, details:not([hidden]) > summary')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    event.stopPropagation();
    all[Math.min(all.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  private readonly onInput_ = (event: Event): void => {
    this.cause_ = (event.target as HTMLInputElement).value;
  };

  private readonly onClick_ = (event: Event): void => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-do]');
    if (!button) return;
    const value = button.dataset.value ?? '';
    switch (button.dataset.do) {
      case 'close':
        return this.close(true);
      case 'cite':
        this.message_ = '';
        if (!this.cited_.delete(value)) this.cited_.add(value);
        break;
      case 'older':
        this.unfolded_.add(value);
        break;
      case 'pick':
        return this.pick_(this.picker_ === value ? null : (value as Picker));
      case 'tab':
        this.tab_ = value as HypothesisScope;
        break;
      case 'cause':
        this.cause_ = value;

        return this.pick_(null);
      case 'place':
        this.place_ = { scope: this.tab_, id: value, label: button.textContent ?? '' };

        return this.pick_(null);
      case 'sure':
        this.sure_ = value as HypothesisConfidence;

        return this.pick_(null);
      case 'clear':
        this.cited_.clear();
        break;
      case 'save':
        this.save_();
        break;
    }
    this.paint_();
  };

  /** Open one choice, or none; the keyboard goes along */
  private pick_(picker: Picker | null): void {
    const from = this.picker_;
    this.picker_ = picker;
    this.message_ = '';
    this.paint_();
    if (picker)
      (this.root_.querySelector<HTMLElement>('.fnp-options [aria-pressed="true"]') ?? this.root_.querySelector<HTMLElement>('.fnp-options button, .fnp-options input'))?.focus();
    else if (from) this.root_.querySelector<HTMLElement>(`[data-do="pick"][data-value="${from}"]`)?.focus();
  }

  private save_(): void {
    const options = this.book_.getCauseOptions();
    if (options && !this.cause_) {
      this.message_ = 'Choose a cause first.';

      return;
    }
    if (!this.place_) {
      this.message_ = 'Choose a place first.';

      return;
    }
    const entry = this.book_.addHypothesis({
      scope: this.place_.scope,
      targetId: this.place_.id,
      cause: this.cause_,
      confidence: this.sure_,
      citedEntryIds: [...this.cited_],
    });
    if (typeof entry === 'string') {
      this.message_ = 'Choose a place first.';

      return;
    }
    this.cited_.clear();
    this.cause_ = '';
    this.picker_ = null;
    this.message_ = `Written down at ${timeOf(entry.tS)}.`;
    this.paint_();
    this.root_.querySelector('.fnp-entries')!.scrollTop = 0;
  }

  // ----------------------------------------------------------------- the page

  private equipment_(id: string): { id: string; label: string; plug?: string } {
    const plant = PhysicalPlantService.plantOrNull();
    const owner = plant?.getConfig().connectors?.find((c) => c.id === id)?.partId ?? id;
    const label = plant?.getLabel(owner) ?? owner;
    if (label !== owner) return { id: owner, label, ...(owner === id ? {} : { plug: plant?.getLabel(id) }) };
    const known = [...this.book_.getTargets('segment'), ...this.book_.getTargets('part')].find((t) => t.id === owner);

    return { id: owner, label: known?.label ?? 'Other notes' };
  }

  private paint_(): void {
    const log = this.book_.getLog();
    if (!this.isOpen_ || !log) return;
    const config = PhysicalPlantService.plantOrNull()?.getConfig();
    this.root_.querySelector<HTMLElement>('[data-field-note="storm"]')!.hidden = !config?.siteInspection;
    this.root_.querySelector<HTMLElement>('[data-field-note="temperature"]')!.hidden = !config?.events?.some((e) => e.actions.some((a) => a.kind === 'block-airflow'));
    const guide = this.root_.querySelector<HTMLElement>('[data-network-guide]')!;
    const showGuide = config?.service?.paths.some((path) => path.laptop) ?? false;
    if (guide.hidden === showGuide) guide.hidden = !showGuide;
    this.put_('entries', this.entriesHtml_(log));
    this.put_('conclusion', this.conclusionHtml_());
  }

  /** Replace a part of the page only when it changed, keeping the place of the reader and the keyboard */
  private put_(part: string, html: string): void {
    if (this.painted_.get(part) === html) return;
    this.painted_.set(part, html);
    const host = this.root_.querySelector<HTMLElement>(`[data-part="${part}"]`)!;
    const at = document.activeElement instanceof HTMLElement && host.contains(document.activeElement) ? document.activeElement : null;
    const key = at?.dataset.do === undefined ? null : [at.dataset.do, at.dataset.value ?? ''];
    const top = host.scrollTop;
    host.innerHTML = html;
    host.scrollTop = top;
    if (key) {
      const same = [...host.querySelectorAll<HTMLElement>('[data-do]')].find((el) => el.dataset.do === key[0] && (el.dataset.value ?? '') === key[1]);
      (same ?? this.root_).focus({ preventScroll: true });
    }
  }

  private entriesHtml_(log: EvidenceLog): string {
    const entries = log.entries();
    const groups = groupEntries(entries, this.names_);
    const written = conclusionsOf(entries);
    const conclusions =
      written.length === 0
        ? ''
        : `<section class="fnp-group"><h3>My conclusions</h3><ul>${written.map((h) => `<li class="fnp-row fnp-row--mine"><time>${timeOf(h.tS)}</time><span>${escapeHtml(this.sentenceOf_(h))}</span></li>`).join('')}</ul></section>`;
    if (groups.length === 0 && !conclusions) return '<p class="fnp-empty">Nothing noted yet. What you inspect, measure or change is written here.</p>';

    return (
      conclusions +
      groups
        .map((g) => {
          const shown = this.unfolded_.has(g.id) ? g.rows : g.rows.filter((r, i) => i < ROWS_SHOWN || this.cited_.has(r.id));
          const hidden = g.rows.length - shown.length;
          const rows = shown
            .map((r, i) => {
              const isCited = this.cited_.has(r.id);
              const time = i > 0 && shown[i - 1].time === r.time ? `<time class="fnp-same">${r.time}</time>` : `<time>${r.time}</time>`;

              return `<li><button type="button" class="fnp-row" data-do="cite" data-value="${escapeHtml(r.id)}" aria-pressed="${isCited}">${time}<span>${escapeHtml(r.text)}${r.source ? `<small>${escapeHtml(r.source)}</small>` : ''}</span></button></li>`;
            })
            .join('');

          return `<section class="fnp-group"><h3>${escapeHtml(g.label)}</h3><ul>${rows}</ul>${hidden > 0 ? `<button type="button" class="fnp-link" data-do="older" data-value="${escapeHtml(g.id)}">Show ${hidden} older</button>` : ''}</section>`;
        })
        .join('')
    );
  }

  private sentenceOf_(h: HypothesisEntry): string {
    const cause = this.book_.getCauseOptions()?.find((c) => c.id === h.claim.cause)?.label ?? (h.claim.cause === 'other' ? 'Something else' : h.claim.cause);
    const place = this.book_.getTargets(h.claim.scope).find((t) => t.id === h.claim.targetId)?.label ?? h.claim.targetId;
    const n = h.citedEntryIds.length;

    return `${cause ? `${cause}, at ${place}` : place} (${SCOPE_TAB[h.claim.scope].toLowerCase()}). I am ${SURE[h.confidence]}. Based on ${n === 0 ? 'no entries' : n === 1 ? '1 entry' : `${n} entries`}.`;
  }

  private conclusionHtml_(): string {
    const options = this.book_.getCauseOptions();
    const cause = options ? (options.find((o) => o.id === this.cause_)?.label ?? (this.cause_ === 'other' ? 'Something else' : '')) : this.cause_;
    const word = (picker: Picker, text: string, empty: string): string =>
      `<button type="button" class="fnp-word${text ? '' : ' fnp-word--empty'}" data-do="pick" data-value="${picker}" aria-expanded="${this.picker_ === picker}">${escapeHtml(text || empty)}</button>`;
    const n = this.cited_.size;
    const place = this.place_ ? `${this.place_.label} (${SCOPE_TAB[this.place_.scope].toLowerCase()})` : '';

    return `<h3>My conclusion</h3>
      <p class="fnp-sentence">I suspect ${word('cause', cause, 'choose a cause')} at ${word('place', place, 'choose a place')}. I am ${word('sure', SURE[this.sure_], '')}.</p>
      ${this.pickerHtml_(options)}
      <div class="fnp-basis"><span>${n === 0 ? 'Click the entries that support it.' : `Based on ${n === 1 ? '1 entry' : `${n} entries`}.`}</span>${n > 0 ? '<button type="button" class="fnp-link" data-do="clear">Clear</button>' : ''}
        <button type="button" class="fnp-save" data-do="save">Write it down</button></div>
      ${this.message_ ? `<p class="fnp-message" role="status">${escapeHtml(this.message_)}</p>` : ''}${this.needsHtml_()}`;
  }

  private pickerHtml_(options: CauseOption[] | null): string {
    if (!this.picker_) return '';
    const list = (what: string, items: { id: string; label: string }[], chosen: string | undefined): string =>
      items.map((o) => `<button type="button" data-do="${what}" data-value="${escapeHtml(o.id)}" aria-pressed="${o.id === chosen}">${escapeHtml(o.label)}</button>`).join('');
    if (this.picker_ === 'sure') {
      const items = (Object.keys(SURE) as HypothesisConfidence[]).map((id) => ({ id, label: SURE[id] }));

      return `<div class="fnp-options" role="group" aria-label="How sure are you?">${list('sure', items, this.sure_)}</div>`;
    }
    if (this.picker_ === 'cause') {
      if (!options)
        return `<div class="fnp-options" role="group" aria-label="Cause"><input type="text" data-do="cause-text" aria-label="Cause" value="${escapeHtml(this.cause_)}" /><button type="button" data-do="pick" data-value="cause">Done</button></div>`;

      return `<div class="fnp-options" role="group" aria-label="Cause">${list('cause', [...options, { id: 'other', label: 'Something else' }], this.cause_)}</div>`;
    }
    const scopes = (Object.keys(SCOPE_TAB) as HypothesisScope[]).filter((s) => this.book_.getTargets(s).length > 0);
    const tab = scopes.includes(this.tab_) ? this.tab_ : scopes[0];
    this.tab_ = tab ?? this.tab_;

    return `<div class="fnp-tabs" role="group" aria-label="Kind of place">${scopes.map((s) => `<button type="button" data-do="tab" data-value="${s}" aria-pressed="${s === tab}">${SCOPE_TAB[s]}</button>`).join('')}</div>
      <div class="fnp-options" role="group" aria-label="Place">${list('place', this.book_.getTargets(this.tab_), this.place_?.scope === this.tab_ ? this.place_.id : undefined)}</div>`;
  }

  /** What the mission asks a conclusion to rest on, as the earlier notebook lists it */
  private needsHtml_(): string {
    const routes = this.book_.getRequirements();
    if (routes.length === 0) return '';
    const list = (lines: string[]): string => `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`;

    return `<details class="fnp-needs"${this.isNeedsOpen_() ? ' open' : ''}><summary>What it should rest on</summary>${routes.map((r, i) => `${routes.length > 1 ? `<p>${i === 0 ? 'Either' : 'Or'}</p>` : ''}${list(r)}`).join('')}</details>`;
  }

  private isNeedsOpen_(): boolean {
    return this.root_.querySelector<HTMLDetailsElement>('.fnp-needs')?.open === true;
  }

  // ----------------------------------------------------------------- "Noted"

  private showNotice_(line: string): void {
    if (!this.notice_.isConnected) document.body.append(this.notice_);
    this.notice_.textContent = line;
    this.notice_.classList.remove('fnp-notice--on');
    // Restarts the entrance when a second line follows the first
    void this.notice_.offsetWidth;
    this.notice_.classList.add('fnp-notice--on');
    if (this.noticeTimer_ !== null) clearTimeout(this.noticeTimer_);
    this.noticeTimer_ = setTimeout(() => this.hideNotice_(), NOTICE_MS);
  }

  private hideNotice_(): void {
    if (this.noticeTimer_ !== null) clearTimeout(this.noticeTimer_);
    this.noticeTimer_ = null;
    this.notice_.classList.remove('fnp-notice--on');
    this.notice_.textContent = '';
  }
}
