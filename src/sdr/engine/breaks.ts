/**
 * Keeps the record of stream breaks for the I/O worker: what broke the stream, when this software learned of it, where
 * in the stream it lies and how much is known about what was lost. Pure, so it is unit tested.
 *
 * Two kinds of break exist. One sits at a known block boundary (a refused block, a retune, the start): it is attached to
 * the next block and processing state is reset there. The other is reported after the fact with no position (the radio's
 * own overrun counter, read about once a second): it is recorded with the interval it must lie in, and nothing
 * downstream is reset for it, because the damaged samples have already been processed and heard.
 */
import { type Discontinuity, type DiscontinuityCause, type LossSizeKind, NO_BREAKS } from './protocol';

interface Pending {
  cause: DiscontinuityCause;
  lostSamples: number | null;
  lostSamplesKind: LossSizeKind;
  detail: string;
  fromHz?: number;
  toHz?: number;
  earliestMs: number;
}

interface Mark {
  sample: bigint;
  ms: number;
}

export class BreakLedger {
  private id_ = 0;
  private counts_: Record<DiscontinuityCause, number> = { ...NO_BREAKS };
  private pending_: Pending[] = [];
  private late_: Discontinuity[] = [];
  private refused_ = 0;
  private refusedSinceMs_ = 0;
  private started_ = false;
  /** The two most recent counter polls: an overrun reported now happened after the older one. */
  private mark_: Mark | null = null;
  private prevMark_: Mark | null = null;

  /** `now` returns ms since the epoch. */
  constructor(private readonly now_: () => number) {}

  reset(): void {
    this.id_ = 0;
    this.counts_ = { ...NO_BREAKS };
    this.pending_ = [];
    this.late_ = [];
    this.refused_ = 0;
    this.started_ = false;
    this.mark_ = null;
    this.prevMark_ = null;
  }

  get counts(): Record<DiscontinuityCause, number> {
    return { ...this.counts_ };
  }

  /** A break that sits immediately before the next block sent. */
  atNextBlock(cause: DiscontinuityCause, o: { lostSamples: number | null; lostSamplesKind: LossSizeKind; detail: string; fromHz?: number; toHz?: number }): void {
    this.pending_.push({ cause, ...o, earliestMs: this.now_() });
  }

  /** A block was refused: its samples are lost by this software. Consecutive refusals become one break. */
  refused(samples: number): void {
    if (this.refused_ === 0) {
      this.refusedSinceMs_ = this.now_();
    }
    this.refused_ += samples;
  }

  /** The radio's counters were read; `sample` is the stream index reached at that moment. */
  pollMark(sample: bigint): void {
    this.prevMark_ = this.mark_;
    this.mark_ = { sample, ms: this.now_() };
  }

  /**
   * The radio's counter shows `events` new overruns. Where they fell is not reported: somewhere after the poll before
   * the last one (the poll that found them may itself already be the last mark). Each lost at most `longestBytes`.
   */
  hardwareOverrun(events: number, longestBytes: number | null, atSample: bigint): Discontinuity {
    const from = this.prevMark_ ?? this.mark_ ?? { sample: 0n, ms: this.now_() };
    const now = this.now_();
    const d: Discontinuity = {
      id: ++this.id_,
      cause: 'hardware-overrun',
      detectedAtMs: now,
      firstSample: from.sample.toString(),
      lastSample: atSample.toString(),
      earliestMs: from.ms,
      latestMs: now,
      positionKnown: false,
      lostSamples: longestBytes === null ? null : (events * longestBytes) >> 1,
      lostSamplesKind: longestBytes === null ? 'unknown' : 'upper-bound',
      detail: `The radio's buffer overran ${events === 1 ? 'once' : `${events} times`}${longestBytes === null ? '' : ` (longest so far ${longestBytes} bytes)`}. The radio does not report where.`,
    };
    this.counts_['hardware-overrun'] += events;
    this.late_.push(d);

    return d;
  }

  /** A break with no block to carry it (the radio went away). */
  immediate(cause: DiscontinuityCause, atSample: bigint, detail: string): Discontinuity {
    const now = this.now_();
    this.counts_[cause]++;

    return {
      id: ++this.id_,
      cause,
      detectedAtMs: now,
      firstSample: atSample.toString(),
      lastSample: atSample.toString(),
      earliestMs: now,
      latestMs: now,
      positionKnown: true,
      lostSamples: null,
      lostSamplesKind: 'unknown',
      detail,
    };
  }

  /** The breaks to attach to the block that starts at `startSample`, which is about to be sent. */
  takeForBlock(startSample: bigint): Discontinuity[] {
    const now = this.now_();
    const out: Discontinuity[] = this.late_;
    this.late_ = [];
    const at = startSample.toString();
    const known = (p: Pending): Discontinuity => ({
      id: ++this.id_,
      cause: p.cause,
      detectedAtMs: now,
      firstSample: at,
      lastSample: at,
      earliestMs: p.earliestMs,
      latestMs: now,
      positionKnown: true,
      lostSamples: p.lostSamples,
      lostSamplesKind: p.lostSamplesKind,
      ...(p.fromHz === undefined ? {} : { fromHz: p.fromHz }),
      ...(p.toHz === undefined ? {} : { toHz: p.toHz }),
      detail: p.detail,
    });
    if (!this.started_) {
      this.started_ = true;
      // Whatever was queued before the first block is part of starting, not a break in a running stream
      this.pending_ = [];
      this.refused_ = 0;
      out.push(known({ cause: 'start', lostSamples: 0, lostSamplesKind: 'none', detail: 'Start of the session.', earliestMs: now }));

      return out;
    }
    if (this.refused_ > 0) {
      out.push(
        known({
          cause: 'application-loss',
          lostSamples: this.refused_,
          lostSamplesKind: 'exact',
          detail: `${this.refused_} samples were refused because processing was too far behind.`,
          earliestMs: this.refusedSinceMs_,
        })
      );
      this.counts_['application-loss']++;
      this.refused_ = 0;
    }
    for (const p of this.pending_) {
      out.push(known(p));
      this.counts_[p.cause]++;
    }
    this.pending_ = [];

    return out;
  }
}
