/**
 * Keeps the record of stream breaks for the I/O worker: what broke the stream, when this software learned of it, where
 * in the stream it lies and how much is known about what was lost. Pure, so it is unit tested.
 *
 * A break sits at a known block boundary (a refused block, a retune, the start): it is attached to the next block and
 * processing state is reset there.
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

export class BreakLedger {
  private id_ = 0;
  private counts_: Record<DiscontinuityCause, number> = { ...NO_BREAKS };
  private pending_: Pending[] = [];
  private refused_ = 0;
  private refusedSinceMs_ = 0;
  private started_ = false;

  /** `now` returns ms since the epoch. */
  constructor(private readonly now_: () => number) {}

  reset(): void {
    this.id_ = 0;
    this.counts_ = { ...NO_BREAKS };
    this.pending_ = [];
    this.refused_ = 0;
    this.started_ = false;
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

  /** A break with no block to carry it (the receiver stopped with an error). */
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
    const out: Discontinuity[] = [];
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
