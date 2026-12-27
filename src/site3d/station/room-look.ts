/**
 * @file room-look - The mouse turns the head in the rooms of a station
 * @description Decides when the mouse belongs to the view and when it is a cursor. The view has it from the click or key
 * that puts the player on their feet, closes a window, answers a question or goes somewhere. Only after Escape, or after
 * another window had the focus, does it wait for a click. What the dot points at is told by the room.
 */

import { MAX_PITCH } from '@app/cctv/indoor/walk';
import { displayPreferences, prefersReducedMotion } from '@app/game-menu/display-preferences';
import { FreeLook } from '../interaction/free-look';
import { Steer } from '../interaction/steer';
import type { Device, MouseLook } from './hints';

/** The Escape that frees the mouse may reach the page a little after the mouse is free */
const SAME_ESCAPE_MS = 250;
const NO_GESTURE: ReadonlySet<string> = new Set(['Escape', 'Tab', 'Shift', 'Control', 'Alt', 'Meta']);

/** What needs the cursor. Beside a paper or a question there is room to look, so a click on the view wins; not so with `isHard`. */
export interface CursorNeed {
  readonly key: string;
  readonly isHard: boolean;
}

export interface RoomLookPort {
  readonly el: HTMLElement;
  /** On their feet in a room with a picture */
  readonly isReady: () => boolean;
  readonly need: () => CursorNeed | null;
  readonly device: () => Device;
  readonly pitch: () => number;
  /** Radians to the left and up */
  readonly turn: (yaw: number, pitch: number) => void;
  /** Use what the dot is on */
  readonly act: () => void;
  readonly changed: (isOn: boolean) => void;
}

export class RoomLook {
  private readonly look_: FreeLook;
  private readonly steer_ = new Steer();
  private readonly listeners_ = new AbortController();
  private readonly isSupported_ = FreeLook.supported();
  /** The player has not asked for the cursor */
  private isWanted_ = true;
  /** The room gives the cursor back, not the player */
  private isOwnRelease_ = false;
  private isAll_ = false;
  private freedMs_ = Number.NEGATIVE_INFINITY;
  private need_ = '';
  /** The player clicked on the view beside this open window */
  private besides_ = '';
  /** The browser gives the mouse only after a click or a key. One that was refused is not used again. */
  private gesture_ = 0;
  private tried_ = -1;

  constructor(private readonly port_: RoomLookPort) {
    const { signal } = this.listeners_;
    this.look_ = new FreeLook({
      el: port_.el,
      turn: (yaw, pitch) => {
        const level = port_.pitch() - this.steer_.shown[1];
        this.steer_.push([yaw, pitch], undefined, [-MAX_PITCH - level, MAX_PITCH - level]);
      },
      settings: () => ({ speed: displayPreferences.prefs.lookSpeed, isInverted: displayPreferences.prefs.invertLook }),
      changed: (isOn) => this.change_(isOn),
    });
    window.addEventListener('keydown', this.onKey_, { capture: true, signal });
    window.addEventListener('keyup', ({ key }) => key === 'Tab' && this.showAll_(false), { capture: true, signal });
    window.addEventListener('click', ({ isTrusted }) => isTrusted && this.gesture_++, { capture: true, signal });
    window.addEventListener('blur', this.onBlur_, { signal });
    port_.el.addEventListener('click', this.onClick_, { capture: true, signal });
    port_.el.addEventListener('contextmenu', (event) => (this.isOn || (this.canLook && event.target instanceof HTMLCanvasElement)) && event.preventDefault(), { signal });
  }

  get isOn(): boolean {
    return this.look_.isOn;
  }

  /** Tab is held */
  get isAll(): boolean {
    return this.isAll_ && this.isOn;
  }

  /** The mouse is for looking here, so it does not drag the picture */
  get canLook(): boolean {
    const device = this.port_.device();

    return this.isSupported_ && device !== 'pad' && device !== 'touch' && displayPreferences.prefs.lookAround === 'free';
  }

  /** For the line of hints and the words in the middle */
  get state(): MouseLook {
    if (this.isOn) return 'on';

    return this.canLook && this.port_.isReady() && !this.mustFree_() ? 'off' : undefined;
  }

  /** The player goes somewhere or clicks on the view: the mouse is for looking again */
  want(): void {
    this.isWanted_ = true;
    this.tried_ = -1;
  }

  /** A click on the picture, with a cursor */
  press(): void {
    this.besides_ = this.port_.need()?.key ?? '';
    this.want();
    this.sync();
  }

  /** The view starts from here: what is left of a turn is dropped */
  settle(): void {
    this.steer_.reset();
  }

  tick(ms: number): void {
    this.sync();
    const [yaw, pitch] = this.steer_.shown;
    if (this.steer_.step(ms, prefersReducedMotion())) this.port_.turn(this.steer_.shown[0] - yaw, this.steer_.shown[1] - pitch);
  }

  /** Take or free the mouse, as things are now */
  sync(): void {
    const key = this.port_.need()?.key ?? '';
    if (key !== this.need_) {
      if (key === '') this.want();
      if (key !== this.besides_) this.besides_ = '';
      this.need_ = key;
    }
    if (!this.canLook || !this.port_.isReady() || this.mustFree_()) this.free_();
    else if (!this.isOn && this.isWanted_ && this.gesture_ !== this.tried_) {
      this.tried_ = this.gesture_;
      this.look_.enter();
    }
  }

  dispose(): void {
    this.listeners_.abort();
    this.isOwnRelease_ = true;
    this.look_.dispose();
  }

  private mustFree_(): boolean {
    const need = this.port_.need();

    return !!need && (need.isHard || need.key !== this.besides_);
  }

  private free_(): void {
    if (!this.isOn) return;
    this.isOwnRelease_ = true;
    this.tried_ = -1;
    this.look_.leave();
  }

  private change_(isOn: boolean): void {
    if (!isOn && !this.isOwnRelease_) {
      this.isWanted_ = false;
      this.besides_ = '';
      this.freedMs_ = performance.now();
    }
    this.isOwnRelease_ = false;
    if (!isOn) this.isAll_ = false;
    this.port_.changed(isOn);
  }

  private showAll_(isAll: boolean): void {
    this.isAll_ = isAll;
  }

  private readonly onBlur_ = (): void => {
    this.showAll_(false);
    this.isWanted_ = false;
  };

  /** Before anybody else: the Escape that frees the mouse does nothing more */
  private readonly onKey_ = (event: KeyboardEvent): void => {
    const { key } = event;
    if (event.isTrusted && !NO_GESTURE.has(key)) this.gesture_++;
    if (key === 'Escape' && (this.isOn || performance.now() - this.freedMs_ < SAME_ESCAPE_MS)) {
      // The browser tells it a little later, and no picture in between may ask for the mouse again
      this.isWanted_ = false;
      this.look_.leave();
    } else if (key === 'Tab' && this.isOn) this.showAll_(true);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  /** While the cursor is hidden every click comes to the element that took it */
  private readonly onClick_ = (event: MouseEvent): void => {
    if (!this.isOn || event.target !== this.port_.el) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.port_.act();
  };
}
