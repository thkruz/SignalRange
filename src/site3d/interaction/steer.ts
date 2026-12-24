/**
 * @file steer - Turning the view by hand: smoothing, soft stops and the glide after a drag
 * @description Pure numbers. What the hand asks for (`goal`) and what is shown are apart; the shown angle runs after the goal
 * by a share that depends on time and not on the number of frames, and never passes it.
 */

/** A turn is nine tenths done after this long */
const SETTLE_MS = 80;
const STEER_TAU = SETTLE_MS / Math.LN10;
/** The glide after letting go dies out with this time constant */
const GLIDE_TAU = 130;
/** The last part of the way to a soft stop gets heavier */
const FIRM = 0.75;
/** Closer than this (radians) is there */
const THERE = 0.0002;

/** One step of `shown` toward `goal`: two steps of 5 ms give the same as one of 10 ms */
export const approach = (shown: number, goal: number, ms: number, tau: number): number => (tau <= 0 ? goal : goal + (shown - goal) * Math.exp(-ms / tau));

/** An angle that gets heavier toward the limit and never passes it */
export function softStop(raw: number, limit: number): number {
  if (!Number.isFinite(limit)) {
    return raw;
  }
  const free = limit * FIRM;
  const over = Math.abs(raw) - free;

  return over <= 0 ? raw : Math.sign(raw) * (free + (limit - free) * (1 - Math.exp(-over / (limit - free))));
}

type Pair = [number, number];

export class Steer {
  private raw_: Pair = [0, 0];
  private goal_: Pair = [0, 0];
  private shown_: Pair = [0, 0];
  private speed_: Pair = [0, 0];
  private tau_ = STEER_TAU;

  get shown(): Readonly<Pair> {
    return this.shown_;
  }

  get isMoving(): boolean {
    return this.shown_[0] !== this.goal_[0] || this.shown_[1] !== this.goal_[1];
  }

  reset(): void {
    this.raw_ = [0, 0];
    this.goal_ = [0, 0];
    this.shown_ = [0, 0];
    this.speed_ = [0, 0];
  }

  /** The hand turns by this much. `limits` are soft; `hard` keeps an angle within bounds at once (how far up and down a head goes). */
  push(by: Readonly<Pair>, limits: Readonly<Pair> = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY], hard?: Readonly<Pair>): void {
    this.tau_ = STEER_TAU;
    const next = (i: 0 | 1): number => {
      // No dead way back after pulling far past a stop
      const cap = limits[i] * 1.4;

      return Math.max(-cap, Math.min(cap, this.raw_[i] + by[i]));
    };
    this.raw_ = [next(0), hard ? Math.max(hard[0], Math.min(hard[1], next(1))) : next(1)];
    this.goal_ = [softStop(this.raw_[0], limits[0]), softStop(this.raw_[1], limits[1])];
  }

  /** The hand let go: run out from the speed of the picture, so that nothing jumps */
  release(limits: Readonly<Pair> = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY], hard?: Readonly<Pair>): void {
    const run: Pair = [this.shown_[0] + this.speed_[0] * GLIDE_TAU, this.shown_[1] + this.speed_[1] * GLIDE_TAU];
    const within = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));
    this.goal_ = [within(run[0], limits[0]), hard ? Math.max(hard[0], Math.min(hard[1], run[1])) : within(run[1], limits[1])];
    this.raw_ = [...this.goal_];
    this.tau_ = GLIDE_TAU;
  }

  /** Time passes; `cut` shows the goal at once (reduced motion). Returns whether the picture changed. */
  step(ms: number, cut = false): boolean {
    if (!this.isMoving) {
      this.speed_ = [0, 0];

      return false;
    }
    const before = this.shown_;
    const next = (i: 0 | 1): number => {
      const v = approach(before[i], this.goal_[i], ms, cut ? 0 : this.tau_);

      return Math.abs(v - this.goal_[i]) < THERE ? this.goal_[i] : v;
    };
    this.shown_ = [next(0), next(1)];
    this.speed_ = cut || ms <= 0 ? [0, 0] : [(this.shown_[0] - before[0]) / ms, (this.shown_[1] - before[1]) / ms];

    return true;
  }
}
