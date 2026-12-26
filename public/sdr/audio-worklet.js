// Audio output of the receiver engine (Phase 51 stage 2). Loaded as an AudioWorklet module; the class is exported so
// unit tests can drive it without a sound card. Plain JavaScript: a worklet module is fetched as a file, not bundled.
//
// Demodulated audio arrives from the DSP worker at the radio's pace (50 kHz by the radio's clock, in lumps of one USB
// block). The sound card takes samples at its own pace (48 kHz or 44.1 kHz by its own clock). The two clocks differ by
// tens of parts per million and neither can be steered, so this buffer resamples: it reads the incoming audio at a
// ratio that is nudged, a few parts per million at a time, to hold the amount buffered at a target. Latency therefore
// stays where it was set for as long as the receiver runs.

const HALF_TAPS = 8;
const PHASES = 128;
/** Blocks of audio held at least, so that one block may come a whole block late. */
const HOLD_BLOCKS = 2;
/** After a gap the amount held grows by this factor, up to LEARNED_MAX_MS. */
const GAP_GROWTH = 1.5;
/** Three blocks at 1 MS/s, 131 ms each. More would be heard as a slow receiver. */
const LEARNED_MAX_MS = 400;
/** Hold this much more than the longest wait between two blocks */
const WAIT_MARGIN_MS = 30;
/** Quiet for this long: give back what was learned, this many ms each second */
const FORGET_AFTER_MS = 120_000;
const FORGET_MS_PER_S = 0.5;
/** A burst may carry this many blocks above the target before the oldest audio is dropped */
const BURST_BLOCKS = 2.2;
/** Blocks and incidents kept to find out where a wait came from */
const TRACE_BLOCKS = 6;
const MAX_INCIDENTS = 8;

/** Windowed-sinc interpolation table: PHASES + 1 rows of 2 * HALF_TAPS taps, each row summing to 1. */
function sincTable(cutoff) {
  const taps = 2 * HALF_TAPS;
  const table = new Float32Array((PHASES + 1) * taps);
  for (let p = 0; p <= PHASES; p++) {
    const frac = p / PHASES;
    let sum = 0;
    for (let k = 0; k < taps; k++) {
      // Tap k weights the input sample at offset (k - HALF_TAPS + 1) from floor(position)
      const x = k - HALF_TAPS + 1 - frac;
      const s = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
      // Blackman window over the kernel's span
      const w = 0.42 + 0.5 * Math.cos((Math.PI * x) / HALF_TAPS) + 0.08 * Math.cos((2 * Math.PI * x) / HALF_TAPS);
      const v = Math.abs(x) >= HALF_TAPS ? 0 : s * w;
      table[p * taps + k] = v;
      sum += v;
    }
    for (let k = 0; k < taps; k++) {
      table[p * taps + k] /= sum;
    }
  }

  return table;
}

export class ElasticBuffer {
  /**
   * @param {{ outputRateHz: number, targetMs?: number, maxExtraMs?: number, capacityS?: number }} o
   */
  constructor(o) {
    this.outputRateHz = o.outputRateHz;
    // Least amount to hold (see holdMs). 65 ms: two 16.4 ms blocks of margin under the lowest level in steady state. A 45 ms target left about 30 ms,
    // and one 28 ms dropout was measured when the browser opened another window.
    this.targetMs = o.targetMs ?? 65;
    /** Amount to hold learned from gaps in this session, ms. 0 until the first gap. */
    this.learnedMs = 0;
    this.lastWaitMs = null;
    /** Trim back to the target when this much more than the target is buffered. */
    this.maxExtraMs = o.maxExtraMs ?? 150;
    this.capacityS = o.capacityS ?? 2;
    this.inputRateHz = 0;
    this.ring = new Float32Array(0);
    this.table = null;
    /** Input samples written, and the fractional read position, both counted from the start of the stream. */
    this.written = 0;
    this.pos = 0;
    this.state = 'idle';
    this.gain = 1;
    this.gainNow = 1;
    this.lastBlockMs = 0;
    this.smoothedMs = 0;
    this.integral = 0;
    this.correction = 0;
    this.draining = false;
    this.fadeInLeft = 0;
    this.probes = [];
    this.probe = null;
    this.resetStats();
  }

  resetStats() {
    // Longest wait between audio blocks: as they left the radio's driver, and as they reached this buffer
    this.sourceGapMaxMs = 0;
    this.arrivalGapMaxMs = 0;
    this.lastSourceMs = null;
    this.lastArrivalMs = null;
    /** The last blocks, and copies of that list from when the audio ran dry or was trimmed */
    this.trace = [];
    this.incidents = [];
    this.isDry = false;
    this.underruns = 0;
    this.overruns = 0;
    this.droppedSamples = 0;
    this.framesPlayed = 0;
    this.framesSilent = 0;
    this.breaksFaded = 0;
    this.occMin = Number.POSITIVE_INFINITY;
    this.occMax = 0;
    this.occSum = 0;
    this.occN = 0;
  }

  /** Audio waiting to be played, ms. */
  get occupancyMs() {
    return this.inputRateHz ? ((this.written - this.pos) / this.inputRateHz) * 1000 : 0;
  }

  /**
   * Amount of audio to hold now, ms. The simulated USB radio delivers 54.6 ms or more at a time: a 65 ms target would leave
   * only half a block of margin, so the target follows the block length, and grows after a gap on a computer that is too busy.
   */
  get holdMs() {
    return Math.max(this.targetMs, HOLD_BLOCKS * this.lastBlockMs, this.learnedMs);
  }

  /** More than this above the target is dropped, ms */
  get extraMs() {
    return Math.max(this.maxExtraMs, BURST_BLOCKS * this.lastBlockMs);
  }

  /**
   * Learn from the wait before this block. The wait itself says how much to hold, so one gap is enough, and a wait that
   * was only just covered counts before it is ever heard.
   */
  learn(waitMs, atMs) {
    const needMs = Math.min(LEARNED_MAX_MS, waitMs + WAIT_MARGIN_MS);
    if (needMs >= this.holdMs) {
      this.learnedMs = needMs;
      this.lastWaitMs = atMs;
    } else if (this.learnedMs > 0) {
      this.lastWaitMs ??= atMs;
      if (atMs - this.lastWaitMs > FORGET_AFTER_MS) {
        this.learnedMs = Math.max(0, this.learnedMs - (FORGET_MS_PER_S * waitMs) / 1000);
      }
    }
  }

  /** Keep the way of the last blocks */
  note(kind) {
    if (this.incidents.length === MAX_INCIDENTS) {
      this.incidents.shift();
    }
    this.incidents.push({ kind, holdMs: this.holdMs, blocks: [...this.trace] });
  }

  setInputRate(rateHz) {
    if (rateHz === this.inputRateHz) {
      return;
    }
    this.inputRateHz = rateHz;
    this.ring = new Float32Array(Math.ceil(rateHz * this.capacityS));
    // Reading faster than writing (a lower output rate) needs the kernel's cutoff lowered to the output's band
    this.table = sincTable(Math.min(1, this.outputRateHz / rateHz) * 0.92);
    this.clear();
  }

  clear() {
    this.ring.fill(0);
    this.written = 0;
    this.pos = 0;
    this.state = 'idle';
    this.integral = 0;
    this.correction = 0;
    this.draining = false;
    this.learnedMs = 0;
    this.lastWaitMs = null;
    this.lastArrivalMs = null;
    this.probes.length = 0;
  }

  /** Fades the samples between `from` and `to` (stream indices, already written, not yet read) from gain a to gain b. */
  ramp(from, to, a, b) {
    const n = to - from;
    const cap = this.ring.length;
    for (let i = 0; i < n; i++) {
      this.ring[(from + i) % cap] *= a + ((b - a) * (i + 1)) / n;
    }
  }

  /**
   * @param {Float32Array} samples mono audio at rateHz
   * @param {number} rateHz
   * @param {boolean} afterBreak these samples do not follow the previous ones
   * @param {{ arrivedAtMs: number, blockMs: number, atMs?: number, seq?: number, startedAtMs?: number, sentAtMs?: number } | null} meta
   */
  push(samples, rateHz, afterBreak, meta) {
    this.setInputRate(rateHz);
    const cap = this.ring.length;
    const n = samples.length;
    if (n === 0 || n > cap) {
      return;
    }
    this.draining = false;
    const fade = Math.min(n, Math.round(rateHz * 0.003));
    if (afterBreak && this.state === 'playing') {
      // Fade the unread tail out and the new audio in, so the splice does not click
      const unread = Math.max(0, this.written - Math.ceil(this.pos) - HALF_TAPS);
      const tail = Math.min(fade, unread);
      if (tail > 0) {
        this.ramp(this.written - tail, this.written, 1, 0);
      }
      this.breaksFaded++;
    }
    const start = this.written;
    for (let i = 0; i < n; i++) {
      this.ring[(start + i) % cap] = samples[i];
    }
    this.written += n;
    if (afterBreak) {
      this.ramp(start, start + fade, 0, 1);
    }
    if (meta) {
      if (!afterBreak && this.lastSourceMs !== null && Number.isFinite(meta.arrivedAtMs)) {
        this.sourceGapMaxMs = Math.max(this.sourceGapMaxMs, meta.arrivedAtMs - this.lastSourceMs);
      }
      this.lastBlockMs = meta.blockMs;
      if (!afterBreak && this.lastArrivalMs !== null && Number.isFinite(meta.atMs)) {
        const waitMs = meta.atMs - this.lastArrivalMs;
        this.arrivalGapMaxMs = Math.max(this.arrivalGapMaxMs, waitMs);
        this.learn(waitMs, meta.atMs);
      }
      this.lastSourceMs = Number.isFinite(meta.arrivedAtMs) ? meta.arrivedAtMs : null;
      this.lastArrivalMs = Number.isFinite(meta.atMs) ? meta.atMs : null;
      // The first three times are on the workers' clock, `atMs` on the sound card's
      const { seq, arrivedAtMs, startedAtMs, sentAtMs, atMs } = meta;
      const step = { seq, arrivedAtMs, startedAtMs, sentAtMs, atMs, occupancyMs: this.occupancyMs };
      this.trace.push(step);
      // The block that came too late is the one that explains it
      if (this.isDry) {
        this.incidents.at(-1)?.blocks.push(step);
        this.isDry = false;
      }
      if (this.trace.length > TRACE_BLOCKS) {
        this.trace.shift();
      }
      this.probes.push({ at: start, arrivedAtMs: meta.arrivedAtMs, blockMs: meta.blockMs });
      if (this.probes.length > 16) {
        this.probes.shift();
      }
    }
    const occ = this.occupancyMs;
    if (occ > this.holdMs + this.extraMs) {
      // Far too much buffered (the sound card stalled, or audio arrived in a burst): drop the oldest, keep the target
      const keep = Math.round((this.holdMs / 1000) * rateHz);
      const drop = Math.floor(this.written - this.pos) - keep;
      if (drop > 0) {
        this.pos += drop;
        this.overruns++;
        this.note('trim');
        this.droppedSamples += drop;
        this.fadeInLeft = Math.round(this.outputRateHz * 0.003);
        this.smoothedMs = this.holdMs;
      }
    }
    if (this.state === 'idle') {
      this.state = 'filling';
      // Nothing older than this is worth playing
      this.pos = Math.max(this.pos, start);
    }
  }

  /** The stream ended on purpose (receiver stopped or silenced): play out with a fade and go quiet. Not an underrun. */
  flush() {
    if (this.state === 'playing') {
      this.draining = true;
    } else {
      this.clear();
    }
  }

  /**
   * Fills `out` with the next frames for the sound card.
   * @param {Float32Array} out
   * @param {number} frame context frame number of out[0]
   */
  pull(out, frame) {
    const n = out.length;
    const rate = this.inputRateHz;
    if (!rate || this.state === 'idle') {
      out.fill(0);
      this.framesSilent += n;

      return;
    }
    const occNow = this.occupancyMs;
    const holdMs = this.holdMs;
    if (this.state === 'filling') {
      // Start a little above the target: blocks arrive in lumps and the level sags by one lump before the next
      if (occNow < holdMs + this.lastBlockMs / 2) {
        out.fill(0);
        this.framesSilent += n;

        return;
      }
      // Lumps can carry the level well past that threshold. Skip the excess, so playback starts at the level the
      // loop will hold and latency does not depend on how the first blocks happened to arrive.
      const startAt = this.written - ((holdMs + this.lastBlockMs / 2) / 1000) * rate;
      if (startAt > this.pos) {
        this.pos = startAt;
      }
      this.state = 'playing';
      this.smoothedMs = holdMs;
      this.integral = 0;
      this.fadeInLeft = Math.round(this.outputRateHz * 0.003);
    }
    // Rate control: hold the smoothed level at the target with a slow proportional-integral loop
    const dt = n / this.outputRateHz;
    this.smoothedMs += (occNow - this.smoothedMs) * Math.min(1, dt / 1.0);
    const error = (this.smoothedMs - holdMs) / 1000;
    this.integral = Math.max(-0.001, Math.min(0.001, this.integral + 0.0008 * error * dt));
    this.correction = Math.max(-0.003, Math.min(0.003, 0.04 * error + this.integral));
    const step = (rate / this.outputRateHz) * (1 + this.correction);
    const cap = this.ring.length;
    const taps = 2 * HALF_TAPS;
    const table = this.table;
    const gainStep = (this.gain - this.gainNow) / n;
    const fadeLen = Math.round(this.outputRateHz * 0.003);
    let pos = this.pos;
    let i = 0;
    for (; i < n; i++) {
      const base = Math.floor(pos);
      if (base + HALF_TAPS >= this.written) {
        break;
      }
      while (this.probes.length > 0 && this.probes[0].at <= base) {
        const p = this.probes.shift();
        this.probe = { arrivedAtMs: p.arrivedAtMs, blockMs: p.blockMs, playedAtFrame: frame + i };
      }
      const f = (pos - base) * PHASES;
      const p0 = Math.floor(f);
      const w = f - p0;
      const r0 = p0 * taps;
      const r1 = r0 + taps;
      let acc = 0;
      // base - HALF_TAPS + 1 can be negative only before the first samples; the ring is zero there
      let idx = (base - HALF_TAPS + 1 + cap) % cap;
      for (let k = 0; k < taps; k++) {
        acc += this.ring[idx] * (table[r0 + k] * (1 - w) + table[r1 + k] * w);
        idx = idx + 1 === cap ? 0 : idx + 1;
      }
      this.gainNow += gainStep;
      let g = this.gainNow;
      if (this.fadeInLeft > 0) {
        g *= 1 - this.fadeInLeft / fadeLen;
        this.fadeInLeft--;
      }
      out[i] = acc * g;
      pos += step;
    }
    this.pos = pos;
    this.framesPlayed += i;
    if (this.draining) {
      // Planned end: fade this quantum out and stop
      for (let k = 0; k < i; k++) {
        out[k] *= 1 - (k + 1) / i;
      }
      out.fill(0, i);
      this.framesSilent += n - i;
      this.clear();

      return;
    }
    if (i < n) {
      // Ran dry while audio was expected. Fade what there was so the stop is not a click, and wait to refill.
      for (let k = 0; k < i; k++) {
        out[k] *= 1 - (k + 1) / i;
      }
      out.fill(0, i);
      this.framesSilent += n - i;
      this.underruns++;
      this.note('dry');
      this.isDry = true;
      this.learnedMs = Math.min(LEARNED_MAX_MS, holdMs * GAP_GROWTH);
      this.lastWaitMs = null;
      this.state = 'filling';
      this.pos = this.written;
      this.probes.length = 0;
    }
    const occ = this.occupancyMs;
    this.occMin = Math.min(this.occMin, occ);
    this.occMax = Math.max(this.occMax, occ);
    this.occSum += occ;
    this.occN++;
  }

  /** Figures for the page; clears the min, mean and max so each report covers its own interval. */
  report(frame) {
    const s = {
      type: 'stats',
      outputRateHz: this.outputRateHz,
      state: this.state,
      occupancyMs: this.occupancyMs,
      occupancyMinMs: this.occN ? this.occMin : this.occupancyMs,
      occupancyMeanMs: this.occN ? this.occSum / this.occN : this.occupancyMs,
      occupancyMaxMs: this.occN ? this.occMax : this.occupancyMs,
      targetMs: this.holdMs,
      correctionPpm: this.state === 'playing' ? this.correction * 1e6 : 0,
      underruns: this.underruns,
      overruns: this.overruns,
      droppedSamples: this.droppedSamples,
      framesPlayed: this.framesPlayed,
      framesSilent: this.framesSilent,
      breaksFaded: this.breaksFaded,
      sourceGapMaxMs: this.sourceGapMaxMs,
      arrivalGapMaxMs: this.arrivalGapMaxMs,
      incidents: this.incidents,
      probe: this.probe,
      frame,
    };
    this.occMin = Number.POSITIVE_INFINITY;
    this.occMax = 0;
    this.occSum = 0;
    this.occN = 0;

    return s;
  }
}

if (typeof registerProcessor === 'function') {
  class SdrElasticProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      // `sampleRate` and `currentFrame` are globals of the worklet scope
      this.buffer = new ElasticBuffer({ outputRateHz: sampleRate });
      this.sinceReport = 0;
      this.port.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'port') {
          m.port.onmessage = (e) => {
            const a = e.data;
            if (a.type === 'audio') {
              this.buffer.push(a.samples, a.rateHz, a.afterBreak, { ...a, samples: undefined, atMs: currentTime * 1000 });
            } else if (a.type === 'flush') {
              this.buffer.flush();
            }
          };
        } else if (m.type === 'volume') {
          this.buffer.gain = Math.max(0, Math.min(1, m.gain));
        } else if (m.type === 'target') {
          this.buffer.targetMs = Math.max(10, Math.min(500, m.targetMs));
        } else if (m.type === 'reset-stats') {
          this.buffer.resetStats();
        }
      };
    }

    process(_inputs, outputs) {
      const out = outputs[0];
      if (!out || out.length === 0) {
        return true;
      }
      this.buffer.pull(out[0], currentFrame);
      for (let c = 1; c < out.length; c++) {
        out[c].set(out[0]);
      }
      this.sinceReport += out[0].length;
      if (this.sinceReport >= sampleRate / 4) {
        this.sinceReport = 0;
        this.port.postMessage(this.buffer.report(currentFrame));
      }

      return true;
    }
  }
  registerProcessor('sdr-elastic', SdrElasticProcessor);
}
