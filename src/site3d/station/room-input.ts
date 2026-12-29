/**
 * @file room-input - The hands of the player in the rooms: gamepad, keyboard and touch on the same controls
 * @description Every device works the buttons that are on the screen, through the focus. This file moves the focus, keeps
 * it from getting lost, lays the question and the papers clear of the unit, and says in one line what the buttons do.
 */

import type { Spot } from '@app/site3d/layout/site-layout';
import { DOCK_PX, questionBand } from './band';
import { controlsIn, type Direction, nextIndex } from './focus-move';
import { type Device, type HintScene, type MouseLook, showHints } from './hints';
import { MovedWindows } from './moved-windows';
import { currentPad, type PadAction, PadReader, type PadState } from './pad';
import { RoomQuestion } from './question';

/** Windows that lie over the room and have the keyboard to themselves */
export const OVER_THE_ROOM = 'dialog[open], .dialog-overlay, .lost-picture';
const PANELS = '#draggable-html-box-mission-brief, #draggable-html-box-checklist, #draggable-html-box-dialog-history';
const PANEL_OF: Readonly<Record<string, string>> = {
  brief: 'draggable-html-box-mission-brief',
  checklist: 'draggable-html-box-checklist',
  'dialog-history': 'draggable-html-box-dialog-history',
};
/** The keys of the papers, so that nobody has to free the mouse for them */
export const PAPER_KEYS: Readonly<Record<string, string>> = { b: 'brief', c: 'checklist', m: 'dialog-history' };
const TYPING = 'input, textarea, select, [contenteditable]';
/** The way back to a question that was closed */
const WAITING = '.pending-quiz-indicator.show button';
/** A paper that opens later than this after its button was not opened by it */
const OPENING_MS = 2000;
/** The height of the folded question, and of the line under it */
const FOLDED_PX = 48;
const LOOK_PER_SECOND = 1.5;
const SCROLL_PX = 90;
const SCROLL_PER_SECOND = 900;
const ARROWS: Readonly<Record<string, Direction>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export interface RoomPort {
  readonly el: HTMLElement;
  readonly hintLine: HTMLElement;
  readonly cablePick: HTMLSelectElement;
  readonly standButton: HTMLButtonElement;
  readonly spot: () => Spot | undefined;
  /** On their feet, with nothing holding the keyboard */
  readonly isStanding: () => boolean;
  /** One step back. False when there is no step left. */
  readonly back: () => boolean;
  readonly step: (by: 1 | -1) => void;
  readonly look: (yaw: number, pitch: number) => void;
  readonly sit: () => void;
  readonly pause?: () => void;
  readonly mouseLook: () => MouseLook;
}

const isShown = (el: HTMLElement): boolean => el.isConnected && el.style.display !== 'none';

export class RoomInput {
  readonly question = new RoomQuestion(() => {
    if (!this.question.isOpen) this.toRoom_();
    this.sync();
  });
  private readonly moved_: MovedWindows;
  private readonly reader_ = new PadReader();
  private device_: Device = 'mouse';
  private frame_ = 0;
  private lastPollMs_ = 0;
  /** The last control of the room that had the focus */
  private lastControl_: HTMLElement | null = null;
  private wasInQuestion_ = false;
  /** A paper whose button was pressed, and until when it may still open */
  private wanted_ = { id: '', untilMs: 0 };
  /** The gamepad is going through the list, not past it */
  private isChoosing_ = false;

  constructor(private readonly room_: RoomPort) {
    this.moved_ = new MovedWindows(room_.el, `#quiz-modal, ${PANELS}`, room_.isStanding, () => this.lay_());
    document.addEventListener('keydown', this.onKey_, true);
    document.addEventListener('pointerdown', this.onPointer_, true);
    document.addEventListener('focusin', this.onFocus_);
    window.addEventListener('gamepadconnected', this.watchPad_);
    if (currentPad()) this.watchPad_();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame_);
    document.removeEventListener('keydown', this.onKey_, true);
    document.removeEventListener('pointerdown', this.onPointer_, true);
    document.removeEventListener('focusin', this.onFocus_);
    window.removeEventListener('gamepadconnected', this.watchPad_);
    this.question.dispose();
    this.moved_.dispose();
    delete document.documentElement.dataset.input;
    for (const name of ['--room-band', '--room-band-bottom', '--room-panel-bottom']) document.documentElement.style.removeProperty(name);
  }

  get device(): Device {
    return this.device_;
  }

  get hasPanel(): boolean {
    return this.panels_().length > 0;
  }

  /** The button of a paper was pressed: when the paper opens it takes the focus */
  expectPanel(item: string): void {
    this.wanted_ = { id: PANEL_OF[item] ?? '', untilMs: performance.now() + OPENING_MS };
    this.sync();
  }

  /** Bring the question, the papers, the focus and the hint line in agreement with what is on the screen */
  sync(): void {
    const isNew = this.question.sync();
    if (isNew) this.moved_.putBack(this.question.box);
    if (!this.room_.isStanding()) return;
    this.lay_();
    if (document.querySelector(OVER_THE_ROOM)) return;
    this.takePanel_();
    // Its box takes the focus and not an answer, so an Enter that is still held answers nothing
    if (isNew && (this.isFree_() || this.room_.el.contains(document.activeElement))) this.question.box?.focus({ preventScroll: true });
    this.keepFocus_();
    showHints(this.room_.hintLine, this.device_, this.scene_(), this.canAsk_, this.room_.mouseLook());
  }

  /** Read the gamepad once */
  poll(nowMs: number, pad: PadState | null = currentPad()): void {
    const seconds = Math.min(0.1, Math.max(0, nowMs - this.lastPollMs_) / 1000);
    this.lastPollMs_ = nowMs;
    const { actions, look } = this.reader_.read(pad, nowMs);
    const isLooking = look.x !== 0 || look.y !== 0;
    if (actions.length === 0 && !isLooking) return;
    this.use_('pad');
    for (const action of actions) this.act_(action);
    if (isLooking) this.turn_(look.x * seconds, look.y * seconds);
    if (actions.length > 0) this.sync();
  }

  private readonly watchPad_ = (): void => {
    cancelAnimationFrame(this.frame_);
    const loop = (now: number): void => {
      const pad = currentPad();
      this.poll(now, pad);
      this.frame_ = pad ? requestAnimationFrame(loop) : 0;
    };
    this.frame_ = requestAnimationFrame(loop);
  };

  private use_(device: Device): void {
    if (device === this.device_ && document.documentElement.dataset.input) return;
    this.device_ = device;
    document.documentElement.dataset.input = device;
  }

  private readonly onPointer_ = ({ pointerType }: PointerEvent): void => {
    this.isChoosing_ = false;
    this.use_(pointerType === 'touch' ? 'touch' : 'mouse');
    if (this.room_.isStanding()) showHints(this.room_.hintLine, this.device_, this.scene_(), this.canAsk_, this.room_.mouseLook());
  };

  private readonly onFocus_ = ({ target }: FocusEvent): void => {
    if (!(target instanceof HTMLElement)) return;
    if (target !== this.room_.cablePick) this.isChoosing_ = false;
    this.wasInQuestion_ = !!this.question.box?.contains(target);
    if (target !== this.room_.el && this.room_.el.contains(target)) this.lastControl_ = target;
  };

  /** Before anybody else: the question has keys of its own while the player is in it */
  private readonly onKey_ = (event: KeyboardEvent): void => {
    // The keys a gamepad stands for are sent by this class itself
    if (event.isTrusted) this.use_('keys');
    if (!this.room_.isStanding() || event.ctrlKey || event.altKey || event.metaKey || document.querySelector(OVER_THE_ROOM)) return;
    const { target, key } = event;
    const isInQuestion = target instanceof Node && !!this.question.box?.contains(target) && this.question.isShowing;
    const isInRoom = target === document || target === document.body || this.room_.el.contains(target as Node);
    const paper = PAPER_KEYS[key.toLowerCase()];
    const isTyping = target instanceof Element && !!target.closest(TYPING);
    if (paper && !isTyping && (isInQuestion || isInRoom || this.panelInHand_())) {
      if (!event.repeat) this.togglePaper_(paper);
    } else if (key.toLowerCase() === 'f' && this.canAsk_ && (isInQuestion || isInRoom) && target !== this.room_.cablePick) this.toggleQuestion_();
    else if (!isInQuestion) return;
    else if (key === 'Escape' && this.question.canFold) this.foldAway_();
    else if (this.question.isOpen && (key === 'PageUp' || key === 'PageDown')) {
      const content = this.question.box?.querySelector<HTMLElement>('.draggable-box__content');
      if (content) content.scrollTop += (key === 'PageDown' ? 1 : -1) * content.clientHeight * 0.9;
    } else if (this.question.isOpen && ARROWS[key]) this.move_(ARROWS[key], [this.question.box as HTMLElement]);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.sync();
  };

  /** The paper that lies on top goes away; any other one comes out or to the front */
  private togglePaper_(item: string): void {
    const panel = this.panels_().find(({ id }) => id === PANEL_OF[item]);
    if (panel?.contains(document.activeElement)) {
      panel.querySelector<HTMLElement>('.draggable-box__close-btn')?.click();
      this.toRoom_();
    } else if (panel) this.expectPanel(item);
    else this.room_.el.querySelector<HTMLElement>(`[data-item="${item}"]:not([hidden])`)?.click();
  }

  /** Fold the question, and the player is back in the room */
  private foldAway_(): void {
    this.question.fold(true);
    this.wasInQuestion_ = false;
    this.toRoom_();
  }

  /** A question is folded, or was closed and waits */
  private get canAsk_(): boolean {
    return this.question.canFold || (!this.question.isShowing && !!document.querySelector(WAITING));
  }

  private toggleQuestion_(): void {
    if (!this.question.isShowing) {
      document.querySelector<HTMLElement>(WAITING)?.click();
      return;
    }
    if (this.question.isOpen) {
      this.foldAway_();
      return;
    }
    this.question.fold(false);
    this.question.box?.focus({ preventScroll: true });
  }

  private act_(action: PadAction): void {
    const { room_: room } = this;
    const over = this.window_();
    const box = this.question.isShowing ? this.question.box : null;
    if (over) this.actIn_(over, action);
    else if (!room.isStanding()) {
      // At the computer the pointer is needed; the gamepad answers a question and stands up
      if (box && action !== 'seat') this.actIn_(box, action);
      else if (action === 'seat' && !room.standButton.disabled && !room.standButton.closest('[inert]')) room.standButton.click();
    } else if (action === 'before' || action === 'next') room.step(action === 'next' ? 1 : -1);
    else if (action === 'seat') room.sit();
    else if (action === 'menu') room.pause?.();
    else if (action === 'checklist') room.el.querySelector<HTMLElement>('[data-item="checklist"]:not([hidden])')?.click();
    else if (action === 'fold') this.toggleQuestion_();
    else if (action === 'back') this.back_();
    else if (action === 'choose') this.choose_(this.scopes_());
    else if (this.isChoosing_ && (action === 'up' || action === 'down')) this.nextOption_(action === 'down' ? 1 : -1);
    else {
      const panel = this.panelInHand_();
      if (panel && (action === 'up' || action === 'down')) this.scroll_(panel, action === 'down' ? SCROLL_PX : -SCROLL_PX);
      else this.move_(action, this.scopes_());
    }
  }

  /** A window over everything, or the question at the computer */
  private actIn_(over: HTMLElement, action: PadAction): void {
    if (action === 'choose') this.choose_([over]);
    else if (action === 'back' || action === 'menu') this.close_(over);
    else if (action === 'up' || action === 'down' || action === 'left' || action === 'right') this.move_(action, [over]);
  }

  /** As the Escape key does it */
  private close_(over: HTMLElement): void {
    const from = over.contains(document.activeElement) ? (document.activeElement as Element) : over;
    const isLeft = from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    if (!isLeft || !(over instanceof HTMLDialogElement) || !over.open) return;
    if (over.dispatchEvent(new Event('cancel', { cancelable: true }))) over.close();
  }

  private back_(): void {
    if (this.isChoosing_) {
      this.isChoosing_ = false;
      return;
    }
    if (this.wasInQuestion_ && this.question.isOpen && this.question.canFold) {
      this.foldAway_();
      return;
    }
    const panel = this.panelInHand_() ?? this.panels_().at(-1);
    if (panel) {
      panel.querySelector<HTMLElement>('.draggable-box__close-btn')?.click();
      this.toRoom_();
    } else this.room_.back();
  }

  private choose_(scopes: readonly HTMLElement[]): void {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !controlsIn(...scopes).includes(el)) this.move_('down', scopes);
    else if (el === this.room_.cablePick) this.isChoosing_ = !this.isChoosing_;
    else el.click();
  }

  private nextOption_(by: 1 | -1): void {
    const { cablePick } = this.room_;
    const next = cablePick.selectedIndex + by;
    if (next < 0 || next >= cablePick.options.length) return;
    cablePick.selectedIndex = next;
    cablePick.dispatchEvent(new Event('change', { bubbles: true }));
  }

  private move_(direction: Direction, scopes: readonly HTMLElement[]): void {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement && el.type === 'range' && (direction === 'left' || direction === 'right')) {
      if (direction === 'right') el.stepUp();
      else el.stepDown();
      for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
      return;
    }
    const controls = controlsIn(...scopes);
    const at = controls.indexOf(el as HTMLElement);
    if (at < 0) {
      this.enter_(controls, el);
      return;
    }
    const boxes = controls.map((control) => control.getBoundingClientRect());
    this.take_(controls[nextIndex(boxes[at], boxes, direction)]);
  }

  /** The first step into a set of controls: an answer, or where the player is */
  private enter_(controls: readonly HTMLElement[], from: Element | null): void {
    const inQuestion = this.wasInQuestion_ || from === this.question.box;
    this.take_(
      (inQuestion && controls.find((el) => el.classList.contains('quiz-option-btn'))) ||
        controls.find((el) => el === this.lastControl_ || el.hasAttribute('aria-current')) ||
        controls[0]
    );
  }

  private take_(el: HTMLElement | undefined): void {
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  private turn_(x: number, y: number): void {
    if (!this.room_.isStanding() || this.window_()) return;
    const panel = this.panelInHand_();
    if (panel) this.scroll_(panel, y * SCROLL_PER_SECOND);
    else this.room_.look(-x * LOOK_PER_SECOND, -y * LOOK_PER_SECOND);
  }

  private scroll_(panel: HTMLElement, by: number): void {
    const parts = [panel, ...panel.querySelectorAll<HTMLElement>('*')];
    const part = parts.find((el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/u.test(getComputedStyle(el).overflowY));
    part?.scrollBy({ top: by });
  }

  /** What the gamepad can reach from here */
  private scopes_(): HTMLElement[] {
    const panel = this.panelInHand_();
    if (panel) return [panel];
    const { box } = this.question;

    return box && this.question.isShowing ? [box, this.room_.el] : [this.room_.el];
  }

  private window_(): HTMLElement | null {
    const dialogs = document.querySelectorAll<HTMLElement>('dialog[open]');

    return [...(dialogs.length > 0 ? dialogs : document.querySelectorAll<HTMLElement>('.dialog-overlay, .lost-picture'))].at(-1) ?? null;
  }

  private panels_(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>(PANELS)].filter(isShown);
  }

  private panelInHand_(): HTMLElement | undefined {
    return this.panels_().find((panel) => panel.contains(document.activeElement));
  }

  private takePanel_(): void {
    const { id, untilMs } = this.wanted_;
    if (!id) return;
    if (performance.now() > untilMs) this.wanted_.id = '';
    const panels = this.panels_();
    const panel = panels.find((el) => el.id === id);
    if (!panel) return;
    this.wanted_.id = '';
    for (const el of panels) el.classList.toggle('is-front', el === panel);
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
  }

  /** Where everything lies, for the styles */
  private lay_(): void {
    const { el, spot } = this.room_;
    const here = spot();
    if (!here) return;
    this.moved_.at(`${here.id} ${el.clientWidth} ${el.clientHeight}`);
    const band = questionBand(here, el.clientHeight);
    const isClose = el.classList.contains('is-close');
    const { isShowing, isOpen } = this.question;
    const isOver = (isOpen && !this.moved_.isMoved(this.question.box)) || (isClose && this.panels_().some((panel) => !this.moved_.isMoved(panel)));
    // The strip is higher in a narrow window (--dock)
    const dock = el.querySelector<HTMLElement>('.station-room-dock')?.offsetHeight || DOCK_PX;
    let panelBottom = isClose && band.isUnder ? band.bottom : dock;
    if (isShowing && !isOpen) panelBottom += FOLDED_PX;
    else if (isOpen && !isClose) panelBottom = band.bottom + band.height;
    el.classList.toggle('is-under', band.isUnder && isOver);
    const { style } = document.documentElement;
    const values = { '--room-band': band.height, '--room-band-bottom': band.bottom, '--room-panel-bottom': panelBottom + 8 };
    for (const [name, px] of Object.entries(values)) if (style.getPropertyValue(name) !== `${px}px`) style.setProperty(name, `${px}px`);
  }

  private scene_(): HintScene {
    if (this.isChoosing_ || document.activeElement === this.room_.cablePick) return 'cable';
    if (this.wasInQuestion_ && this.question.isOpen) return 'question';
    if (this.panelInHand_()) return 'panel';

    return this.room_.el.classList.contains('is-close') ? 'unit' : 'room';
  }

  private isFree_(): boolean {
    const el = document.activeElement;

    return !el || el === document.body || !(el as HTMLElement).isConnected;
  }

  /** A control that goes away must not take the focus with it */
  private keepFocus_(): void {
    const { activeElement: el } = document;
    const isGone = el instanceof HTMLElement && el !== this.room_.el && this.room_.el.contains(el) && !controlsIn(this.room_.el).includes(el) && el.tabIndex >= 0;
    if (!isGone && !this.isFree_()) return;
    if (this.wasInQuestion_ && this.question.isShowing) this.question.box?.focus({ preventScroll: true });
    else this.toRoom_();
  }

  private toRoom_(): void {
    const controls = controlsIn(this.room_.el);
    const last = controls.find((el) => el === this.lastControl_);
    const here = this.device_ === 'pad' ? controls.find((el) => el.hasAttribute('aria-current')) : undefined;
    (last ?? here ?? this.room_.el).focus({ preventScroll: true });
  }
}
