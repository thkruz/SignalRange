import { htmlToParagraphs } from '@app/ham/ui/panels/plain-text';
import { ObjectivesManager } from '@app/objectives';
import { ScenarioManager } from '@app/scenario-manager';
import { handleChecklistClick } from '../../checklist-actions';

/** Buttons in the rows that open a window of the game */
const WINDOW_BUTTONS = '.condition-form-btn, .condition-quiz-btn, .condition-hint-btn';

/**
 * ClipboardCover - The first sheet on the clipboard: the shift package (what this shift is) over the
 * printed task sheet (the live objectives checklist, tick boxes read-only).
 */
export class ClipboardCover {
  readonly element: HTMLElement;
  private readonly checklist_: HTMLElement;
  private lastHtml_ = '';
  /** The open row and Next text the sheet last scrolled to: folding or unfolding a row re-renders but must not move the paper */
  private lastNextKey_ = '';
  private timer_: number | null = null;
  private readonly written_: boolean;
  private readonly held_: boolean;
  private readonly beforeWindow_?: () => void;
  private readonly boundClick_: (e: Event) => void = (e) => this.onClick_(e);
  private readonly boundKey_: (e: KeyboardEvent) => void = (e) => this.onKey_(e);

  /**
   * @param options.registerOpened false when the cover is only a second place to read the task list (the C3 logbook
   * front page): looking at it must not count as opening the checklist window
   * @param options.registerBrief true when the cover shows the brief text: reading it counts as reading the mission
   * brief (the same opened-box state the brief window sets)
   * @param options.written true for the logbook front page: the row state suffix ("- Locked") is dropped, the ticks say it
   * @param options.held true for the clipboard held up in the scene: a plain form; the state of a row is said to screen
   * readers and shown by its look, and the sheet is kept while the clipboard is down
   * @param options.beforeWindow called before a row opens a window of the game
   */
  constructor(options: { registerOpened?: boolean; registerBrief?: boolean; written?: boolean; held?: boolean; beforeWindow?: () => void } = {}) {
    this.written_ = options.written === true;
    this.held_ = options.held === true;
    this.beforeWindow_ = options.beforeWindow;
    this.element = document.createElement('section');
    this.element.className = 'cbk-cover';
    this.element.setAttribute('aria-label', 'Cover sheet');
    const head = document.createElement('header');
    head.className = 'cbk-cover-head';
    const data = ScenarioManager.getInstance().data;
    const kicker = document.createElement('p');
    kicker.className = 'cbk-kicker';
    kicker.textContent = this.held_ ? 'Shift task sheet' : 'Shift package';
    const title = document.createElement('h2');
    title.textContent = data?.title ?? 'Shift package';
    head.append(kicker, title);
    if (data?.subtitle) {
      const sub = document.createElement('p');
      sub.className = 'cbk-subtitle';
      sub.textContent = data.subtitle;
      head.append(sub);
    }
    if (data?.description) {
      // Scenario descriptions carry <br/> and <p> markup: each block becomes its own paragraph, as text
      for (const part of htmlToParagraphs(data.description)) {
        const desc = document.createElement('p');
        desc.className = 'cbk-brief';
        desc.textContent = part;
        head.append(desc);
      }
    }
    const tasks = document.createElement('h3');
    tasks.className = 'cbk-tasks-title';
    tasks.textContent = this.held_ ? 'Tasks' : 'Task sheet';
    this.checklist_ = document.createElement('section');
    this.checklist_.className = 'cbk-checklist';
    this.element.append(head, tasks, this.checklist_);
    this.checklist_.addEventListener('click', this.boundClick_);
    this.checklist_.addEventListener('keydown', this.boundKey_);
    // Scenarios may track the checklist being looked at
    if (options.registerOpened !== false) ObjectivesManager.registerOpenedBox('checklist');
    if (options.registerBrief) ObjectivesManager.registerOpenedBox('mission-brief');
    this.refresh();
    this.timer_ = window.setInterval(() => {
      if (!this.held_ || this.element.isConnected) this.refresh();
    }, 1000);
  }

  dispose(): void {
    if (this.timer_ !== null) window.clearInterval(this.timer_);
    this.timer_ = null;
    this.checklist_.removeEventListener('click', this.boundClick_);
    this.checklist_.removeEventListener('keydown', this.boundKey_);
    this.element.remove();
  }

  private onClick_(e: Event): void {
    if ((e.target as HTMLElement).closest(WINDOW_BUTTONS)) this.beforeWindow_?.();
    handleChecklistClick(e, true);
    // The capture listener in markup-listeners.ts has already toggled the row; mirror it for assistive tech
    const header = (e.target as HTMLElement).closest<HTMLElement>('.objective-header');
    if (header) this.syncExpanded_(header);
  }

  /** Objective headers act as buttons: Enter and Space fold and unfold the row */
  private onKey_(e: KeyboardEvent): void {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const header = (e.target as HTMLElement).closest<HTMLElement>('.objective-header');
    if (!header || e.target !== header) return;
    e.preventDefault();
    header.click();
  }

  private syncExpanded_(header: HTMLElement): void {
    header.setAttribute('aria-expanded', String(!header.parentElement?.classList.contains('collapsed')));
  }

  /** Read the tasks again (once a second by itself) */
  refresh(): void {
    const objectives = ObjectivesManager.getInstance();
    objectives.syncCollapsedStatesFromDOM(this.checklist_);
    const html = objectives.generateHtmlChecklist();
    if (html === this.lastHtml_) return;
    this.lastHtml_ = html;
    // The refresh replaces the markup: keep the keyboard focus on the same objective header
    const active = document.activeElement;
    const focusedId =
      active instanceof HTMLElement && this.checklist_.contains(active) && active.classList.contains('objective-header') ? active.parentElement?.dataset.objectiveId : undefined;
    this.checklist_.innerHTML = html;
    for (const header of this.checklist_.querySelectorAll<HTMLElement>('.objective-header')) {
      header.setAttribute('role', 'button');
      header.tabIndex = 0;
      this.syncExpanded_(header);
      if (this.written_) {
        for (const node of [...header.childNodes]) if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').startsWith(' - ')) node.remove();
      }
      if (this.held_) {
        for (const node of [...header.childNodes]) {
          if (node.nodeType !== Node.TEXT_NODE || !(node.textContent ?? '').startsWith(' - ')) continue;
          const state = document.createElement('span');
          state.className = 'visually-hidden';
          state.textContent = header.parentElement?.classList.contains('locked') ? ', later' : `, ${(node.textContent ?? '').slice(3).trim().toLowerCase()}`;
          node.replaceWith(state);
        }
      }
      if (focusedId && header.parentElement?.dataset.objectiveId === focusedId) header.focus({ preventScroll: true });
    }
    // The sheet is a short scrolling page: bring the open row's "Next:" instruction fully onto the paper, or its tail sits cut off under the board edge.
    // Only when that line is new (another open row or new Next text): a row the player folds or unfolds re-renders the markup but never moves the paper.
    const nextEl = this.checklist_.querySelector<HTMLElement>('.objective-item.active .condition-next');
    const nextKey = nextEl ? `${nextEl.closest<HTMLElement>('.objective-item')?.dataset.objectiveId ?? ''}|${nextEl.textContent ?? ''}` : '';
    // A folded active row hides its Next line: leave the key unset so unfolding it brings the line into view
    const hidden = !nextEl || nextEl.closest('.objective-item')?.classList.contains('collapsed');
    if (hidden) {
      if (!nextEl) this.lastNextKey_ = '';

      return;
    }
    if (nextKey === this.lastNextKey_) return;
    this.lastNextKey_ = nextKey;
    // (After layout: at construction the sheet is not on screen yet, so an immediate scroll does nothing.)
    window.requestAnimationFrame(() => {
      if (nextEl.isConnected) nextEl.scrollIntoView?.({ block: 'nearest' });
    });
  }
}
