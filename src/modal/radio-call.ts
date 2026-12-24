import { EventBus } from '@app/events/event-bus';
import { Events, type QuizPendingData, type QuizShowData } from '@app/events/events';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { escapeHtml } from '@app/physical/ui/plant-ui-helpers';
import { ScenarioManager } from '@app/scenario-manager';
import { SimClock } from '@app/simulation/sim-clock';
import { Character, CharacterNames, CharacterTitles, Emotion } from './character-enum';
import { renderCharacterPortrait } from './character-portrait';
import { DialogHistoryManager } from './dialog-history-manager';
import { DialogManager } from './dialog-manager';
import { FIELD_CHANNELS, FIELD_HELD, FIELD_OPEN, isCommandKey, isFieldTalk, itemOf, oncePerPress, tellHeld } from './field-talk';
import { PendingQuizIndicator } from './pending-quiz-indicator';
import { optionOrder, QuizAttempt } from './quiz-attempt';
import { QuizManager } from './quiz-manager';
import './radio-call.css';

/**
 * - `idle`: nobody is calling
 * - `ringing`: somebody calls; the player goes on working until they answer
 * - `open`: the question and the replies
 * - `lowered`: the call was taken and put aside, the person waits
 * - `answered`: the person's answer to the right reply, until the player ends the call
 * - `log`: no call; the radio shows what was said last
 */
type Phase = 'idle' | 'ringing' | 'open' | 'lowered' | 'answered' | 'log';

const LOG_LINES = 4;
const RING_CHECK_MS = 250;

const firstName = (character: Character): string => CharacterNames[character].split(' ')[0];

/** Who leads each site, for a question that names nobody */
const SITE_LEAD: Record<'camp' | 'forward', Character> = { camp: Character.MAREK_DOMANSKI, forward: Character.IRENA_MAZUR };

/**
 * Who asks a mission question on the radio. A question marked as a knowledge check or a notice names no person: then it is
 * the person who speaks about that objective, else the lead of the site.
 */
export function callerOf(asked: Character | undefined, objectiveId: string | undefined): Character {
  const isPerson = (character: Character | undefined): character is Character => character !== undefined && character !== Character.SYSTEM && character !== Character.NOTICE;
  const { data, settings } = ScenarioManager.getInstance();
  const speaker = objectiveId === undefined ? undefined : data?.dialogClips?.objectives?.[objectiveId]?.character;
  const site = settings?.physicalPlant?.site?.mode;

  return [asked, speaker, site && SITE_LEAD[site]].find(isPerson) ?? Character.CHARLIE_BROOKS;
}

const keyCap = (key: string): string => `<kbd class="radio-key" aria-hidden="true">${key}</kbd>`;

/** Name and role line, the same on a call and on a spoken line */
export function speakerHtml(character: Character, emotion: Emotion = Emotion.CONFIDENT): string {
  return `<div class="radio-speaker">${renderCharacterPortrait(character, emotion, { className: 'radio-portrait', alt: '' })}
    <div class="radio-who"><span class="radio-name">${escapeHtml(CharacterNames[character])}</span><span class="radio-role">${escapeHtml(CharacterTitles[character])}</span></div></div>`;
}

/**
 * The field view's way to ask a mission question: a person calls on the radio and the player answers. It shows the quiz
 * that QuizManager holds and answers through QuizAttempt, like the quiz box, so points and state are the same.
 */
export class RadioCall {
  private static instance_: RadioCall | null = null;

  private phase_: Phase = 'idle';
  private caller_: Character = Character.CHARLIE_BROOKS;
  private attempt_: QuizAttempt | null = null;
  /** Answer order per question: taking a call again must not shuffle the replies */
  private order_: { key: string; order: number[] } | null = null;
  private ringTimer_: ReturnType<typeof setInterval> | null = null;
  private returnFocus_: HTMLElement | null = null;
  private readonly root_: HTMLDivElement;
  private readonly notice_: HTMLButtonElement;
  private readonly panel_: HTMLElement;
  private readonly press_ = oncePerPress(() => this.toggle_());

  private constructor() {
    this.root_ = document.createElement('div');
    this.root_.className = 'radio-call';
    this.root_.dataset.phase = 'idle';
    this.root_.innerHTML = `<div class="radio-notice-line" role="status"><button type="button" class="radio-notice" hidden></button></div>
      <section class="radio-panel" role="dialog" aria-modal="false" aria-label="Radio" tabindex="-1" hidden></section>`;
    this.notice_ = this.root_.querySelector<HTMLButtonElement>('.radio-notice')!;
    this.panel_ = this.root_.querySelector<HTMLElement>('.radio-panel')!;
    this.notice_.addEventListener('click', () => this.take_());
    this.panel_.addEventListener('click', this.onPanelClick_);
    this.panel_.addEventListener('keydown', this.onPanelKey_);

    const bus = EventBus.getInstance();
    bus.on(Events.QUIZ_PENDING, this.onPending_);
    bus.on(Events.QUIZ_SHOW, this.onShow_);
    document.addEventListener('keydown', this.onKey_, true);
    document.addEventListener(FIELD_OPEN, this.onOpenAsked_);
    document.addEventListener(FIELD_HELD, this.onHeld_);
  }

  static getInstance(): RadioCall {
    RadioCall.instance_ ??= new RadioCall();

    return RadioCall.instance_;
  }

  /** A question or the answer to it is on screen (the mission debrief waits for this) */
  static isTalking(): boolean {
    const phase = RadioCall.instance_?.phase_;

    return phase === 'open' || phase === 'answered';
  }

  static destroy(): void {
    const call = RadioCall.instance_;
    if (!call) return;
    RadioCall.instance_ = null;
    call.stopRing_();
    const bus = EventBus.getInstance();
    bus.off(Events.QUIZ_PENDING, call.onPending_);
    bus.off(Events.QUIZ_SHOW, call.onShow_);
    document.removeEventListener('keydown', call.onKey_, true);
    document.removeEventListener(FIELD_OPEN, call.onOpenAsked_);
    document.removeEventListener(FIELD_HELD, call.onHeld_);
    call.root_.remove();
  }

  // ------------------------------------------------------------------ events

  private readonly onPending_ = (_data: QuizPendingData): void => {
    if (!isFieldTalk()) return;
    this.stopRing_();
    const from = Date.now() + PendingQuizIndicator.getInitialDelayMs();
    // Nobody calls while somebody is already speaking
    this.ringTimer_ = setInterval(() => {
      if (Date.now() < from || DialogManager.getInstance().isBusy() || SimClock.isPaused('menu')) return;
      this.stopRing_();
      if (this.phase_ === 'idle' || this.phase_ === 'log') this.ring_('ringing');
    }, RING_CHECK_MS);
  };

  private readonly onShow_ = (quiz: QuizShowData): void => {
    if (!isFieldTalk()) return;
    this.stopRing_();
    this.attempt_ = new QuizAttempt(quiz);
    this.caller_ = callerOf(quiz.character, quiz.objectiveId);
    const key = `${quiz.objectiveId}:${quiz.conditionIndex}`;
    if (this.order_?.key !== key) this.order_ = { key, order: optionOrder(quiz) };
    this.renderQuestion_();
    this.open_('open');
  };

  private readonly onOpenAsked_ = (event: Event): void => {
    if (itemOf(event) === 'radio' && isFieldTalk() && !DialogManager.getInstance().isShowing()) this.press_();
  };

  /** Something else was taken in the hand: the radio goes down, the person waits */
  private readonly onHeld_ = (event: Event): void => {
    const item = itemOf(event);
    if (item !== null && item !== 'radio' && item !== 'clipboard') this.lower_(false);
  };

  private readonly onKey_ = (event: KeyboardEvent): void => {
    if (!isFieldTalk() || !isCommandKey(event) || DialogManager.getInstance().isShowing() || SimClock.isPaused('menu')) return;
    const key = event.key.toLowerCase();
    if (key === 'escape' && this.isOpen_()) {
      event.preventDefault();
      // One press puts one thing away: the clipboard listens on the same node
      event.stopImmediatePropagation();
      this.lower_(true);
    } else if (key === 'r' || (key === 'f' && (this.phase_ === 'ringing' || this.phase_ === 'lowered'))) {
      event.preventDefault();
      this.press_();
    }
  };

  private readonly onPanelKey_ = (event: KeyboardEvent): void => {
    // Tab walks the replies here; it does not show what is usable in the scene behind
    if (event.key === 'Tab') event.stopPropagation();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...this.panel_.querySelectorAll<HTMLButtonElement>('.radio-reply:not(:disabled), .radio-continue')];
    if (buttons.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    buttons[at < 0 ? (step > 0 ? 0 : buttons.length - 1) : (at + step + buttons.length) % buttons.length].focus();
  };

  private readonly onPanelClick_ = (event: Event): void => {
    const button = (event.target as HTMLElement).closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.reply !== undefined) this.reply_(Number(button.dataset.reply), button);
    else {
      this.lower_(true);
      if (button.classList.contains('radio-channels')) document.dispatchEvent(new CustomEvent(FIELD_CHANNELS));
    }
  };

  // ------------------------------------------------------------------- steps

  private isOpen_(): boolean {
    return this.phase_ === 'open' || this.phase_ === 'answered' || this.phase_ === 'log';
  }

  /** The radio key or hint: pick it up, or put it down again */
  private toggle_(): void {
    if (this.isOpen_()) this.lower_(true);
    else if (this.phase_ === 'ringing' || this.phase_ === 'lowered') this.take_();
    else this.openLog_();
  }

  private take_(): void {
    // Shows the question through QUIZ_SHOW, as every other way of opening a quiz does
    QuizManager.getInstance().reopenPendingQuiz();
  }

  private ring_(phase: 'ringing' | 'lowered'): void {
    const quizzes = QuizManager.getInstance();
    this.caller_ = callerOf(quizzes.getPendingCharacter(), quizzes.getPendingQuizKey()?.split(':')[0]);
    const says = phase === 'ringing' ? 'is calling' : 'is waiting for your answer';
    const action = phase === 'ringing' ? 'Answer' : 'Take the call';
    this.notice_.innerHTML = `${renderCharacterPortrait(this.caller_, Emotion.CONFIDENT, { className: 'radio-portrait', alt: '' })}
      <span class="radio-notice-text">${escapeHtml(firstName(this.caller_))} ${says}</span>
      <span class="radio-notice-act">${keyCap('F')}${action}</span>`;
    this.setPhase_(phase);
  }

  private open_(phase: 'open' | 'log'): void {
    if (!this.isOpen_()) this.returnFocus_ = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.setPhase_(phase);
    this.panel_.focus({ preventScroll: true });
    tellHeld('radio');
  }

  /** Put the radio down. After the right answer this ends the call; before it, the question stays open. */
  private lower_(isAnnounced: boolean): void {
    if (!this.isOpen_()) return;
    const was = this.phase_;
    const attempt = this.attempt_;
    if (was === 'open') this.ring_('lowered');
    else if (was === 'log' && QuizManager.getInstance().hasPendingQuiz() && this.ringTimer_ === null) this.ring_('ringing');
    else this.setPhase_('idle');
    this.attempt_ = was === 'log' ? this.attempt_ : null;
    if (this.returnFocus_?.isConnected && this.returnFocus_ !== document.body) this.returnFocus_.focus({ preventScroll: true });
    else if (this.root_.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.returnFocus_ = null;
    if (isAnnounced) tellHeld(null);
    if (was === 'open') attempt?.dismiss();
    if (was === 'answered') attempt?.complete();
  }

  private reply_(index: number, button: HTMLButtonElement): void {
    if (!this.attempt_ || this.phase_ !== 'open') return;
    if (this.attempt_.answer(index)) {
      this.renderAnswer_(index);
      this.setPhase_('answered');
      this.panel_.querySelector<HTMLButtonElement>('.radio-continue')?.focus({ preventScroll: true });

      return;
    }
    const { quiz, points } = this.attempt_;
    button.disabled = true;
    const said = this.panel_.querySelector<HTMLElement>('.radio-said')!;
    said.innerHTML = `<p>${escapeHtml(quiz.wrongAnswerFeedback?.[index] || 'Not quite. Try again.')}</p>${quiz.reviewHint ? `<p>${escapeHtml(quiz.reviewHint)}</p>` : ''}
      <p class="radio-points">-${quiz.pointPenalty} points <span>(Total: -${points} points)</span></p>`;
    this.panel_.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- pictures

  private footHtml_(button: string): string {
    const canCall = document.documentElement.classList.contains('field-immersive') && (PhysicalPlantService.servicesOrNull()?.getServiceIds().length ?? 0) > 0;

    return `<div class="radio-foot">${canCall ? '<button type="button" class="radio-channels">Call somebody</button>' : ''}<button type="button" class="radio-lower">${keyCap('Esc')}${button}</button></div>`;
  }

  private renderQuestion_(): void {
    const quiz = this.attempt_?.quiz;
    if (!quiz) return;
    this.panel_.setAttribute('aria-label', `Radio call from ${CharacterNames[this.caller_]}`);
    this.panel_.innerHTML = `${speakerHtml(this.caller_)}
      <p class="radio-line">${escapeHtml(quiz.question)}</p>
      <div class="radio-said" role="status"></div>
      <div class="radio-replies" role="group" aria-label="Your reply">${(this.order_?.order ?? [])
        .map((i) => `<button type="button" class="radio-reply" data-reply="${i}">${escapeHtml(quiz.options[i])}</button>`)
        .join('')}</div>
      ${this.footHtml_('Lower the radio')}`;
  }

  private renderAnswer_(index: number): void {
    const quiz = this.attempt_?.quiz;
    if (!quiz) return;
    this.panel_.innerHTML = `${speakerHtml(this.caller_, Emotion.HAPPY)}
      <p class="radio-you"><span>You</span>${escapeHtml(quiz.options[index])}</p>
      <div class="radio-line" role="status"><b>Correct!</b> ${escapeHtml(quiz.explanation ?? '')}</div>
      <div class="radio-foot"><button type="button" class="radio-continue">Continue</button></div>`;
  }

  /** No call: what was said last, so a missed line can be read again */
  private openLog_(): void {
    const lines = DialogHistoryManager.getInstance().getHistory().slice(-LOG_LINES);
    const plain = (text: string): string => {
      const el = document.createElement('div');
      el.innerHTML = text.replaceAll('</p>', '</p> ');

      return (el.textContent ?? '').trim();
    };
    this.panel_.setAttribute('aria-label', 'Radio');
    this.panel_.innerHTML = `<h2 class="radio-title">Radio</h2>${
      lines.length === 0
        ? '<p class="radio-line">Nobody has called yet.</p>'
        : `<ol class="radio-log">${lines.map((l) => `<li><span class="radio-name">${escapeHtml(CharacterNames[l.character])}</span><p>${escapeHtml(plain(l.text))}</p></li>`).join('')}</ol>`
    }${this.footHtml_('Put the radio away')}`;
    this.open_('log');
  }

  private setPhase_(phase: Phase): void {
    if (!this.root_.isConnected) document.body.append(this.root_);
    this.phase_ = phase;
    this.root_.dataset.phase = phase;
    this.notice_.hidden = phase !== 'ringing' && phase !== 'lowered';
    this.panel_.hidden = !this.isOpen_();
  }

  private stopRing_(): void {
    if (this.ringTimer_ !== null) clearInterval(this.ringTimer_);
    this.ringTimer_ = null;
  }
}
