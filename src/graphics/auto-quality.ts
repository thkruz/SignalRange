import { displayPreferences } from '@app/game-menu/display-preferences';
import { type GraphicsSettings, PRESETS, type Preset, tellGraphics } from './graphics-settings';

/** On average no longer than this between two pictures is the full 60 a second */
const QUICK_MS = 18;
/** Fewer than 50 pictures a second: the limit for everything that is only a matter of looks */
export const MISSES_60_MS = 20;
/** One long wait is a file that loads or another program, not the drawing */
const LONGEST_MS = 50;
/** The average looks back about this long */
const AVERAGE_MS = 830;
/** A picture weighs by its time, so that slow computers are helped soon too, but one long wait does not weigh much more than a usual picture */
const WEIGHS_MOST_MS = 34;
/** Quick for this long: try the better picture again */
const RECOVERS_MS = 10_000;
/** This computer needed less before, so give it longer to prove that it does not now */
const RECOVERS_KNOWN_MS = 60_000;
/** Every try that fails can be seen, so they soon become rare */
const LONGEST_RECOVERY_MS = 640_000;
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

/** One of the levels Automatic chooses from */
export interface AutoStep {
  readonly settings: GraphicsSettings;
  /** The preset that looks most like it */
  readonly preset: Preset;
  /** A time between two pictures that is too long for this step; unused in the last one */
  readonly slowMs: number;
}

/**
 * What a 3D place is drawn with. A preset or the player's own values stay as they are. Automatic follows steps from the best
 * picture (0) to the cheapest: it is for 60 pictures a second first and looks second, goes down when the pace is missed,
 * up when it is kept, and remembers. Who prefers the looks chooses a preset.
 */
export class AutoQuality {
  private choice_ = displayPreferences.prefs.graphics;
  private custom_ = displayPreferences.prefs.customGraphics;
  private step_: number;
  private slowness_ = 0;
  private quickMs_ = 0;
  private recoversMs_ = RECOVERS_MS;
  private isUnproven_ = false;

  private readonly last_: number;

  /** `start_` gives the step for a computer that has not been here before */
  constructor(
    private readonly place_: string,
    private readonly steps_: readonly AutoStep[],
    private readonly start_: () => number
  ) {
    this.last_ = steps_.length - 1;
    this.step_ = this.first_();
  }

  /** The step of Automatic */
  get step(): number {
    return this.step_;
  }

  get settings(): GraphicsSettings {
    if (this.choice_ === 'auto') return this.steps_[this.step_].settings;

    return this.choice_ === 'custom' ? this.custom_ : PRESETS[this.choice_];
  }

  private first_(): number {
    const known = recall(this.place_, this.last_);
    this.recoversMs_ = known ? RECOVERS_KNOWN_MS : RECOVERS_MS;

    return known ?? Math.min(this.last_, this.start_());
  }

  /** Take over a changed setting. True when the picture has to change. */
  sync(): boolean {
    const { graphics, customGraphics } = displayPreferences.prefs;
    const isNew = graphics !== this.choice_ || (graphics === 'custom' && customGraphics !== this.custom_);
    this.custom_ = customGraphics;
    if (isNew) {
      this.choice_ = graphics;
      this.take_(this.first_());
    }
    tellGraphics({ settings: this.settings, preset: graphics === 'auto' || graphics === 'custom' ? this.steps_[this.step_].preset : graphics });

    return isNew;
  }

  /**
   * `paceMs` is the time between two pictures while one is drawn after another. How long the graphics card takes to finish
   * one tells nothing: some let pictures wait 100 ms and still keep the pace. True when the step has just changed.
   */
  watch(paceMs: number): boolean {
    if (this.sync()) return true;
    if (this.choice_ !== 'auto') return false;
    const ms = Math.min(paceMs, LONGEST_MS);
    this.slowness_ += (ms - this.slowness_) * (1 - Math.exp(-Math.min(ms, WEIGHS_MOST_MS) / AVERAGE_MS));
    if (this.step_ < this.last_ && this.slowness_ >= this.steps_[this.step_].slowMs) {
      remember(this.place_, this.step_ + 1);
      this.isUnproven_ = false;

      return this.take_(this.step_ + 1);
    }
    this.quickMs_ = this.slowness_ < QUICK_MS ? this.quickMs_ + ms : 0;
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

  private take_(step: number): boolean {
    const isNew = step !== this.step_;
    this.step_ = step;
    this.slowness_ = 0;
    this.quickMs_ = 0;

    return isNew;
  }
}
