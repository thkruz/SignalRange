/**
 * @file question - The question box while the player stands in the rooms
 * @description It lies under the unit (see band.ts and the styles) and folds to one line. The question itself, the order
 * of its answers and its timers are not touched: folding only hides the box.
 */

/** The dark sheet behind a question that is answered: only its Continue button is left to press */
const ANSWERED = '.quiz-modal-overlay';

export class RoomQuestion {
  private box_: HTMLElement | null = null;
  private button_: HTMLButtonElement | null = null;
  private observer_?: ResizeObserver;
  private readonly showOverflow_ = (): void => {
    const content = this.box_?.querySelector<HTMLElement>('.draggable-box__content');
    this.box_?.classList.toggle('has-more-below', !!content && content.scrollHeight > content.clientHeight + content.scrollTop + 1);
  };

  private text_ = '';
  private wasShowing_ = false;
  private isFolded_ = false;

  /** `onFold` is told when the player folds or opens it with its own button */
  constructor(private readonly onFold_: () => void) {}

  get isShowing(): boolean {
    const { box_: box } = this;
    return !!box?.isConnected && box.style.display !== 'none';
  }

  get isOpen(): boolean {
    return this.isShowing && !this.isFolded_;
  }

  get box(): HTMLElement | null {
    return this.box_;
  }

  get canFold(): boolean {
    return this.isShowing && !document.querySelector(ANSWERED);
  }

  /** Look at the box again. True when a question has just come up. */
  sync(): boolean {
    this.find_();
    const isShowing = this.isShowing;
    const text = isShowing ? (this.box_?.querySelector('#quiz-question')?.textContent?.trim() ?? '') : '';
    const isNew = isShowing && (!this.wasShowing_ || text !== this.text_);
    this.wasShowing_ = isShowing;
    this.text_ = text;
    if (isNew) this.isFolded_ = false;
    this.show_();

    return isNew;
  }

  fold(isFolded: boolean): void {
    if (!this.canFold) return;
    this.isFolded_ = isFolded;
    this.show_();
  }

  /** The box as it was before the rooms */
  dispose(): void {
    this.observer_?.disconnect();
    this.box_?.querySelector('.draggable-box__content')?.removeEventListener('scroll', this.showOverflow_);
    this.box_?.classList.remove('is-folded', 'has-more-below');
    this.button_?.remove();
  }

  private find_(): void {
    const box = document.querySelector<HTMLElement>('#quiz-modal');
    if (!box || box === this.box_) return;
    this.dispose();
    this.box_ = box;
    const content = box.querySelector('.draggable-box__content');
    if (content && typeof ResizeObserver !== 'undefined') {
      this.observer_ = new ResizeObserver(this.showOverflow_);
      this.observer_.observe(content);
      if (content.firstElementChild) this.observer_.observe(content.firstElementChild);
      content.addEventListener('scroll', this.showOverflow_);
    }
    box.tabIndex = -1;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Question');
    box.setAttribute('aria-describedby', 'quiz-question');
    const options = box.querySelector('#quiz-options');
    options?.setAttribute('role', 'group');
    options?.setAttribute('aria-labelledby', 'quiz-question');
    box.querySelector('#quiz-feedback')?.setAttribute('role', 'status');
    this.button_ = document.createElement('button');
    this.button_.type = 'button';
    this.button_.className = 'quiz-fold';
    this.button_.addEventListener('click', () => {
      this.fold(!this.isFolded_);
      this.onFold_();
    });
    box.querySelector('.draggable-box__title-bar')?.prepend(this.button_);
  }

  private show_(): void {
    const { box_: box, button_: button } = this;
    if (!box || !button) return;
    box.classList.toggle('is-folded', this.isFolded_);
    button.hidden = !this.canFold;
    button.setAttribute('aria-expanded', String(!this.isFolded_));
    const words = this.isFolded_ ? `Open the question: ${this.text_}` : 'Fold';
    if (button.textContent !== words) button.textContent = words;
  }
}
