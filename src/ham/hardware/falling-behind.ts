import type { EngineDiagnostics } from '@app/sdr/engine/engine-client';

const WINDOW_MS = 10_000;
/** This many losses within the window mean trouble that goes on. One or two happen at a start or a retune. */
const MANY = 3;

/** Every time that this computer lost part of the signal: a block not made in time, not taken in time, or sound that ran out */
function losses(d: EngineDiagnostics): number {
  return (d.continuity?.report.ringDroppedFrames ?? 0) + (d.continuity?.breaks?.['source-stall'] ?? 0) + (d.audio?.underruns ?? 0);
}

/** Tells whether the simulated receiver keeps losing signal, from readings taken again and again while it runs. */
export class FallingBehind {
  private seen_: { at: number; losses: number }[] = [];

  read(d: EngineDiagnostics, now = performance.now()): boolean {
    if (d.state !== 'running') {
      this.seen_ = [];

      return false;
    }
    const count = losses(d);
    // Fewer than before: the counters started again
    if (count < (this.seen_.at(-1)?.losses ?? 0)) this.seen_ = [];
    if (this.seen_.at(-1)?.losses !== count) this.seen_.push({ at: now, losses: count });
    // The last reading from before the window stays: the window's losses are counted from it
    while (this.seen_.length > 1 && this.seen_[1].at < now - WINDOW_MS) this.seen_.shift();

    return count - this.seen_[0].losses >= MANY || d.simCost?.slow === true;
  }
}
