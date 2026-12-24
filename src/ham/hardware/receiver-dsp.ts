/**
 * @file receiver-dsp - Signal processing for a real receiver's samples
 * @description Turns raw IQ blocks from a real radio (or a recording of one) into the two things the SDR program shows:
 * a power spectrum and receiver audio. Sample conversion, mixing, decimating filters and the spectrum estimate are the
 * rftk DSP kernels (lib/rftk/packages/dsp, the TypeScript reference the hardware validation harness checks against
 * NumPy). The demodulators that follow them (FM discriminator, envelope, sideband) are listening aids, not
 * measurements. Levels are dB relative to the converter's full scale (dBFS): nothing here is calibrated in dBm.
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */

import { linearPowerToDb } from '@app/utils/rftk-db';
import { convertIq, Fir, Nco, Spectrum } from '@rftk/dsp-kernels';
import type { HamMode } from '../ham-types';

export type IqWireFormat = 'cs8' | 'cu8';

/** Audio sample rate produced by the demodulators, Hz (input rate / 64 at 2.048 MS/s) */
export const AUDIO_RATE_HZ = 32_000;
/** FFT size of the spectrum estimate */
export const SPECTRUM_FFT = 4096;
/** FFT frames averaged into one spectrum (about 16 ms at 2.048 MS/s) */
const SPECTRUM_AVERAGES = 8;
const STAGE1_DECIM = 8;
const STAGE2_DECIM = 8;
/** Broadcast FM band: wide FM (75 kHz deviation, 200 kHz channel) whatever the receive filter says */
const BROADCAST_FM_HZ: readonly [number, number] = [87.5e6, 108e6];
const WFM_DEVIATION_HZ = 75_000;
/** De-emphasis time constant for broadcast FM in the Americas, seconds (ITU-R BS.450: 75 us; 50 us elsewhere) */
const WFM_DEEMPHASIS_S = 75e-6;

/** Hamming-windowed sinc low-pass, unity gain at 0 Hz */
export function lowPassTaps(count: number, cutoffHz: number, sampleRateHz: number): number[] {
  const taps: number[] = [];
  const fc = cutoffHz / sampleRateHz;
  const mid = (count - 1) / 2;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const x = i - mid;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const v = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (count - 1)));
    taps.push(v);
    sum += v;
  }

  return taps.map((v) => v / sum);
}

export type Demod = 'wfm' | 'nfm' | 'am' | 'usb' | 'lsb';

/** Which demodulator a mode, filter and frequency select */
export function demodFor(mode: HamMode, tunedHz: number): Demod {
  if (mode === 'AM') return 'am';
  if (mode === 'USB' || mode === 'CW' || mode === 'FT8' || mode === 'PKT') return 'usb';
  if (mode === 'LSB') return 'lsb';

  return tunedHz >= BROADCAST_FM_HZ[0] && tunedHz <= BROADCAST_FM_HZ[1] ? 'wfm' : 'nfm';
}

export interface ChannelSettings {
  /** Tuned frequency minus the hardware centre frequency, Hz */
  offsetHz: number;
  demod: Demod;
  /** Receive filter full width, Hz (ignored for wide FM) */
  filterHz: number;
}

export interface ChannelLevel {
  /** Power inside the receive filter, dBFS */
  channelDbfs: number;
  /** Median spectrum bin scaled to the receive filter width, dBFS */
  noiseDbfs: number;
}

export class ReceiverDsp {
  private readonly iq_: Float32Array;
  private readonly mix_: Float32Array;
  private readonly s1_: Float32Array;
  private readonly s2_: Float32Array;
  private readonly audio_: Float32Array;
  private readonly spectrum_: Spectrum;
  /** Latest spectrum, dBFS per bin in FFT order (DC first); null until the first one completes */
  private latest_: Float32Array | null = null;
  private spectrumSeq_ = 0;
  private sampleIndex_ = 0n;
  private channel_: ChannelSettings | null = null;
  private nco_: Nco | null = null;
  private fir1_: Fir | null = null;
  private fir2_: Fir | null = null;
  private audioTaps_: number[] = [];
  private audioHist_ = new Float32Array(0);
  private audioPhase_ = 0;
  private prevRe_ = 0;
  private prevIm_ = 0;
  private deemph_ = 0;
  private dcBlock_ = 0;
  private agc_ = 0.1;
  private ssbPhase_ = 0;
  private channelPower_ = 0;
  private sorted_: Float32Array;

  constructor(
    readonly sampleRateHz: number,
    readonly maxBlockSamples: number
  ) {
    this.iq_ = new Float32Array(2 * maxBlockSamples);
    this.mix_ = new Float32Array(2 * maxBlockSamples);
    this.s1_ = new Float32Array(2 * (Math.floor(maxBlockSamples / STAGE1_DECIM) + 1));
    this.s2_ = new Float32Array(2 * (Math.floor(maxBlockSamples / (STAGE1_DECIM * STAGE2_DECIM)) + 2));
    this.audio_ = new Float32Array(Math.floor(maxBlockSamples / (STAGE1_DECIM * STAGE2_DECIM)) + 2);
    this.spectrum_ = new Spectrum(SPECTRUM_FFT, 'hann', SPECTRUM_AVERAGES);
    this.sorted_ = new Float32Array(SPECTRUM_FFT);
  }

  /** Counts completed spectra, so a display can tell a new one from a repeat */
  get spectrumSeq(): number {
    return this.spectrumSeq_;
  }

  /** The hardware was retuned or samples were lost: averaging and filter history no longer describe the input */
  discontinuity(): void {
    this.spectrum_.reset();
    this.latest_ = null;
    this.resetChannel_();
  }

  setChannel(c: ChannelSettings | null): void {
    const old = this.channel_;
    this.channel_ = c;
    if (!c || !old || old.demod !== c.demod || old.filterHz !== c.filterHz || Math.abs(old.offsetHz - c.offsetHz) > 0.5) {
      this.resetChannel_();
    }
  }

  private resetChannel_(): void {
    this.nco_ = null;
    this.fir1_ = null;
    this.fir2_ = null;
    this.prevRe_ = 0;
    this.prevIm_ = 0;
    this.deemph_ = 0;
    this.dcBlock_ = 0;
    this.audioPhase_ = 0;
    this.audioHist_ = new Float32Array(0);
  }

  private build_(c: ChannelSettings): void {
    const fs = this.sampleRateHz;
    const fs1 = fs / STAGE1_DECIM;
    const wide = c.demod === 'wfm';
    // Sideband modes: put the middle of the sideband at 0 Hz, filter, then shift it back up to audio
    const side = c.demod === 'usb' ? c.filterHz / 2 : c.demod === 'lsb' ? -c.filterHz / 2 : 0;
    this.nco_ = new Nco(-(c.offsetHz + side) / fs, 0);
    this.fir1_ = new Fir(lowPassTaps(127, wide ? 100_000 : 60_000, fs), STAGE1_DECIM, false, this.maxBlockSamples);
    if (wide) {
      this.fir2_ = null;
      this.audioTaps_ = lowPassTaps(63, 15_000, fs1);
      this.audioHist_ = new Float32Array(this.audioTaps_.length - 1);
    } else {
      const half = Math.max(250, Math.min(c.filterHz / 2, 15_000));
      this.fir2_ = new Fir(lowPassTaps(95, half, fs1), STAGE2_DECIM, false, Math.floor(this.maxBlockSamples / STAGE1_DECIM) + 1);
    }
  }

  /**
   * Process one block of samples. Returns the audio produced (a view that is overwritten by the next call),
   * empty when no channel is set.
   */
  push(data: Int8Array | Uint8Array, format: IqWireFormat, count: number): Float32Array {
    const n = Math.min(count, this.maxBlockSamples);
    const iq = this.iq_;
    convertIq(format, data.subarray(0, 2 * n), iq);
    // Remove the converter's DC offset (the spike at the centre frequency) with the block mean
    let mi = 0;
    let mq = 0;
    for (let i = 0; i < n; i++) {
      mi += iq[2 * i];
      mq += iq[2 * i + 1];
    }
    mi /= n;
    mq /= n;
    for (let i = 0; i < n; i++) {
      iq[2 * i] -= mi;
      iq[2 * i + 1] -= mq;
    }
    this.spectrum_.push(iq, n, this.sampleIndex_, (o) => {
      this.latest_ = this.latest_ ?? new Float32Array(SPECTRUM_FFT);
      this.latest_.set(o.dbfs);
      this.spectrumSeq_++;
    });
    this.sampleIndex_ += BigInt(n);
    const c = this.channel_;
    if (!c) {
      return this.audio_.subarray(0, 0);
    }
    if (!this.nco_ || !this.fir1_) {
      this.build_(c);
    }
    const mix = this.mix_;
    mix.set(iq.subarray(0, 2 * n));
    (this.nco_ as Nco).mix(mix, n);
    const n1 = (this.fir1_ as Fir).process(mix, n, this.s1_);

    return c.demod === 'wfm' ? this.wideFm_(n1) : this.narrow_(c, n1);
  }

  /** Broadcast FM: discriminate at the first decimated rate, de-emphasise, low-pass to audio */
  private wideFm_(n1: number): Float32Array {
    const fs1 = this.sampleRateHz / STAGE1_DECIM;
    const s = this.s1_;
    const gain = fs1 / (2 * Math.PI * WFM_DEVIATION_HZ);
    const alpha = 1 - Math.exp(-1 / (fs1 * WFM_DEEMPHASIS_S));
    const taps = this.audioTaps_;
    const hist = this.audioHist_;
    const m = taps.length;
    const work = new Float32Array(hist.length + n1);
    work.set(hist);
    let pr = this.prevRe_;
    let pi = this.prevIm_;
    let de = this.deemph_;
    let pw = 0;
    for (let i = 0; i < n1; i++) {
      const re = s[2 * i];
      const im = s[2 * i + 1];
      pw += re * re + im * im;
      const d = Math.atan2(im * pr - re * pi, re * pr + im * pi) * gain;
      pr = re;
      pi = im;
      de += alpha * (d - de);
      work[hist.length + i] = de;
    }
    this.prevRe_ = pr;
    this.prevIm_ = pi;
    this.deemph_ = de;
    this.channelPower_ = n1 > 0 ? pw / n1 : this.channelPower_;
    let out = 0;
    let at = this.audioPhase_;
    for (; at < n1; at += STAGE2_DECIM) {
      let acc = 0;
      const base = at + m - 1;
      for (let t = 0; t < m; t++) acc += taps[t] * work[base - t];
      this.audio_[out++] = acc;
    }
    this.audioPhase_ = at - n1;
    hist.set(work.subarray(n1, n1 + hist.length));

    return this.audio_.subarray(0, out);
  }

  /** Narrow modes: second decimating filter (the receive filter), then FM, AM or sideband detection at the audio rate */
  private narrow_(c: ChannelSettings, n1: number): Float32Array {
    const n2 = (this.fir2_ as Fir).process(this.s1_, n1, this.s2_);
    const s = this.s2_;
    const out = this.audio_;
    let pw = 0;
    for (let i = 0; i < n2; i++) pw += s[2 * i] * s[2 * i] + s[2 * i + 1] * s[2 * i + 1];
    this.channelPower_ = n2 > 0 ? pw / n2 : this.channelPower_;
    if (c.demod === 'nfm') {
      // Full scale at a fifth of the filter width: 5 kHz deviation in a 25 kHz channel, 2.5 kHz in 12.5 kHz
      const gain = AUDIO_RATE_HZ / (2 * Math.PI * Math.max(500, c.filterHz * 0.2));
      const alpha = 1 - Math.exp((-2 * Math.PI * 3000) / AUDIO_RATE_HZ);
      let pr = this.prevRe_;
      let pi = this.prevIm_;
      let de = this.deemph_;
      for (let i = 0; i < n2; i++) {
        const re = s[2 * i];
        const im = s[2 * i + 1];
        const d = Math.atan2(im * pr - re * pi, re * pr + im * pi) * gain;
        pr = re;
        pi = im;
        de += alpha * (d - de);
        out[i] = de;
      }
      this.prevRe_ = pr;
      this.prevIm_ = pi;
      this.deemph_ = de;
    } else {
      // AM envelope or sideband product, then a slow gain control toward a constant loudness
      const step = c.demod === 'am' ? 0 : ((c.demod === 'usb' ? 1 : -1) * c.filterHz) / 2 / AUDIO_RATE_HZ;
      let ph = this.ssbPhase_;
      let dc = this.dcBlock_;
      let agc = this.agc_;
      for (let i = 0; i < n2; i++) {
        const re = s[2 * i];
        const im = s[2 * i + 1];
        let v: number;
        if (c.demod === 'am') {
          v = Math.hypot(re, im);
          dc += 0.001 * (v - dc);
          v -= dc;
        } else {
          v = re * Math.cos(2 * Math.PI * ph) - im * Math.sin(2 * Math.PI * ph);
          ph += step;
          ph -= Math.floor(ph);
        }
        agc += 0.0005 * (Math.abs(v) - agc);
        out[i] = (0.25 * v) / Math.max(agc, 1e-6);
      }
      this.ssbPhase_ = ph;
      this.dcBlock_ = dc;
      this.agc_ = agc;
    }

    return out.subarray(0, n2);
  }

  /** Signal and noise in the receive filter, from the last block and the last spectrum */
  level(): ChannelLevel | null {
    const c = this.channel_;
    const sp = this.latest_;
    if (!c || !sp) {
      return null;
    }
    this.sorted_.set(sp);
    this.sorted_.sort();
    const medianDb = this.sorted_[SPECTRUM_FFT >> 1];
    const width = c.demod === 'wfm' ? 200_000 : c.filterHz;
    // Median bin power over the Hann noise bandwidth (1.5 bins) gives a density; scale it to the filter width
    const noiseDbfs = medianDb - linearPowerToDb((1.5 * this.sampleRateHz) / SPECTRUM_FFT) + linearPowerToDb(width);

    return { channelDbfs: linearPowerToDb(Math.max(this.channelPower_, 1e-12)), noiseDbfs };
  }

  /**
   * Resample the latest spectrum onto a display: `out[b]` is the mean linear power (full scale = 1) of the FFT bins that
   * display bin `b` covers, for a display `spanHz` wide centred `viewOffsetHz` from the hardware centre. Display bins
   * outside the sampled bandwidth get `fill`. Returns the median level in dBFS, or null when there is no spectrum yet.
   */
  spectrumRow(viewOffsetHz: number, spanHz: number, out: Float32Array, fill: number): number | null {
    const sp = this.latest_;
    if (!sp) {
      return null;
    }
    const fs = this.sampleRateHz;
    const binHz = fs / SPECTRUM_FFT;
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
      k0 = Math.max(0, Math.min(SPECTRUM_FFT - 1, k0));
      k1 = Math.max(k0 + 1, Math.min(SPECTRUM_FFT, k1));
      let acc = 0;
      for (let k = k0; k < k1; k++) {
        // k counts from -fs/2; FFT order has DC at index 0
        acc += 10 ** (sp[(k + SPECTRUM_FFT / 2) % SPECTRUM_FFT] / 10);
      }
      out[b] = acc / (k1 - k0);
    }
    this.sorted_.set(sp);
    this.sorted_.sort();

    return this.sorted_[SPECTRUM_FFT >> 1];
  }
}
