/**
 * @file free-look - Turning the head with the mouse, without a button held
 * @description The browser hides the cursor (pointer lock) after a click on the picture. The player can lose it at any time
 * (Escape, another window); the picture then simply has its cursor back, and the next click takes it again.
 */

/** Radians per pixel of mouse travel at speed 1: a turn to the side for about a hand's width */
const PER_PIXEL = 0.0021;
/** Some browsers now and then report one wild jump right after the lock */
const WILD_PX = 260;

export interface FreeLookOptions {
  /** The element that takes the cursor */
  el: HTMLElement;
  /** Turn by these angles, radians */
  turn: (yaw: number, pitch: number) => void;
  settings: () => { speed: number; isInverted: boolean };
  /** The cursor went or came back */
  changed: (isOn: boolean) => void;
}

const SAME_ESCAPE_MS = 250;

export class FreeLook {
  /** The player was looking around before something needed the cursor */
  private isWanted_ = false;
  private isAsking_ = false;
  /** The cursor is out for a menu or the like, not because the player asked */
  private isPaused_ = false;
  private isDisposed_ = false;
  private readonly boundMove_ = (ev: MouseEvent): void => this.move_(ev);
  private freedMs_ = Number.NEGATIVE_INFINITY;
  private readonly boundChange_ = (): void => this.change_();
  private readonly boundError_ = (): void => {
    this.isAsking_ = false;
    // Do not ask again and again: the next click does
    this.isWanted_ = false;
  };

  constructor(private readonly options_: FreeLookOptions) {
    document.addEventListener('pointerlockchange', this.boundChange_);
    document.addEventListener('pointerlockerror', this.boundError_);
    document.addEventListener('mousemove', this.boundMove_);
  }

  static supported(): boolean {
    return typeof HTMLElement.prototype.requestPointerLock === 'function' && !!window.matchMedia?.('(any-pointer: fine)').matches;
  }

  get isOn(): boolean {
    return document.pointerLockElement === this.options_.el;
  }

  /**
   * This Escape is the one that frees the cursor, and must do nothing more. The browser may free it before the key
   * comes to the page, so a short time afterwards counts too.
   */
  get takesEscape(): boolean {
    return this.isOn || performance.now() - this.freedMs_ < SAME_ESCAPE_MS;
  }

  /** Comes back by itself when what needed the cursor is closed */
  get isWaiting(): boolean {
    return this.isWanted_ && !this.isOn;
  }

  /** Take the cursor. The browser may say no; then nothing changes and the next click asks again. */
  enter(): void {
    this.isWanted_ = true;
    if (this.isOn || this.isAsking_ || this.isDisposed_) {
      return;
    }
    this.isAsking_ = true;
    try {
      // Older browsers return nothing, newer ones a promise
      const asked = this.options_.el.requestPointerLock() as unknown as Promise<void> | undefined;
      void asked?.catch?.(this.boundError_);
    } catch {
      this.boundError_();
    }
  }

  /** The player just clicked or pressed a key: hide the cursor as soon as nothing needs it (see `isWaiting`) */
  want(): void {
    if (!this.isDisposed_) this.isWanted_ = true;
  }

  /** Something needs the cursor (a menu, a close look, a paper): give it back, and remember to go on afterwards */
  pause(): void {
    if (this.isOn) {
      this.isPaused_ = true;
      document.exitPointerLock();
    }
  }

  resume(): void {
    if (this.isWanted_) this.enter();
  }

  /** The player wants the cursor */
  leave(): void {
    this.isWanted_ = false;
    if (this.isOn) document.exitPointerLock();
  }

  dispose(): void {
    this.leave();
    this.isDisposed_ = true;
    document.removeEventListener('pointerlockchange', this.boundChange_);
    document.removeEventListener('pointerlockerror', this.boundError_);
    document.removeEventListener('mousemove', this.boundMove_);
  }

  private change_(): void {
    this.isAsking_ = false;
    if (!this.isOn && !this.isPaused_) {
      this.isWanted_ = false;
      this.freedMs_ = performance.now();
    }
    this.isPaused_ = false;
    if (this.isDisposed_ && this.isOn) {
      document.exitPointerLock();

      return;
    }
    this.options_.changed(this.isOn);
  }

  private move_(ev: MouseEvent): void {
    if (!this.isOn || Math.abs(ev.movementX) > WILD_PX || Math.abs(ev.movementY) > WILD_PX) {
      return;
    }
    const { speed, isInverted } = this.options_.settings();
    const k = PER_PIXEL * speed;
    this.options_.turn(-ev.movementX * k, ev.movementY * k * (isInverted ? 1 : -1));
  }
}
