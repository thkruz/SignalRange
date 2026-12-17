import { describe, expect, it, vi } from 'vitest';
import { parseSigmfMeta, RecordingRadio } from '../../../src/ham/hardware/real-radio';
import { hardwareCentreFor } from '../../../src/ham/hardware/real-receiver';
import { AUDIO_RATE_HZ, demodFor, lowPassTaps, ReceiverDsp, SPECTRUM_FFT } from '../../../src/ham/hardware/receiver-dsp';

const FS = 2_048_000;
const BLOCK = 131_072;

/** A frequency-modulated carrier as HackRF bytes: carrier `offsetHz` from the centre, one audio tone */
function fmBlocks(blocks: number, offsetHz: number, toneHz: number, deviationHz: number, amplitude = 0.5): Int8Array[] {
  const out: Int8Array[] = [];
  let n = 0;
  for (let b = 0; b < blocks; b++) {
    const data = new Int8Array(2 * BLOCK);
    for (let i = 0; i < BLOCK; i++, n++) {
      const t = n / FS;
      const ph = 2 * Math.PI * offsetHz * t - (deviationHz / toneHz) * Math.cos(2 * Math.PI * toneHz * t);
      data[2 * i] = Math.round(128 * amplitude * Math.cos(ph));
      data[2 * i + 1] = Math.round(128 * amplitude * Math.sin(ph));
    }
    out.push(data);
  }

  return out;
}

/** Amplitude of one tone in a block of audio (single-bin Fourier sum) */
function toneAmplitude(x: Float32Array, hz: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos((2 * Math.PI * hz * i) / AUDIO_RATE_HZ);
    im += x[i] * Math.sin((2 * Math.PI * hz * i) / AUDIO_RATE_HZ);
  }

  return (2 * Math.hypot(re, im)) / x.length;
}

function demodulate(blocks: Int8Array[], channel: Parameters<ReceiverDsp['setChannel']>[0]): { dsp: ReceiverDsp; last: Float32Array } {
  const dsp = new ReceiverDsp(FS, BLOCK);
  dsp.setChannel(channel);
  let last = new Float32Array(0);
  for (const b of blocks) last = Float32Array.from(dsp.push(b, 'cs8', BLOCK));

  return { dsp, last };
}

describe('ReceiverDsp', () => {
  it('demodulates broadcast FM to the tone at the level its deviation gives', () => {
    const { last } = demodulate(fmBlocks(4, 250_000, 1000, 50_000), { offsetHz: 250_000, demod: 'wfm', filterHz: 15_000 });
    // 50 kHz of 75 kHz full deviation, through 75 us de-emphasis at 1 kHz
    const expected = 50 / 75 / Math.hypot(1, 2 * Math.PI * 1000 * 75e-6);
    expect(last.length).toBe(BLOCK / 64);
    expect(toneAmplitude(last, 1000)).toBeCloseTo(expected, 1);
    expect(toneAmplitude(last, 3000)).toBeLessThan(0.02);
  });

  it('demodulates narrow FM with full scale at a fifth of the filter width', () => {
    const { last } = demodulate(fmBlocks(4, -300_000, 500, 2500), { offsetHz: -300_000, demod: 'nfm', filterHz: 12_500 });
    const lowPass = 1 / Math.hypot(1, 500 / 3000);
    expect(toneAmplitude(last, 500)).toBeCloseTo(lowPass, 1);
  });

  it('hears nothing when tuned away from the carrier', () => {
    const { last, dsp } = demodulate(fmBlocks(3, 250_000, 1000, 50_000), { offsetHz: -400_000, demod: 'nfm', filterHz: 12_500 });
    const lv = dsp.level();
    expect(last.length).toBeGreaterThan(0);
    expect(lv).not.toBeNull();
    expect((lv as NonNullable<typeof lv>).channelDbfs).toBeLessThan(-50);
  });

  it('puts the carrier in the right display bin and reports the median level', () => {
    const { dsp } = demodulate(fmBlocks(2, 250_000, 1000, 2000), null);
    const row = new Float32Array(512);
    const median = dsp.spectrumRow(0, FS, row, 0);
    let peak = 0;
    for (let i = 1; i < row.length; i++) if (row[i] > row[peak]) peak = i;
    // Display bin of +250 kHz in a span of FS centred on the hardware centre
    expect(peak).toBe(Math.floor(((250_000 + FS / 2) / FS) * 512));
    // -6 dBFS of carrier and sidebands, spread over the eight FFT bins one display bin averages
    expect(10 * Math.log10(row[peak])).toBeGreaterThan(-20);
    expect(median).toBeLessThan(-60);
    expect(dsp.spectrumSeq).toBeGreaterThan(0);
  });

  it('fills display bins outside the sampled bandwidth and offsets the view', () => {
    const { dsp } = demodulate(fmBlocks(2, 250_000, 1000, 2000), null);
    const row = new Float32Array(100);
    // A 100 kHz span centred on the carrier: the peak is in the middle
    dsp.spectrumRow(250_000, 100_000, row, 0);
    let peak = 0;
    for (let i = 1; i < row.length; i++) if (row[i] > row[peak]) peak = i;
    expect(Math.abs(peak - 50)).toBeLessThanOrEqual(1);
    dsp.spectrumRow(3 * FS, 100_000, row, 7);
    expect(Array.from(row).every((v) => v === 7)).toBe(true);
  });

  it('drops its spectrum on a discontinuity until a new one completes', () => {
    const blocks = fmBlocks(2, 0, 1000, 2000);
    const { dsp } = demodulate(blocks, null);
    dsp.discontinuity();
    expect(dsp.spectrumRow(0, FS, new Float32Array(8), 0)).toBeNull();
    dsp.push(blocks[0], 'cs8', BLOCK);
    expect(dsp.spectrumRow(0, FS, new Float32Array(8), 0)).not.toBeNull();
  });

  it('builds unity-gain low-pass taps', () => {
    const taps = lowPassTaps(127, 100_000, FS);
    expect(taps.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(taps.length).toBe(127);
    expect(SPECTRUM_FFT).toBe(4096);
  });

  it('picks the demodulator from the mode and the band', () => {
    expect(demodFor('FM', 89.7e6)).toBe('wfm');
    expect(demodFor('FM', 146.52e6)).toBe('nfm');
    expect(demodFor('AM', 89.7e6)).toBe('am');
    expect(demodFor('USB', 14.2e6)).toBe('usb');
    expect(demodFor('LSB', 7.2e6)).toBe('lsb');
  });
});

describe('hardwareCentreFor', () => {
  it('keeps the hardware centre outside a narrow display and in the middle of a wide one', () => {
    expect(hardwareCentreFor({ centerHz: 89.7e6, spanHz: 250_000 })).toBe(89.7e6 + 400_000);
    expect(hardwareCentreFor({ centerHz: 89.7e6, spanHz: 2_000_000 })).toBe(89.7e6);
  });
});

describe('recordings', () => {
  const meta = JSON.stringify({
    global: { 'core:datatype': 'ci8', 'core:sample_rate': FS, 'core:description': 'test' },
    captures: [{ 'core:sample_start': 0, 'core:frequency': 89_450_000 }],
  });

  it('reads the SigMF fields it needs', () => {
    expect(parseSigmfMeta(meta)).toEqual({ datatype: 'ci8', sampleRateHz: FS, centerHz: 89_450_000, description: 'test' });
  });

  it('refuses a datatype it cannot play and broken metadata, in plain words', () => {
    expect(() => parseSigmfMeta(meta.replace('ci8', 'cf32_le'))).toThrow(/Only ci8/u);
    expect(() => parseSigmfMeta('{')).toThrow(/not valid JSON/u);
    expect(() => parseSigmfMeta(JSON.stringify({ global: { 'core:datatype': 'cu8', 'core:sample_rate': FS }, captures: [] }))).toThrow(/centre frequency/u);
  });

  it('plays blocks at the recorded rate and marks the wrap as a discontinuity', async () => {
    vi.useFakeTimers();
    try {
      const m = parseSigmfMeta(meta);
      let now = 0;
      const probe = new RecordingRadio(m, { size: 0, read: () => Promise.resolve(new ArrayBuffer(0)) }, 'x');
      const blockBytes = 2 * probe.maxBlockSamples;
      const blockMs = (probe.maxBlockSamples / FS) * 1000;
      const reads: number[] = [];
      const bytes = {
        size: 3 * blockBytes,
        read: (a: number, b: number) => {
          reads.push(a);

          return Promise.resolve(new ArrayBuffer(b - a));
        },
      };
      const player = new RecordingRadio(m, bytes, 'take', () => now);
      const got: boolean[] = [];
      await player.start(
        (b) => got.push(b.discontinuity),
        () => undefined
      );
      // Nothing is due at the moment of starting
      expect(got).toEqual([]);
      now = 3.2 * blockMs;
      await vi.advanceTimersByTimeAsync(20);
      expect(got).toEqual([false, false, false]);
      expect(reads).toEqual([0, blockBytes, 2 * blockBytes]);
      // The fourth block starts over at the beginning of the file
      now = 4.2 * blockMs;
      await vi.advanceTimersByTimeAsync(20);
      expect(got).toEqual([false, false, false, true]);
      expect(reads[3]).toBe(0);
      await player.dispose();
      now = 9 * blockMs;
      await vi.advanceTimersByTimeAsync(100);
      expect(got.length).toBe(4);
      expect(player.label).toBe('Recording: take');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a recording that is too short', async () => {
    const m = parseSigmfMeta(meta);
    const errors: string[] = [];
    const player = new RecordingRadio(m, { size: 10, read: () => Promise.resolve(new ArrayBuffer(10)) }, 'short');
    await player.start(
      () => undefined,
      (e) => errors.push(e)
    );
    await player.dispose();
    expect(errors[0]).toMatch(/shorter than one block/u);
  });
});
