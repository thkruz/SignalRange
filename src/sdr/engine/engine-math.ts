/**
 * Pure helpers of the receiver engine: display mapping, hardware centre choice, test signal, continuity report.
 * No worker or DOM globals, so all of it is unit tested.
 */
import type { ContinuityReport, ContinuityVerdict, LossObservability } from '@rftk/rf-env';
import { continuityVerdict } from '@rftk/rf-env';
import type { DspStats, IoContinuity } from './protocol';

/** Part of the sampled bandwidth that is clear of the anti-alias filter's edge, as a fraction of the sample rate. */
export const USABLE_FRACTION = 0.84;
/** Views this narrow or narrower keep the hardware centre (and its leftover DC spike) outside the picture. */
const OFFSET_TUNE_MAX_SPAN_HZ = 500_000;

/**
 * Resample a spectrum onto a display. `dbfs` is in FFT order (DC at index 0). `out[b]` gets the mean linear power
 * (full scale = 1) of the FFT bins display bin `b` covers, for a display `spanHz` wide centred `viewOffsetHz` from the
 * hardware centre; display bins outside the sampled bandwidth get `fill`. `scratch` must be as long as `dbfs`.
 * Returns the median level in dBFS.
 */
export function mapSpectrum(dbfs: Float32Array, sampleRateHz: number, viewOffsetHz: number, spanHz: number, out: Float32Array, fill: number, scratch: Float32Array): number {
  const n = dbfs.length;
  const fs = sampleRateHz;
  const binHz = fs / n;
  const bins = out.length;
  const lo = viewOffsetHz - spanHz / 2;
  const perBin = spanHz / bins;
  for (let b = 0; b < bins; b++) {
    const f0 = lo + b * perBin;
    const f1 = f0 + perBin;
    if (f1 <= -fs / 2 || f0 >= fs / 2) {
      out[b] = fill;
      continue;
    }
    let k0 = Math.floor((Math.max(f0, -fs / 2) + fs / 2) / binHz);
    let k1 = Math.ceil((Math.min(f1, fs / 2) + fs / 2) / binHz);
    k0 = Math.max(0, Math.min(n - 1, k0));
    k1 = Math.max(k0 + 1, Math.min(n, k1));
    let acc = 0;
    for (let k = k0; k < k1; k++) {
      // k counts from -fs/2; FFT order has DC at index 0
      acc += 10 ** (dbfs[(k + n / 2) % n] / 10);
    }
    out[b] = acc / (k1 - k0);
  }
  scratch.set(dbfs);
  scratch.sort();

  return scratch[n >> 1];
}

/**
 * Hardware centre for a view. A retune breaks the sample stream, so the centre stays where it is while the view fits
 * inside the usable band and the centre spike is not inside a narrow view. Otherwise the view is re-centred, offset by
 * an eighth of the sample rate when the view is narrow so the spike stays out of it.
 */
export function chooseCentre(view: { centerHz: number; spanHz: number }, currentHz: number, sampleRateHz: number): number {
  const half = (sampleRateHz * USABLE_FRACTION) / 2;
  const lo = view.centerHz - view.spanHz / 2;
  const hi = view.centerHz + view.spanHz / 2;
  const narrow = view.spanHz <= OFFSET_TUNE_MAX_SPAN_HZ;
  const fits = lo >= currentHz - half && hi <= currentHz + half;
  const spikeInside = narrow && currentHz >= lo - 25_000 && currentHz <= hi + 25_000;
  if (fits && !spikeInside) {
    return currentHz;
  }
  const want = narrow ? view.centerHz + sampleRateHz / 8 : view.centerHz;

  return Math.round(want / 1000) * 1000;
}

export interface TestTone {
  /** Absolute frequency, Hz. */
  frequencyHz: number;
  /** Peak amplitude in 8-bit counts. */
  amplitude: number;
}

/** The test signal's two carriers for a receiver first centred on `centreHz`: a strong one above, a weak one below. */
export function testSignalTones(centreHz: number, sampleRateHz: number): TestTone[] {
  return [
    { frequencyHz: centreHz + sampleRateHz / 8, amplitude: 40 },
    { frequencyHz: centreHz - (5 * sampleRateHz) / 16, amplitude: 8 },
  ];
}

/**
 * One block of the built-in test signal, 8-bit interleaved I and Q: carriers at fixed absolute frequencies plus a little
 * noise, as seen by a receiver centred on `centreHz`. Like real signals, the carriers stay where they are when the
 * receiver retunes, and one outside the sampled band is simply not there. Each carrier is moved to the nearest
 * frequency that completes a whole number of cycles in the block (under 31 Hz at 8 MS/s and 131072 samples), so the
 * same block repeated is a continuous signal.
 */
export function testSignalBlock(samples: number, sampleRateHz: number, centreHz: number, tones: readonly TestTone[]): Int8Array {
  const out = new Int8Array(samples * 2);
  let seed = 0x2545f491;
  const noise = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;

    return ((seed >>> 0) / 0xffffffff - 0.5) * 6;
  };
  const inBand = tones
    .map((t) => ({ cycles: Math.round(((t.frequencyHz - centreHz) / sampleRateHz) * samples), amplitude: t.amplitude }))
    .filter((t) => Math.abs(t.cycles) < samples / 2);
  for (let i = 0; i < samples; i++) {
    let re = noise();
    let im = noise();
    for (const t of inBand) {
      // Reduce the phase before the trigonometry so it stays exact over a long block
      const ph = (2 * Math.PI * ((t.cycles * i) % samples)) / samples;
      re += t.amplitude * Math.cos(ph);
      im += t.amplitude * Math.sin(ph);
    }
    out[2 * i] = Math.round(re);
    out[2 * i + 1] = Math.round(im);
  }

  return out;
}

export interface ContinuitySummary {
  report: ContinuityReport;
  verdict: ContinuityVerdict;
  /** One plain sentence for the operator. */
  headline: string;
  /** Blocks the DSP worker finished later than real time. A timing fault, not lost samples. */
  lateBlocks: number;
}

/** What a HackRF over WebUSB can observe. The firmware counts overruns but not the bytes they cost. */
export const HACKRF_LOSS_OBSERVABILITY: LossObservability = { device: 'detected', transport: 'detected', application: 'exact' };
export const TEST_SIGNAL_LOSS_OBSERVABILITY: LossObservability = { device: 'none', transport: 'none', application: 'exact' };

/**
 * Builds the continuity report and its verdict from what the two workers counted. `clockUncertaintyPpm` is how far this
 * computer's clock may be off; the edge-timing term is added here.
 */
export function summariseContinuity(
  io: IoContinuity,
  dsp: DspStats | null,
  nominalSampleRateHz: number,
  observable: LossObservability,
  clockUncertaintyPpm = 50
): ContinuitySummary {
  const elapsedS = io.elapsedMs / 1000;
  const measuredRate = elapsedS > 0 ? io.samplesSinceFirst / elapsedS : nominalSampleRateHz;
  const report: ContinuityReport = {
    samplesDelivered: io.samplesDelivered,
    elapsedNs: String(Math.round(io.elapsedMs * 1e6)),
    nominalSampleRateHz,
    applicationLostSamples: io.applicationLostSamples,
    ringDroppedFrames: io.blocksRefused,
    // Samples the DSP worker could not take are counted where they were refused (ringDroppedFrames)
    dspOverruns: 0,
    transportFailures: io.transportFailures,
    transportShortTransfers: io.shortTransfers,
    discontinuities: io.discontinuities,
    deviceOverrunEvents: io.deviceOverrunEvents,
    deviceLongestOverrunBytes: io.deviceLongestOverrunBytes,
    deviceSentMinusHostBytes: io.deviceSentMinusHostBytes,
    unknownLossEvents: dsp?.indexGaps ?? 0,
    rateErrorPpm: elapsedS > 1 ? (measuredRate / nominalSampleRateHz - 1) * 1e6 : 0,
    // One block of timing slack at each end of the measurement, plus the clock itself
    rateErrorUncertaintyPpm: clockUncertaintyPpm + (elapsedS > 0 ? (2 * 0.033) / elapsedS : 1) * 1e6,
    audioUnderruns: null,
  };
  const verdict = continuityVerdict(report, observable);

  return { report, verdict, headline: headlineFor(report, verdict, io), lateBlocks: dsp?.lateBlocks ?? 0 };
}

function headlineFor(r: ContinuityReport, verdict: ContinuityVerdict, io: IoContinuity): string {
  if (verdict === 'loss') {
    const parts: string[] = [];
    if ((r.deviceOverrunEvents ?? 0) > 0) {
      parts.push(`the radio overran ${r.deviceOverrunEvents} time${r.deviceOverrunEvents === 1 ? '' : 's'} (longest ${r.deviceLongestOverrunBytes ?? '?'} bytes)`);
    }
    if (r.applicationLostSamples !== '0') {
      parts.push(`${r.applicationLostSamples} samples refused because processing fell behind`);
    }
    if (r.transportFailures + r.transportShortTransfers > 0) {
      parts.push(`${r.transportFailures + r.transportShortTransfers} USB transfers failed or came back short`);
    }
    if ((r.deviceSentMinusHostBytes ?? 0) > 0) {
      parts.push(`${r.deviceSentMinusHostBytes} bytes sent by the radio never arrived`);
    }
    if (r.unknownLossEvents > 0) {
      parts.push(`${r.unknownLossEvents} gaps in the sample count`);
    }

    return `Samples were lost: ${parts.join('; ')}.`;
  }
  if (verdict === 'inconsistent') {
    return 'The loss counters contradict each other, so nothing can be said about lost samples.';
  }
  if (verdict === 'no-loss-proven') {
    return 'No samples lost: the radio counted no overruns and every byte it sent arrived.';
  }
  if (io.countersSupported === false) {
    return 'No loss seen, but this radio firmware cannot report its own overruns.';
  }
  if (io.countersSupported === null) {
    return 'No loss seen. This source has no device counters to confirm it.';
  }

  return 'No loss seen so far: the radio reports no overruns. Sent and received bytes are compared when it stops.';
}
