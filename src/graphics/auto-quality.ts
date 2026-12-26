import { displayPreferences, type Quality3d } from '@app/game-menu/display-preferences';

/** A drawn frame that holds the page this long is slow */
const SLOW_MS = 45;
/** A screen of 30 Hz counts as quick too */
const QUICK_MS = 36;
/** One long wait is a file that loads or another program, not the drawing */
const LONGEST_MS = 120;
/** The pause between two pictures counts up to this long. A still place draws nothing for minutes, which proves nothing. */
const LONGEST_REST_MS = 50;
/** Quick for this long: try the better picture again */
const RECOVERS_MS = 10_000;
/** This computer needed less before, so give it longer to prove that it does not now */
const RECOVERS_KNOWN_MS = 60_000;
const LONGEST_RECOVERY_MS = 160_000;
/** Quick for this long after a step up: remember the better picture */
const PROVEN_MS = 30_000;
const KEY = '__SR_3D_STEP__';

function remembered(): Record<string, unknown> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown> | null) ?? {};
  } catch {
    return {};
  }
}

/** The step this browser got to before in this kind of place, or null */
function recall(place: string, last: number): number | null {
  const step = remembered()[place];

  return typeof step === 'number' && Number.isInteger(step) && step >= 0 && step <= last ? step : null;
}

function remember(place: string, step: number): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...remembered(), [place]: step }));
  } catch {
    /* This visit only. */
  }
}

/**
 * Which of the steps from the best picture (0) to the cheapest (`last`) this computer can draw. It follows the setting
 * "3D quality"; on automatic it watches the drawing, goes down when that is slow, up when it is quick, and remembers.
 */
export class AutoQuality {
  private setting_: Quality3d = displayPreferences.prefs.quality3d;
  private step_: number;
  private slowness_ = 0;
  private quickMs_ = 0;
  private restMs_ = 0;
  private recoversMs_ = RECOVERS_MS;
  private isUnproven_ = false;

  /** `start` is the step for a computer that has not been here before */
  constructor(
    private readonly place_: string,
    private readonly last_: number,
    private readonly start_: () => number
  ) {
    this.step_ = this.first_();
  }

  get step(): number {
    return this.step_;
  }

  private first_(): number {
    if (this.setting_ === 'high') return 0;
    if (this.setting_ === 'low') return this.last_;
    const known = recall(this.place_, this.last_);
    this.recoversMs_ = known ? RECOVERS_KNOWN_MS : RECOVERS_MS;

    return known ?? Math.min(this.last_, this.start_());
  }

  /** Take over a changed setting. True when the step has just changed. */
  sync(): boolean {
    const { quality3d } = displayPreferences.prefs;
    if (quality3d === this.setting_) return false;
    this.setting_ = quality3d;

    return this.take_(this.first_());
  }

  /**
   * `holdMs` is how long a drawn frame kept the page, `cardMs` how long the graphics card took to finish a frame. A card
   * that keeps up is done within two frames. One that does not holds the page only now and then, so the page alone tells
   * too little. `slowMs` is the limit for this step. True when the step has just changed.
   */
  watch(holdMs: number, cardMs = 0, slowMs = SLOW_MS): boolean {
    if (this.sync()) return true;
    if (this.setting_ !== 'auto') return false;
    const ms = Math.min(Math.max(holdMs, cardMs / 2), LONGEST_MS);
    this.slowness_ += (ms - this.slowness_) * 0.05;
    if (this.slowness_ >= slowMs) {
      if (this.step_ >= this.last_) return false;
      remember(this.place_, this.step_ + 1);
      this.isUnproven_ = false;

      return this.take_(this.step_ + 1);
    }
    this.quickMs_ = this.slowness_ < QUICK_MS ? this.quickMs_ + this.restMs_ + Math.min(holdMs, LONGEST_MS) : 0;
    this.restMs_ = 0;
    if (this.isUnproven_ && this.quickMs_ >= PROVEN_MS) {
      this.isUnproven_ = false;
      remember(this.place_, this.step_);
    }
    if (this.step_ === 0 || this.quickMs_ < this.recoversMs_) return false;
    // Too much for this computer after all? Then the next try waits longer
    this.recoversMs_ = Math.min(this.recoversMs_ * 2, LONGEST_RECOVERY_MS);
    this.isUnproven_ = true;

    return this.take_(this.step_ - 1);
  }

  /** A frame without a picture. Where only every second frame draws, half of the time passes here. */
  rest(ms: number): void {
    this.restMs_ = Math.min(LONGEST_REST_MS, this.restMs_ + ms);
  }

  private take_(step: number): boolean {
    const isNew = step !== this.step_;
    this.step_ = step;
    this.slowness_ = 0;
    this.quickMs_ = 0;

    return isNew;
  }
}
