// The whole receive path outside the browser: the built-in test signal as 8-bit samples, through the committed rftk
// WebAssembly builds and DspCore, to demodulated audio, then through the audio worklet's elastic buffer.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BreakLedger } from '@app/sdr/engine/breaks';
import { CHANNEL_TAPS, DspCore, type DspOutputs } from '@app/sdr/engine/dsp-core';
import {
  CostHistogram,
  channelFilterTaps,
  channelHalfWidthHz,
  chooseCentre,
  demodModeFor,
  latencyFromProbe,
  mapSpectrum,
  testSignalBlock,
  testSignalTones,
} from '@app/sdr/engine/engine-math';
import { AUDIO_RATE_HZ, type AudioMessage, type BlockMessage, CHANNEL_RATE_HZ, type Discontinuity, type DspEvent, type VfoSettings } from '@app/sdr/engine/protocol';
import { sinad } from '@rftk/demod';
import { WasmBackend } from '@rftk/dsp-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { ElasticBuffer } from '../../public/sdr/audio-worklet.js';

const FS = 8_000_000;
const CENTRE = 146_000_000;
const SAMPLES = 131_072;
const BLOCK_MS = (SAMPLES / FS) * 1000;
/** The test signal's FM station: 500 kHz above the reference, tone moved to a whole number of cycles per block. */
const STATION_HZ = CENTRE + FS / 16;
const TONE_HZ = (16 * FS) / SAMPLES;

let backend: WasmBackend;
beforeAll(async () => {
  const dir = resolve(process.cwd(), 'public/sdr');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as { artifacts: Record<string, { file: string; sha256: string }> };
  const a = manifest.artifacts['wasm-simd'];
  backend = await WasmBackend.load('wasm-simd', new Uint8Array(readFileSync(resolve(dir, a.file))), { expectedSha256: a.sha256 });
});

interface Rig {
  core: DspCore;
  audio: Float32Array[];
  messages: AudioMessage[];
  spectra: Extract<DspEvent, { type: 'spectrum' }>[];
  zooms: Extract<DspEvent, { type: 'zoom-spectrum' }>[];
  acks: number[];
  /** Sends `n` blocks of the test signal; `breaks` ride on the first. */
  run(n: number, breaks?: Discontinuity[], skipSamples?: number): void;
  retune(centreHz: number): void;
  joined(): Float32Array;
}

function rig(vfo: VfoSettings | null): Rig {
  const audio: Float32Array[] = [];
  const messages: AudioMessage[] = [];
  const spectra: Extract<DspEvent, { type: 'spectrum' }>[] = [];
  const zooms: Extract<DspEvent, { type: 'zoom-spectrum' }>[] = [];
  const acks: number[] = [];
  let clock = 0;
  const out: DspOutputs = {
    spectrum: (e) => (e.type === 'spectrum' ? spectra.push(e) : zooms.push(e)),
    audio: (m) => {
      messages.push(m);
      if (m.type === 'audio') {
        audio.push(m.samples);
      }
    },
    ack: (seq) => acks.push(seq),
    epochMs: () => 1_700_000_000_000 + clock,
    now: () => clock,
  };
  const core = new DspCore(backend, out);
  let centre = CENTRE;
  const tones = testSignalTones(CENTRE, FS);
  let template = testSignalBlock(SAMPLES, FS, centre, tones);
  let seq = 0;
  let index = 0n;
  core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: centre, newSession: true });
  core.setVfo(vfo);

  return {
    core,
    audio,
    messages,
    spectra,
    zooms,
    acks,
    run(n, breaks = [], skipSamples = 0) {
      index += BigInt(skipSamples);
      for (let i = 0; i < n; i++) {
        const block = template.slice();
        clock += BLOCK_MS;
        const m: BlockMessage = {
          type: 'block',
          seq: seq++,
          buffer: block.buffer,
          byteOffset: 0,
          bytes: block.byteLength,
          startSample: index.toString(),
          arrivedAtMs: 1_700_000_000_000 + clock,
          breaks: i === 0 ? breaks : [],
        };
        core.handle(m);
        index += BigInt(SAMPLES);
      }
    },
    retune(centreHz) {
      centre = centreHz;
      template = testSignalBlock(SAMPLES, FS, centre, tones);
      core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: centre, newSession: false });
    },
    joined() {
      const all = new Float32Array(audio.reduce((a, b) => a + b.length, 0));
      let o = 0;
      for (const a of audio) {
        all.set(a, o);
        o += a.length;
      }

      return all;
    },
  };
}

const nfm = (frequencyHz: number, over: Partial<VfoSettings> = {}): VfoSettings => ({ frequencyHz, mode: 'nfm', bandwidthHz: null, enabled: true, ...over });
/** SINAD of a tone whose frequency is known only to about 1 Hz: the best fit within that range, dB. */
function sinadNear(x: Float32Array, rateHz: number, toneHz: number): number {
  let best = Number.NEGATIVE_INFINITY;
  for (let f = toneHz - 1; f <= toneHz + 1; f += 0.01) {
    best = Math.max(best, sinad(x, rateHz, f));
  }

  return best;
}

const knownBreak = (cause: Discontinuity['cause'], positionKnown: boolean): Discontinuity => ({
  id: 1,
  cause,
  detectedAtMs: 0,
  firstSample: '0',
  lastSample: '0',
  earliestMs: 0,
  latestMs: 0,
  positionKnown,
  lostSamples: null,
  lostSamplesKind: 'unknown',
  detail: '',
});

describe('receive path: 8-bit samples to audio', () => {
  it('recovers the seeded FM tone at 40 dB SINAD or better, at the audio rate, one chunk per block', () => {
    const r = rig(nfm(STATION_HZ));
    r.run(40);
    expect(r.audio.length).toBe(40);
    expect(r.acks.length).toBe(40);
    const all = r.joined();
    // 131072 samples at 8 MS/s are 819.2 audio samples at 50 kHz
    expect(Math.abs(all.length - (40 * SAMPLES * AUDIO_RATE_HZ) / FS)).toBeLessThan(64);
    // Skip the filters' start-up
    const settled = all.subarray(AUDIO_RATE_HZ / 10);
    const s = sinad(settled, AUDIO_RATE_HZ, TONE_HZ);
    expect(s).toBeGreaterThanOrEqual(40);
    // 2.5 kHz deviation against the 5 kHz full scale
    let peak = 0;
    for (const v of settled) {
      peak = Math.max(peak, Math.abs(v));
    }
    expect(peak).toBeGreaterThan(0.4);
    expect(peak).toBeLessThan(0.6);
    const st = r.core.stats();
    expect(st.receiver).toMatchObject({ active: true, mode: 'nfm', recentres: 1 });
    expect(st.indexGaps).toBe(0);
  });

  it('hears nothing but noise on an empty frequency', () => {
    const r = rig(nfm(CENTRE + 1_700_000));
    r.run(20);
    expect(sinad(r.joined().subarray(AUDIO_RATE_HZ / 10), AUDIO_RATE_HZ, TONE_HZ)).toBeLessThan(6);
  });

  it('tunes inside the channel span without rebuilding the first conversion, and the audio stays continuous', () => {
    const r = rig(nfm(STATION_HZ - 40_000));
    r.run(10);
    expect(r.core.stats().receiver.recentres).toBe(1);
    // Step onto the station in 5 kHz steps, as a tuning knob would
    for (let f = STATION_HZ - 35_000; f <= STATION_HZ; f += 5000) {
      r.core.setVfo(nfm(f));
      r.run(1);
    }
    r.run(20);
    const st = r.core.stats().receiver;
    expect(st.recentres).toBe(1);
    expect(st.coarseHz).toBe(STATION_HZ - 40_000);
    // None of those steps told the audio output to treat the stream as broken
    expect(r.messages.filter((m) => m.type === 'audio' && m.afterBreak).length).toBe(1);
    const tail = r.joined().subarray(r.joined().length - AUDIO_RATE_HZ / 4);
    expect(sinad(tail, AUDIO_RATE_HZ, TONE_HZ)).toBeGreaterThanOrEqual(40);
  });

  it('rebuilds the first conversion only when the tuning leaves its span', () => {
    const r = rig(nfm(STATION_HZ - 300_000));
    r.run(4);
    r.core.setVfo(nfm(STATION_HZ));
    r.run(30);
    expect(r.core.stats().receiver).toMatchObject({ recentres: 2, coarseHz: STATION_HZ });
    expect(sinad(r.joined().subarray(r.joined().length - AUDIO_RATE_HZ / 4), AUDIO_RATE_HZ, TONE_HZ)).toBeGreaterThanOrEqual(40);
  });

  it('changes filter width without a restart, and mode with one fade', () => {
    const r = rig(nfm(STATION_HZ));
    r.run(6);
    r.core.setVfo(nfm(STATION_HZ, { bandwidthHz: 16_000 }));
    r.run(6);
    expect(r.core.stats().receiver).toMatchObject({ bandwidthHz: 16_000, recentres: 1 });
    expect(r.messages.filter((m) => m.type === 'audio' && m.afterBreak).length).toBe(1);
    r.core.setVfo({ frequencyHz: STATION_HZ, mode: 'am', bandwidthHz: null, enabled: true });
    r.run(6);
    expect(r.core.stats().receiver.mode).toBe('am');
    expect(r.messages.filter((m) => m.type === 'audio' && m.afterBreak).length).toBe(2);
  });

  it('keeps the station after a hardware retune, without touching the tuning', () => {
    const r = rig(nfm(STATION_HZ));
    r.run(10);
    r.retune(CENTRE + 2_000_000);
    r.run(30);
    expect(r.core.stats().receiver.active).toBe(true);
    expect(sinad(r.joined().subarray(r.joined().length - AUDIO_RATE_HZ / 4), AUDIO_RATE_HZ, TONE_HZ)).toBeGreaterThanOrEqual(40);
  });

  it('goes silent, and says why, when the tuning is outside the received band', () => {
    const r = rig(nfm(CENTRE + 5_000_000));
    r.run(5);
    expect(r.audio.length).toBe(0);
    expect(r.core.stats().receiver).toMatchObject({ active: false, reason: 'The tuned frequency is outside the band being received.' });
  });

  it('stops the channel and tells the audio output when audio is switched off', () => {
    const r = rig(nfm(STATION_HZ));
    r.run(5);
    r.core.setVfo(nfm(STATION_HZ, { enabled: false }));
    r.run(5);
    expect(r.audio.length).toBe(5);
    expect(r.messages.at(-1)).toEqual({ type: 'flush' });
    expect(r.core.stats().receiver.active).toBe(false);
    // The picture carries on
    expect(r.acks.length).toBe(10);
    expect(r.spectra.length).toBeGreaterThan(0);
  });

  it('treats a break at a known position as a splice, and a late hardware overrun report as a record only', () => {
    const r = rig(nfm(STATION_HZ));
    r.run(10);
    const fades = (): number => r.messages.filter((m) => m.type === 'audio' && m.afterBreak).length;
    expect(fades()).toBe(1);
    // The radio's counter says an overrun happened somewhere in the last second: nothing is reset
    r.run(5, [knownBreak('hardware-overrun', false)]);
    expect(fades()).toBe(1);
    expect(r.core.stats().indexGaps).toBe(0);
    // A block was refused: the stream jumps here, and the audio is spliced with a fade
    r.run(5, [knownBreak('application-loss', true)], SAMPLES);
    expect(fades()).toBe(2);
    expect(r.core.stats().indexGaps).toBe(0);
    // A jump nobody announced is counted as an unexplained gap
    r.run(1, [], SAMPLES);
    expect(r.core.stats().indexGaps).toBe(1);
  });

  it('gives a zoomed-in view 122 Hz bins from the channel stream, with a carrier where it is', () => {
    // Tune 20 kHz below the strong plain carrier (1 MHz above the reference): it must show 20 kHz above the zoom centre
    const carrier = CENTRE + FS / 8;
    const r = rig(nfm(carrier - 20_000));
    r.run(12);
    const z = r.zooms.at(-1);
    expect(z).toBeDefined();
    if (!z) {
      return;
    }
    expect(z.sampleRateHz / z.dbfs.length).toBeCloseTo(122.07, 1);
    expect(z.centerFrequencyHz).toBe(carrier - 20_000);
    let best = 0;
    for (let i = 1; i < z.dbfs.length; i++) {
      if (z.dbfs[i] > z.dbfs[best]) {
        best = i;
      }
    }
    const offsetHz = (best < z.dbfs.length / 2 ? best : best - z.dbfs.length) * (z.sampleRateHz / z.dbfs.length);
    expect(Math.abs(offsetHz - 20_000)).toBeLessThan(250);
    // The same carrier at the same level in the wideband picture: both are dBFS of a full-scale tone
    const w = r.spectra.at(-1);
    const wPeak = Math.max(...(w?.dbfs ?? []));
    expect(Math.abs(z.dbfs[best] - wPeak)).toBeLessThan(1.5);
    // Mapped onto a 100 kHz view, neighbouring display bins differ smoothly: no flat steps 20 bins wide
    const out = new Float32Array(1024);
    mapSpectrum(z.dbfs, z.sampleRateHz, 0, 100_000, out, 1e-14, new Float32Array(z.dbfs.length));
    let flatRuns = 0;
    for (let i = 8; i < out.length; i++) {
      if (out[i] === out[i - 8]) {
        flatRuns++;
      }
    }
    expect(flatRuns).toBe(0);
  });

  it('reports the cost of each stage per block', () => {
    const r = rig(nfm(STATION_HZ));
    r.run(8);
    const st = r.core.stats();
    expect(st.blocks).toBe(8);
    expect(st.blockSignalMs).toBeCloseTo(BLOCK_MS, 6);
    for (const c of [st.total, st.spectrum, st.channel, st.demod]) {
      expect(c.max).toBeGreaterThanOrEqual(c.p99);
      expect(c.p99).toBeGreaterThanOrEqual(c.p95);
    }
  });
});

describe('channel helpers', () => {
  it('first conversion filter: flat across the channel, deep where decimation would fold back into it', () => {
    const taps = channelFilterTaps(CHANNEL_TAPS, FS, CHANNEL_RATE_HZ);
    const gainDb = (hz: number): number => {
      let re = 0;
      let im = 0;
      taps.forEach((t, i) => {
        re += t * Math.cos((2 * Math.PI * hz * i) / FS);
        im -= t * Math.sin((2 * Math.PI * hz * i) / FS);
      });

      return 10 * Math.log10(re * re + im * im);
    };
    expect(gainDb(0)).toBeCloseTo(0, 6);
    expect(Math.abs(gainDb(110_000))).toBeLessThan(0.1);
    // 500 kHz minus 110 kHz and beyond lands inside the 110 kHz the receiver uses
    for (const hz of [390_000, 450_000, 600_000, 1_000_000, 3_900_000]) {
      expect(gainDb(hz)).toBeLessThan(-70);
    }
  });
  it('knows how far each mode reaches from the tuned frequency', () => {
    expect(channelHalfWidthHz('wfm', 200_000)).toBe(100_000);
    expect(channelHalfWidthHz('nfm', 12_500)).toBe(6250);
    expect(channelHalfWidthHz('usb', 2700)).toBe(3000);
    expect(channelHalfWidthHz('cw', 500)).toBe(1250);
  });
  it('picks the demodulator from the program mode and the band', () => {
    expect(demodModeFor('FM', 98_100_000)).toBe('wfm');
    expect(demodModeFor('FM', 146_520_000)).toBe('nfm');
    expect(demodModeFor('AM', 120_000_000)).toBe('am');
    expect(demodModeFor('USB', 14_200_000)).toBe('usb');
    expect(demodModeFor('LSB', 7_100_000)).toBe('lsb');
    expect(demodModeFor('CW', 7_030_000)).toBe('cw');
    expect(demodModeFor('FT8', 14_074_000)).toBe('usb');
  });
});

describe('chooseCentre while tuning across a band', () => {
  it('needs a hardware retune about every 2 MHz, in either direction, and never leaves the spike in a narrow view', () => {
    for (const dir of [1, -1]) {
      let f = dir > 0 ? 88_100_000 : 107_900_000;
      let centre = chooseCentre({ centerHz: f, spanHz: 400_000 }, f, FS);
      let retunes = 0;
      for (let i = 0; i < 99; i++) {
        f += dir * 200_000;
        const next = chooseCentre({ centerHz: f, spanHz: 400_000 }, centre, FS);
        if (next !== centre) {
          retunes++;
          centre = next;
        }
        expect(Math.abs(centre - f)).toBeGreaterThan(225_000);
        expect(Math.abs(centre - f) + 200_000).toBeLessThanOrEqual(FS / 2);
      }
      expect(retunes).toBeLessThanOrEqual(11);
    }
  });
});

describe('CostHistogram', () => {
  it('gives the mean and worst exactly and percentiles to a bin', () => {
    const h = new CostHistogram();
    for (let i = 1; i <= 1000; i++) {
      h.add(i / 100);
    }
    h.add(55);
    const s = h.summary();
    expect(s.max).toBe(55);
    expect(s.mean).toBeCloseTo((5005 + 55) / 1001, 6);
    expect(s.p95).toBeGreaterThanOrEqual(9.5);
    expect(s.p95).toBeLessThan(9.56);
    expect(s.p99).toBeGreaterThanOrEqual(9.9);
    expect(s.p99).toBeLessThan(9.96);
    h.reset();
    expect(h.summary()).toEqual({ mean: 0, p95: 0, p99: 0, max: 0 });
  });
  it('ignores values that are not a cost', () => {
    const h = new CostHistogram();
    h.add(Number.NaN);
    h.add(-1);
    expect(h.summary().max).toBe(0);
  });
});

describe('BreakLedger', () => {
  const ledger = (): { l: BreakLedger; tick: (ms: number) => void } => {
    let t = 1000;
    const l = new BreakLedger(() => t);

    return {
      l,
      tick: (ms) => {
        t += ms;
      },
    };
  };
  it('marks the first block as the start and counts nothing for it', () => {
    const { l } = ledger();
    l.atNextBlock('retune', { lostSamples: 0, lostSamplesKind: 'none', detail: 'before start' });
    const b = l.takeForBlock(0n);
    expect(b.map((d) => d.cause)).toEqual(['start']);
    expect(b[0]).toMatchObject({ positionKnown: true, firstSample: '0', lastSample: '0', lostSamples: 0, lostSamplesKind: 'none' });
    expect(Object.values(l.counts).reduce((a, c) => a + c, 0)).toBe(0);
    expect(l.takeForBlock(100n)).toEqual([]);
  });
  it('merges consecutive refused blocks into one application loss with an exact size and position', () => {
    const { l, tick } = ledger();
    l.takeForBlock(0n);
    l.refused(131_072);
    tick(16);
    l.refused(131_072);
    tick(16);
    const b = l.takeForBlock(393_216n);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({
      cause: 'application-loss',
      positionKnown: true,
      firstSample: '393216',
      lastSample: '393216',
      lostSamples: 262_144,
      lostSamplesKind: 'exact',
      earliestMs: 1000,
      latestMs: 1032,
    });
    expect(l.counts['application-loss']).toBe(1);
  });
  it('records a retune with both frequencies at the next block', () => {
    const { l } = ledger();
    l.takeForBlock(0n);
    l.atNextBlock('retune', { lostSamples: 0, lostSamplesKind: 'none', fromHz: 100e6, toHz: 104e6, detail: 'x' });
    expect(l.takeForBlock(1000n)[0]).toMatchObject({ cause: 'retune', fromHz: 100e6, toHz: 104e6, positionKnown: true, firstSample: '1000' });
    expect(l.counts.retune).toBe(1);
  });
  it('gives a hardware overrun the interval it must lie in, an upper bound on its size, and no position', () => {
    const { l, tick } = ledger();
    l.takeForBlock(0n);
    l.pollMark(8_000_000n);
    tick(1000);
    l.pollMark(16_000_000n);
    tick(1000);
    l.pollMark(24_000_000n);
    tick(5);
    const d = l.hardwareOverrun(2, 3072, 24_131_072n);
    expect(d).toMatchObject({
      cause: 'hardware-overrun',
      positionKnown: false,
      // From the poll before the last one: the last may be the very poll that found it
      firstSample: '16000000',
      lastSample: '24131072',
      earliestMs: 2000,
      latestMs: 3005,
      lostSamples: 3072,
      lostSamplesKind: 'upper-bound',
    });
    expect(l.counts['hardware-overrun']).toBe(2);
    // It rides on the next block for the record, without a position
    expect(l.takeForBlock(24_131_072n).map((x) => [x.cause, x.positionKnown])).toEqual([['hardware-overrun', false]]);
  });
  it('says the size is unknown when the radio gives no longest overrun', () => {
    const { l } = ledger();
    l.takeForBlock(0n);
    expect(l.hardwareOverrun(1, null, 10n)).toMatchObject({ lostSamples: null, lostSamplesKind: 'unknown' });
  });
  it('records a disconnect at once and forgets everything on reset', () => {
    const { l } = ledger();
    l.takeForBlock(0n);
    expect(l.immediate('disconnect', 500n, 'gone')).toMatchObject({ cause: 'disconnect', firstSample: '500', positionKnown: true, lostSamplesKind: 'unknown' });
    expect(l.counts.disconnect).toBe(1);
    l.reset();
    expect(l.counts.disconnect).toBe(0);
    expect(l.takeForBlock(0n)[0].cause).toBe('start');
  });
});

describe('ElasticBuffer (audio worklet)', () => {
  const OUT = 48_000;
  const QUANTUM = 128;
  /**
   * Runs the buffer as the sound card would: `seconds` of output in 128-frame quanta, fed 16.384 ms lumps of a tone
   * at `inRate * (1 + ppm)` samples per second of the sound card's clock, each up to `jitterMs / 2` early or late.
   * Returns per-second occupancy and the output.
   */
  function play(buf: ElasticBuffer, seconds: number, ppm: number, o: { toneHz?: number; keep?: boolean; jitterMs?: number } = {}) {
    const lump = 819;
    const lumpS = lump / (AUDIO_RATE_HZ * (1 + ppm / 1e6));
    const out = new Float32Array(QUANTUM);
    const kept: number[] = [];
    const occupancy: number[] = [];
    const frames = Math.round(seconds * OUT);
    let nextLumpAt = 0;
    let lumps = 0;
    let n = 0;
    let seed = 12345;
    for (let f = 0; f < frames; f += QUANTUM) {
      const t = f / OUT;
      while (nextLumpAt <= t) {
        const chunk = new Float32Array(lump);
        for (let i = 0; i < lump; i++, n++) {
          chunk[i] = o.toneHz ? 0.5 * Math.sin((2 * Math.PI * o.toneHz * n) / AUDIO_RATE_HZ) : 0.1;
        }
        buf.push(chunk, AUDIO_RATE_HZ, false, { arrivedAtMs: nextLumpAt * 1000, blockMs: 16.384 });
        // Each lump is early or late against a steady schedule (jitter does not accumulate)
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        lumps++;
        nextLumpAt = Math.max(nextLumpAt, lumps * lumpS + ((o.jitterMs ?? 0) / 1000) * (seed / 0x7fffffff - 0.5));
      }
      buf.pull(out, f);
      if (o.keep) {
        kept.push(...out);
      }
      if (f % OUT < QUANTUM) {
        occupancy.push(buf.occupancyMs);
      }
    }

    return { occupancy, out: Float32Array.from(kept) };
  }

  it('waits until the target is buffered, then plays without running dry', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45 });
    const silent = new Float32Array(QUANTUM);
    buf.pull(silent, 0);
    expect(buf.state).toBe('idle');
    play(buf, 5, 0);
    expect(buf.state).toBe('playing');
    const s = buf.report(0);
    expect(s.underruns).toBe(0);
    expect(s.overruns).toBe(0);
    expect(s.framesPlayed).toBeGreaterThan(4.8 * OUT);
  });

  it.each([-100, -45, 0, 45, 100])('holds the buffer at the target for ten minutes with the radio clock %i ppm off', (ppm) => {
    const buf = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45 });
    const { occupancy } = play(buf, 600, ppm, { jitterMs: 2 });
    const s = buf.report(0);
    expect(s.underruns).toBe(0);
    expect(s.overruns).toBe(0);
    // After settling the level stays inside a band and does not creep: last minute against the second minute
    const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
    const early = mean(occupancy.slice(60, 120));
    const late = mean(occupancy.slice(-60));
    expect(Math.abs(late - early)).toBeLessThan(3);
    expect(Math.min(...occupancy.slice(30))).toBeGreaterThan(20);
    expect(Math.max(...occupancy.slice(30))).toBeLessThan(75);
    // The correction found is the clock difference itself
    expect(Math.abs(s.correctionPpm - ppm)).toBeLessThan(25);
  });

  it('resamples 50 kHz to 48 kHz cleanly: a 1 kHz tone keeps 60 dB SINAD and a 10 kHz tone 50 dB', () => {
    for (const [toneHz, floor] of [
      [1000, 60],
      [10_000, 50],
    ] as const) {
      const buf = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45 });
      const { out } = play(buf, 4, 0, { toneHz, keep: true });
      // The rate trim moves the tone by a few hundredths of a hertz and glides while it settles, so the fit searches
      // for the tone and looks at a short stretch after settling
      expect(sinadNear(out.subarray(out.length - OUT / 5), OUT, toneHz)).toBeGreaterThanOrEqual(floor);
    }
  });

  it('counts an underrun when the audio stops without notice, and none when it is told the stream ended', () => {
    const starved = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45 });
    play(starved, 2, 0);
    const out = new Float32Array(QUANTUM);
    for (let i = 0; i < 100; i++) {
      starved.pull(out, i * QUANTUM);
    }
    expect(starved.report(0)).toMatchObject({ underruns: 1, state: 'filling' });

    const ended = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45 });
    play(ended, 2, 0);
    ended.flush();
    for (let i = 0; i < 100; i++) {
      ended.pull(out, i * QUANTUM);
    }
    expect(ended.report(0)).toMatchObject({ underruns: 0, state: 'idle' });
    expect(Math.max(...out.map(Math.abs))).toBe(0);
  });

  it('trims back to the target, and counts it, when far too much arrives at once', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45, maxExtraMs: 150 });
    play(buf, 2, 0);
    for (let i = 0; i < 11; i++) {
      buf.push(new Float32Array(819).fill(0.1), AUDIO_RATE_HZ, false, null);
    }
    const s = buf.report(0);
    expect(s.overruns).toBe(1);
    expect(s.droppedSamples).toBeGreaterThan(0);
    // Back at the target, plus whatever arrived after the trim
    expect(buf.occupancyMs).toBeLessThan(45 + 2 * 16.4);
  });

  it('fades across a stream break instead of clicking', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45 });
    play(buf, 1, 0);
    const out = new Float32Array(QUANTUM);
    // New audio that does not follow: opposite sign, full step if spliced raw
    buf.push(new Float32Array(819).fill(-0.1), AUDIO_RATE_HZ, true, null);
    let worstStep = 0;
    let prev = 0.1;
    for (let i = 0; i < 40; i++) {
      buf.pull(out, i * QUANTUM);
      for (const v of out) {
        worstStep = Math.max(worstStep, Math.abs(v - prev));
        prev = v;
      }
    }
    expect(buf.report(0).breaksFaded).toBe(1);
    // A raw splice would step by 0.2 in one sample; the 3 ms fades keep every step far smaller
    expect(worstStep).toBeLessThan(0.02);
  });

  it('applies volume smoothly and reports when a block started playing', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT, targetMs: 45 });
    buf.gain = 0.5;
    const { out } = play(buf, 1, 0, { keep: true });
    expect(out.at(-1)).toBeCloseTo(0.05, 3);
    const s = buf.report(0);
    expect(s.probe).not.toBeNull();
    const latency = latencyFromProbe(
      { probe: { arrivedAtMs: 1_700_000_000_000, blockMs: 16.384, playedAtFrame: 4800 }, outputRateHz: OUT },
      // Context time 0.1 s (frame 4800) is being heard at performance time 180 ms
      { contextTime: 0.1, performanceTime: 180 },
      1_700_000_000_000 - 100,
      3.8
    );
    // Arrived at page time 100 ms, heard at 180 ms: 80 ms inside the computer, plus the block and the filters
    expect(latency?.hostMs).toBeCloseTo(80, 6);
    expect(latency?.antennaToSpeakerMs).toBeCloseTo(80 + 16.384 + 3.8, 6);
  });
});
