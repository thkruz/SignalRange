import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { fillDialogTokens } from '@app/modal/dialog-tokens';
import { ScenarioManager } from '@app/scenario-manager';
import { conditionLabel, tabGateLabel } from './condition-label';
import { isTabGate } from './condition-semantics';
import type { ObjectiveState } from './objective-types';
import { ObjectivesManager } from './objectives-manager';
import './objective-line.css';

/** How long the line stays, and the check mark line of a finished objective before the next one */
export const LINE_MS = 7000;
export const DONE_MS = 2600;
const FADE_MS = 400;
const POLL_MS = 250;

export interface ObjectiveLineText {
  title: string;
  /** What to do next, in the checklist's own words; empty when nothing is open */
  next: string;
  /** Further objectives open at the same time */
  more: number;
}

/** What the task list shows for the first open objective: only text the player can read there already */
export function objectiveLineText(states: readonly ObjectiveState[]): ObjectiveLineText | null {
  const open = states.filter((s) => s.isActive && !s.isCompleted && !s.isFailed);
  if (open.length === 0) return null;
  const { objective, conditionStates } = open[0];
  let next = '';
  for (const { condition, isMaintenanceComplete } of conditionStates) {
    const isGate = isTabGate(condition, objective);
    if (isMaintenanceComplete || (condition.hidden && !isGate)) continue;
    if (condition.next) next = fillDialogTokens(condition.next).replace(/^\p{Ll}/u, (c) => c.toUpperCase());
    else next = condition.hidden && condition.params?.tab ? tabGateLabel(condition.params.tab) : fillDialogTokens(conditionLabel(condition));
    break;
  }

  return { title: fillDialogTokens(objective.title), next, more: open.length - 1 };
}

const isTextField = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement ||
  el instanceof HTMLSelectElement ||
  (el instanceof HTMLInputElement && !/^(?:checkbox|radio|button|submit)$/u.test(el.type)) ||
  (el as HTMLElement | null)?.isContentEditable === true;

/**
 * ObjectiveLine - In an immersive field mission the current task is one line at the top left. It comes when the task or its
 * next step changes, stays about seven seconds and fades; O or Tab brings it back.
 */
export class ObjectiveLine {
  private static instance_: ObjectiveLine | null = null;
  private readonly root_ = document.createElement('div');
  private key_ = '';
  /** Titles of finished objectives still to be told */
  private readonly done_: string[] = [];
  private isWaiting_ = false;
  private until_ = 0;
  private hideAt_ = 0;
  private readonly timer_: number;

  static install(): void {
    ObjectiveLine.dispose();
    if (ScenarioManager.getInstance().settings?.isFieldImmersive) ObjectiveLine.instance_ = new ObjectiveLine();
  }

  static dispose(): void {
    ObjectiveLine.instance_?.dispose_();
    ObjectiveLine.instance_ = null;
  }

  private constructor() {
    this.root_.className = 'objective-line';
    this.root_.setAttribute('role', 'status');
    this.root_.setAttribute('aria-live', 'polite');
    this.root_.setAttribute('aria-atomic', 'true');
    document.body.append(this.root_);
    EventBus.getInstance().on(Events.OBJECTIVE_COMPLETED, this.onDone_);
    document.addEventListener('keydown', this.onKey_, true);
    this.timer_ = window.setInterval(() => this.tick_(), POLL_MS);
  }

  private dispose_(): void {
    window.clearInterval(this.timer_);
    EventBus.getInstance().off(Events.OBJECTIVE_COMPLETED, this.onDone_);
    document.removeEventListener('keydown', this.onKey_, true);
    this.root_.remove();
  }

  private readonly onDone_ = ({ objectiveId }: { objectiveId: string }): void => {
    const state = this.states_().find((s) => s.objective.id === objectiveId);
    if (state) this.done_.push(fillDialogTokens(state.objective.title));
  };

  private readonly onKey_ = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || isTextField(document.activeElement)) return;
    if (e.key !== 'Tab' && e.key.toLowerCase() !== 'o') return;
    this.isWaiting_ = true;
    this.tick_();
  };

  private states_(): readonly ObjectiveState[] {
    return ObjectivesManager.hasInstance() ? ObjectivesManager.getInstance().getObjectiveStates() : [];
  }

  private tick_(): void {
    const now = Date.now();
    const text = objectiveLineText(this.states_());
    const key = text ? `${text.title}|${text.next}|${text.more}` : '';
    if (key !== this.key_) {
      this.key_ = key;
      this.isWaiting_ = key !== '';
    }
    // Behind a window nobody would read it: it waits until the player is back in the scene
    if (document.hidden || this.isCovered_()) {
      // Somebody began to speak while the task was up: it is told again afterwards
      if (this.hideAt_ > now && this.root_.classList.contains('is-open')) {
        this.isWaiting_ = true;
        this.hideAt_ = now;
        this.root_.classList.remove('is-shown');
      }

      return;
    }
    if (this.until_ > now) return;
    const done = this.done_.shift();
    if (done !== undefined) {
      this.paint_('is-done', done, '');
      this.until_ = now + DONE_MS;
      this.hideAt_ = this.until_;

      return;
    }
    if (this.isWaiting_ && text) {
      this.isWaiting_ = false;
      this.paint_('is-open', text.title, text.next, text.more);
      this.hideAt_ = now + LINE_MS;

      return;
    }
    if (this.hideAt_ && now >= this.hideAt_) {
      this.root_.classList.remove('is-shown');
      // Empty again, so that the same words are announced when they come back
      if (now >= this.hideAt_ + FADE_MS) {
        this.root_.replaceChildren();
        this.hideAt_ = 0;
      }
    }
  }

  private isCovered_(): boolean {
    return [...document.querySelectorAll<HTMLElement>('.modal, dialog[open], .dialog-overlay.dialog-visible, .is-loading-3d')].some((el) => el.getClientRects().length > 0);
  }

  private paint_(state: 'is-done' | 'is-open', title: string, next: string, more = 0): void {
    const part = (tag: string, name: string, text: string): HTMLElement => {
      const el = document.createElement(tag);
      el.className = `objective-line-${name}`;
      el.textContent = text;

      return el;
    };
    const parts = [part('strong', 'title', title)];
    if (state === 'is-done') {
      const said = part('span', 'said', 'Done: ');
      said.classList.add('visually-hidden');
      parts.unshift(said);
    }
    if (next) parts.push(part('span', 'next', next));
    if (more > 0) {
      const count = part('span', 'more', `+${more}`);
      count.setAttribute('aria-label', `and ${more} more open`);
      count.setAttribute('role', 'text');
      parts.push(count);
    }
    this.root_.replaceChildren(...parts);
    this.root_.className = `objective-line is-shown ${state}`;
  }
}
