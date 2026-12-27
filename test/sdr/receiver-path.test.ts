// The whole receive path outside the browser: the built-in test signal as 8-bit samples, through the committed rftk
// WebAssembly builds and DspCore, to demodulated audio, then through the audio worklet's elastic buffer.
import { readFileSync, writeFileSync } from 'node:fs';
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
  preemphasisPeak,
  squelchThresholdDb,
  testSignalBlock,
  testSignalTones,
} from '@app/sdr/engine/engine-math';
import {
  AUDIO_RATE_HZ,
  type AudioMessage,
  type BlockMessage,
  CHANNEL_RATE_HZ,
  type Discontinuity,
  type DspEvent,
  SCENE_AUDIO_BANDWIDTH_HZ,
  SCENE_AUDIO_DEVIATION_HZ,
  SCENE_AUDIO_MAX_SECONDS,
  SCENE_AUDIO_RATE_HZ,
  type SceneSettings,
  type SceneTransmitter,
  type VfoSettings,
} from '@app/sdr/engine/protocol';
import { sinad } from '@rftk/demod';
import { WasmBackend } from '@rftk/dsp-wasm';
import { FmAudioSource } from '@rftk/signal-synth';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ElasticBuffer } from '../../public/sdr/audio-worklet.js';

// These tests run the real simulation and can pass the 5 s default on a busy machine.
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
        // Given away, as the worker does: the sender's array is empty afterwards
        audio.push(structuredClone(m.samples, { transfer: [m.samples.buffer] }));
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
    expect(r.core.channelStatus().audioSamplesSent).toBe(all.length);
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
    expect(r.core.stats().receiver.measuredHz).toBe(STATION_HZ - 300_000);
    r.core.setVfo(nfm(STATION_HZ));
    expect(r.core.stats().receiver.measuredHz).toBeNull();
    r.run(30);
    expect(r.core.stats().receiver).toMatchObject({ recentres: 2, coarseHz: STATION_HZ, measuredHz: STATION_HZ });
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
    r.run(5, [knownBreak('source-stall', false)]);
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

describe('hybrid scene: the radio stream plus one simulated FM station', () => {
  /** An empty frequency of the test signal, 1.5 MHz below its reference. */
  const SIM_HZ = CENTRE - 1_500_000;
  const sim = (over: Partial<SceneTransmitter> = {}): SceneTransmitter => ({
    id: 'sim-fm-1',
    enabled: true,
    frequencyHz: SIM_HZ,
    levelDbfs: -18,
    deviationHz: 30_000,
    toneHz: 1000,
    ...over,
  });
  const scene = (hardwareEnabled: boolean, t: SceneTransmitter | null): SceneSettings => ({ hardwareEnabled, transmitters: t ? [t] : [] });
  const wfm = (frequencyHz: number): VfoSettings => ({ frequencyHz, mode: 'wfm', bandwidthHz: null, enabled: true });
  /** SINAD of `toneHz` in the audio produced by the last `blocks` blocks. */
  const heard = (r: Rig, blocks: number, toneHz: number): number => {
    const parts = r.audio.slice(-blocks);
    const all = new Float32Array(parts.reduce((a, b) => a + b.length, 0));
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }

    return sinad(all, AUDIO_RATE_HZ, toneHz);
  };

  it('receives the simulated station through the same receiver, at 40 dB SINAD or better', () => {
    const r = rig(wfm(SIM_HZ));
    r.core.setScene(scene(true, sim()));
    r.run(30);
    expect(heard(r, 15, 1000)).toBeGreaterThanOrEqual(40);
    expect(r.core.stats().scene).toEqual({
      hardwareEnabled: true,
      transmitters: [{ id: 'sim-fm-1', enabled: true, rendering: true, reason: '', frequencyHz: SIM_HZ, levelDbfs: -18, audio: null }],
    });
    // It is in the shared spectrum too: a broad signal around its frequency, far above the noise next to it
    const sp = r.spectra.at(-1);
    expect(sp).toBeDefined();
    if (sp) {
      const binHz = FS / sp.dbfs.length;
      const at = (hz: number): number => sp.dbfs[(Math.round((hz - CENTRE) / binHz) + sp.dbfs.length) % sp.dbfs.length];
      let best = -200;
      for (let d = -30_000; d <= 30_000; d += binHz) {
        best = Math.max(best, at(SIM_HZ + d));
      }
      expect(best - at(SIM_HZ + 400_000)).toBeGreaterThan(15);
    }
  });

  it('tunes between the real and the simulated station with the receiver controls alone: no reset, no retune', () => {
    const r = rig(nfm(STATION_HZ));
    r.core.setScene(scene(true, sim()));
    r.run(25);
    expect(heard(r, 12, TONE_HZ)).toBeGreaterThanOrEqual(40);
    r.core.setVfo(wfm(SIM_HZ));
    r.run(25);
    expect(heard(r, 12, 1000)).toBeGreaterThanOrEqual(40);
    r.core.setVfo(nfm(STATION_HZ));
    r.run(25);
    expect(heard(r, 12, TONE_HZ)).toBeGreaterThanOrEqual(40);
    // Every block was processed, in order, by the one session
    expect(r.acks.length).toBe(75);
    expect(r.core.stats().indexGaps).toBe(0);
    expect(r.core.stats().blocks).toBe(75);
  });

  it('switches the simulated station off and on alone: only it disappears, and the audio is not restarted', () => {
    const r = rig(wfm(SIM_HZ));
    r.core.setScene(scene(true, sim()));
    r.run(20);
    const fades = (): number => r.messages.filter((m) => m.type === 'audio' && m.afterBreak).length;
    const before = fades();
    r.core.setScene(scene(true, sim({ enabled: false })));
    r.run(20);
    expect(heard(r, 12, 1000)).toBeLessThan(6);
    expect(r.core.stats().scene.transmitters[0]).toMatchObject({ rendering: false, reason: 'Switched off.' });
    // The real station is still there
    r.core.setVfo(nfm(STATION_HZ));
    r.run(25);
    expect(heard(r, 12, TONE_HZ)).toBeGreaterThanOrEqual(40);
    r.core.setVfo(wfm(SIM_HZ));
    r.core.setScene(scene(true, sim()));
    r.run(25);
    expect(heard(r, 12, 1000)).toBeGreaterThanOrEqual(40);
    // Fades came only from the two receiver mode changes, never from the scene switches
    expect(fades() - before).toBe(2);
  });

  it('switches the radio contribution off alone: its stations go, the simulated one stays on the same timeline', () => {
    const r = rig(wfm(SIM_HZ));
    r.core.setScene(scene(false, sim()));
    r.run(25);
    expect(heard(r, 12, 1000)).toBeGreaterThanOrEqual(40);
    expect(r.core.stats().scene.hardwareEnabled).toBe(false);
    // The radio's FM station is gone; blocks are still counted and acknowledged (the master grid runs on)
    r.core.setVfo(nfm(STATION_HZ));
    r.run(25);
    expect(heard(r, 12, TONE_HZ)).toBeLessThan(6);
    expect(r.acks.length).toBe(50);
    expect(r.core.stats().indexGaps).toBe(0);
    // Back on: the radio's station returns, with no reset in between
    r.core.setScene(scene(true, sim()));
    r.run(25);
    expect(heard(r, 12, TONE_HZ)).toBeGreaterThanOrEqual(40);
  });

  it('replaces the radio with noise at the level the radio itself had', () => {
    const median = (r: Rig): number => {
      const d = Array.from(r.spectra.at(-1)?.dbfs ?? []).sort((x, y) => x - y);

      return d[d.length >> 1];
    };
    const r = rig(null);
    r.core.setScene(scene(true, null));
    r.run(12);
    const withRadio = median(r);
    r.core.setScene(scene(false, null));
    r.run(12);
    expect(Math.abs(median(r) - withRadio)).toBeLessThan(1.5);
    // Never measured (the radio contribution was off from the start): the documented default, -49 dBFS over the band
    const cold = rig(null);
    cold.core.setScene(scene(false, null));
    cold.run(12);
    expect(median(cold) + 10 * Math.log10(4096 / 1.5)).toBeCloseTo(-49, 0);
  });

  it('puts the simulated station where scene time says after it was off: the same samples as if it had never been off', () => {
    const a = rig(null);
    a.core.setScene(scene(false, sim({ deviationHz: 0 })));
    a.run(6);
    const b = rig(null);
    b.core.setScene(scene(false, sim({ deviationHz: 0, enabled: false })));
    b.run(4);
    b.core.setScene(scene(false, sim({ deviationHz: 0 })));
    b.run(2);
    // Same block, same spectrum: the carrier and the seeded noise are functions of the sample index alone
    const sa = a.spectra.at(-1);
    const sb = b.spectra.at(-1);
    expect(sa?.lastSample).toBe(sb?.lastSample);
    expect(Array.from(sb?.dbfs.subarray(0, 64) ?? [])).toEqual(Array.from(sa?.dbfs.subarray(0, 64) ?? []));
  });

  it('keeps the simulated station on its frequency through a hardware retune', () => {
    const r = rig(wfm(SIM_HZ));
    r.core.setScene(scene(true, sim()));
    r.run(15);
    r.retune(CENTRE - 1_000_000);
    r.run(30);
    expect(heard(r, 12, 1000)).toBeGreaterThanOrEqual(40);
    expect(r.core.stats().scene.transmitters[0].rendering).toBe(true);
  });

  it('leaves a station outside the received band off the air, and says why', () => {
    const r = rig(wfm(SIM_HZ));
    r.core.setScene(scene(true, sim({ frequencyHz: CENTRE + 3_990_000 })));
    r.run(3);
    expect(r.core.stats().scene.transmitters[0]).toMatchObject({ rendering: false, reason: 'Outside the band being received.' });
    r.core.setScene(scene(true, sim({ frequencyHz: CENTRE + 9_000_000 })));
    expect(r.core.stats().scene.transmitters[0].rendering).toBe(false);
  });

  it('leaves a station with invalid settings off the air and keeps receiving', () => {
    const r = rig(nfm(STATION_HZ));
    for (const bad of [{ frequencyHz: Number.NaN }, { levelDbfs: Number.POSITIVE_INFINITY }, { deviationHz: -1 }, { toneHz: Number.NaN }]) {
      expect(() => r.core.setScene(scene(true, sim(bad)))).not.toThrow();
      expect(r.core.stats().scene.transmitters[0].rendering).toBe(false);
      expect(r.core.stats().scene.transmitters[0].reason).toContain('not valid');
    }
    // A retune with the bad scene still stored does not throw either, and the real station is still received
    r.retune(CENTRE - 500_000);
    r.run(30);
    expect(heard(r, 12, TONE_HZ)).toBeGreaterThanOrEqual(40);
  });

  it('measures the noise floor afresh in each session', () => {
    const r = rig(null);
    r.core.setScene(scene(true, null));
    r.run(12);
    // New session with the radio contribution off from the start: the documented default, not the last session's floor
    r.core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: CENTRE, newSession: true });
    r.core.setScene(scene(false, null));
    r.run(12);
    const d = Array.from(r.spectra.at(-1)?.dbfs ?? []).sort((x, y) => x - y);
    expect(d[d.length >> 1] + 10 * Math.log10(4096 / 1.5)).toBeCloseTo(-49, 0);
  });

  it('scales a simulated signal exactly: 8 dB more level is 8 dB more in the stream', () => {
    const level = (dbfs: number): number => {
      const r = rig(null);
      // An unmodulated carrier on a spectrum bin centre, radio contribution off
      r.core.setScene(scene(false, sim({ frequencyHz: CENTRE + (FS / 4096) * 300, deviationHz: 0, levelDbfs: dbfs })));
      r.run(6);
      const sp = r.spectra.at(-1);

      return sp ? sp.dbfs[300] : Number.NaN;
    };
    const lo = level(-40);
    const hi = level(-32);
    // The same noise sits under the carrier in both runs (a function of the sample index), which moves the bin by a few thousandths of a dB
    expect(hi - lo).toBeCloseTo(8, 1);
    // And the level itself is what was asked for
    expect(Math.abs(lo - -40)).toBeLessThan(0.1);
  });

  it('accounts for the cost of building the composite stream', () => {
    const r = rig(wfm(SIM_HZ));
    r.core.setScene(scene(true, sim()));
    r.run(8);
    const st = r.core.stats();
    // The rig's clock does not advance inside a block, so only the bookkeeping is checked here; the figures are measured live
    expect(st.compose).toEqual({ mean: 0, p95: 0, p99: 0, max: 0 });
    expect(st.total.mean).toBeGreaterThanOrEqual(st.compose.mean);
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

  /** Feeds blocks of `blockMs` on the beat, block k late by lateMs(k), and pulls until `seconds`. */
  function feed(buf: ElasticBuffer, blockMs: number, seconds: number, lateMs: (k: number) => number): void {
    const out = new Float32Array(QUANTUM);
    let k = 0;
    for (let f = 0; f < seconds * OUT; f += QUANTUM) {
      while (k * blockMs + lateMs(k) <= (f / OUT) * 1000) {
        buf.push(new Float32Array(Math.round((blockMs / 1000) * AUDIO_RATE_HZ)).fill(0.1), AUDIO_RATE_HZ, false, { arrivedAtMs: k * blockMs, blockMs, atMs: (f / OUT) * 1000 });
        k++;
      }
      buf.pull(out, f);
    }
  }

  it('keeps playing when a long block of the simulated USB radio comes most of a block late', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT });
    feed(buf, 65.536, 20, (k) => (k > 20 && k % 10 === 0 ? 55 : 0));
    expect(buf.report(0)).toMatchObject({ underruns: 0, overruns: 0, state: 'playing' });
  });

  it('holds more after a gap, so the same delay is not heard again and again, and forgets it when the stream ends', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT });
    // Short blocks: every second or so, 150 ms of them arrive together
    feed(buf, 16.384, 40, (k) => (k > 60 && k % 60 < 9 ? (9 - (k % 60)) * 16.384 : 0));
    const s = buf.report(0);
    expect(s.underruns).toBeGreaterThan(0);
    expect(s.underruns).toBeLessThanOrEqual(4);
    expect(s.targetMs).toBeGreaterThan(65);
    expect(s.targetMs).toBeLessThanOrEqual(400);
    buf.flush();
    buf.pull(new Float32Array(QUANTUM), 0);
    expect(buf.report(0).targetMs).toBe(65);
  });

  it('learns from one long wait how much to hold, so the same wait is not heard twice', () => {
    for (const blockMs of [65.536, 131.072]) {
      const buf = new ElasticBuffer({ outputRateHz: OUT });
      const lateMs = blockMs === 65.536 ? 265 : 230;
      // Each time the late block and those behind it come together
      feed(buf, blockMs, 60, (k) => (k > 30 && k % 100 < 5 ? Math.max(0, lateMs - (k % 100) * blockMs) : 0));
      const s = buf.report(0);
      expect(s.underruns).toBe(1);
      expect(s.overruns).toBe(0);
      expect(s.targetMs).toBeGreaterThan(330);
      expect(s.targetMs).toBeLessThanOrEqual(400);
    }
  });

  it('keeps the blocks around a gap, with the late one last', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT });
    feed(buf, 65.536, 20, (k) => (k >= 100 && k < 104 ? 265 - (k - 100) * 65.536 : 0));
    const { incidents } = buf.report(0);
    expect(incidents).toHaveLength(1);
    expect(incidents[0].kind).toBe('dry');
    const [before, late] = incidents[0].blocks.slice(-2);
    expect(late.atMs - before.atMs).toBeGreaterThan(300);
  });

  it('gives the added delay back after minutes without a long wait', () => {
    const buf = new ElasticBuffer({ outputRateHz: OUT });
    feed(buf, 65.536, 20, (k) => (k >= 100 && k < 104 ? 265 - (k - 100) * 65.536 : 0));
    const learned = buf.holdMs;
    feed(buf, 65.536, 100, () => 0);
    expect(buf.holdMs).toBe(learned);
    feed(buf, 65.536, 300, () => 0);
    expect(buf.holdMs).toBeLessThan(learned - 50);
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

describe('hybrid scene: the simulated station carries loaded audio', () => {
  const SIM_HZ = CENTRE - 1_500_000;
  const sim = (): SceneTransmitter => ({ id: 'sim-fm-1', enabled: true, frequencyHz: SIM_HZ, levelDbfs: -18, deviationHz: 30_000, toneHz: 1000 });
  const scene: SceneSettings = { hardwareEnabled: true, transmitters: [sim()] };
  const wfm = (frequencyHz: number): VfoSettings => ({ frequencyHz, mode: 'wfm', bandwidthHz: null, enabled: true });
  /** One second of the given tones at 48 kHz: a whole number of cycles, so the loop is seamless. */
  const clip = (tones: [number, number][]): Float32Array =>
    Float32Array.from({ length: SCENE_AUDIO_RATE_HZ }, (_, i) => tones.reduce((a, [hz, amp]) => a + amp * Math.sin((2 * Math.PI * hz * i) / SCENE_AUDIO_RATE_HZ), 0));
  const tail = (r: Rig, blocks: number): Float32Array => {
    const parts = r.audio.slice(-blocks);
    const all = new Float32Array(parts.reduce((a, b) => a + b.length, 0));
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }

    return all;
  };
  /** Power of one frequency in the audio, by a single-bin transform. */
  const power = (x: Float32Array, hz: number): number => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < x.length; i++) {
      const a = (2 * Math.PI * hz * i) / AUDIO_RATE_HZ;
      re += x[i] * Math.cos(a);
      im -= x[i] * Math.sin(a);
    }

    return (re * re + im * im) / (x.length * x.length);
  };
  // The shared wasm backend has a memory budget: free each rig's pipelines when its test ends
  const made: Rig[] = [];
  const mk = (): Rig => {
    const r = rig(wfm(SIM_HZ));
    made.push(r);

    return r;
  };
  afterEach(() => {
    for (const r of made.splice(0)) {
      r.core.dispose();
    }
  });
  const status = (r: Rig) => r.core.stats().scene.transmitters[0];

  it('receives a 1 kHz sine clip at 40 dB SINAD or better, with the audio reported loaded', () => {
    const r = mk();
    r.core.setScene(scene);
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: clip([[1000, 0.5]]), label: 'sine' });
    r.run(30);
    expect(sinad(tail(r, 15), AUDIO_RATE_HZ, 1000)).toBeGreaterThanOrEqual(40);
    expect(status(r)).toMatchObject({ rendering: true, audio: { loaded: true, label: 'sine', seconds: 1, cut: false, reason: '' } });
  });

  it('shows both tones of a two-tone clip and nothing at a frequency between them', () => {
    const r = mk();
    r.core.setScene(scene);
    r.core.setSceneAudio({
      type: 'scene-audio',
      id: 'sim-fm-1',
      audioRateHz: SCENE_AUDIO_RATE_HZ,
      samples: clip([
        [1000, 0.3],
        [3000, 0.3],
      ]),
      label: 'two',
    });
    r.run(30);
    const x = tail(r, 15);
    const between = power(x, 2000);
    expect(power(x, 1000) / between).toBeGreaterThan(1e4);
    expect(power(x, 3000) / between).toBeGreaterThan(1e4);
  });

  it('plays the same audio after the station was off, and after a hardware retune, as it does uninterrupted', () => {
    const load = (r: Rig): void => {
      r.core.setScene(scene);
      r.core.setSceneAudio({
        type: 'scene-audio',
        id: 'sim-fm-1',
        audioRateHz: SCENE_AUDIO_RATE_HZ,
        samples: clip([
          [1000, 0.3],
          [3000, 0.3],
        ]),
        label: 'two',
      });
    };
    const a = mk();
    load(a);
    a.run(50);
    const reference = tail(a, 8);

    const off = mk();
    load(off);
    off.run(20);
    off.core.setScene({ hardwareEnabled: true, transmitters: [{ ...sim(), enabled: false }] });
    off.run(10);
    off.core.setScene(scene);
    off.run(20);
    const afterOff = tail(off, 8);

    const moved = mk();
    load(moved);
    moved.run(20);
    moved.retune(CENTRE - 1_000_000);
    moved.run(30);
    const afterRetune = tail(moved, 8);

    expect(afterOff.length).toBe(reference.length);
    expect(afterRetune.length).toBe(reference.length);
    let peak = 0;
    for (const v of reference) {
      peak = Math.max(peak, Math.abs(v));
    }
    for (const other of [afterOff, afterRetune]) {
      let worst = 0;
      for (let i = 0; i < reference.length; i++) {
        worst = Math.max(worst, Math.abs(reference[i] - other[i]));
      }
      expect(worst).toBeLessThan(0.02 * peak);
    }
    expect(status(moved)).toMatchObject({ rendering: true, audio: { loaded: true } });
  });

  /** The clip's real peak deviation, as the modulator reports it, for a nominal 75 kHz. */
  const peakOf = (samples: Float32Array, fs: number): number => {
    const src = new FmAudioSource({ sampleRateHz: fs, offsetHz: 0, deviationHz: SCENE_AUDIO_DEVIATION_HZ, amplitude: 1, audioRateHz: SCENE_AUDIO_RATE_HZ, preemphasisS: 75e-6 });
    src.setAudio(samples, 0n, true);

    return src.peakDeviationHz;
  };
  const bright = (): Float32Array => clip([[15_000, 0.95]]);

  /** The limit on a clip's peak deviation: 75 kHz nominal times the headroom (1.2). */
  const PEAK_LIMIT_HZ = SCENE_AUDIO_DEVIATION_HZ * 1.2;
  const noiseClip = (): Float32Array => {
    // Seeded white noise at full scale: the brightest programme there is
    let seed = 12345;

    return Float32Array.from({ length: SCENE_AUDIO_RATE_HZ }, () => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;

      return (seed / 0x7fffffff - 1) * 0.9999;
    });
  };

  it('puts a bright clip on the air with its peak deviation at or below 90 kHz, and says so', () => {
    for (const [name, samples] of [
      ['10 kHz tone at full scale', clip([[10_000, 1]])],
      ['white noise at full scale', noiseClip()],
      ['15 kHz tone', bright()],
    ] as [string, Float32Array][]) {
      const r = mk();
      r.core.setScene(scene);
      // The unlimited peak is several times nominal (pre-emphasis), so the limit does work
      expect(peakOf(samples, FS), name).toBeGreaterThan(PEAK_LIMIT_HZ * 1.5);
      r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples, label: name });
      const st = status(r);
      expect(st, name).toMatchObject({ rendering: true, audio: { loaded: true, reason: 'Audio peaks limited to 90 kHz deviation' } });
      expect(st.audio?.peakDeviationHz, name).toBeLessThanOrEqual(PEAK_LIMIT_HZ * (1 + 1e-9));
      expect(st.audio?.peakDeviationHz, name).toBeGreaterThan(PEAK_LIMIT_HZ * 0.99);
    }
  });

  it('keeps the limited station inside 200 kHz plus a 40 kHz margin (power in +-120 kHz of its carrier)', () => {
    for (const samples of [noiseClip(), clip([[10_000, 1]])]) {
      const r = mk();
      r.core.setScene(scene);
      r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples, label: 'bright' });
      r.run(12);
      const spectrum = r.spectra.at(-1) as Extract<DspEvent, { type: 'spectrum' }>;
      const n = spectrum.dbfs.length;
      const binHz = FS / n;
      // Bin 0 is the centre frequency, negative frequencies at the top
      const centreBin = n + Math.round((SIM_HZ - CENTRE) / binHz);
      const power = (halfHz: number): number => {
        let sum = 0;
        const half = Math.round(halfHz / binHz);
        for (let i = centreBin - half; i <= centreBin + half; i++) {
          sum += 10 ** (spectrum.dbfs[i % n] / 10);
        }

        return sum;
      };
      // The station's whole power is taken inside +-600 kHz (nothing else is there); 99 percent of it is within +-120 kHz
      expect(power(120_000) / power(600_000)).toBeGreaterThan(0.99);
    }
  });

  it('places a limited station at the band edge only if its limited peak fits, and says why it is off the air otherwise', () => {
    const r = mk();
    const usable = (FS / 2) * 0.98;
    // The limited peak is 90 kHz and the audio band 15 kHz: this offset is 2 kHz too far out, the next one 2 kHz inside
    const edge = usable - SCENE_AUDIO_BANDWIDTH_HZ - PEAK_LIMIT_HZ;
    r.core.setScene({ hardwareEnabled: true, transmitters: [{ ...sim(), frequencyHz: CENTRE + Math.floor(edge + 2000) }] });
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: bright(), label: 'bright' });
    expect(status(r)).toMatchObject({ rendering: false, reason: 'Outside the band being received.' });
    r.core.setScene({ hardwareEnabled: true, transmitters: [{ ...sim(), frequencyHz: CENTRE + Math.floor(edge - 2000) }] });
    expect(status(r)).toMatchObject({ rendering: true, audio: { loaded: true } });
  });

  it('scales the deviation down further when even the limited peak would not fit the band centre, and says so', () => {
    const r = mk();
    const fs = 192_000;
    r.core.handle({ type: 'reset', sampleRateHz: fs, centerFrequencyHz: CENTRE, newSession: true });
    const usable = (fs / 2) * 0.98;
    expect(PEAK_LIMIT_HZ + SCENE_AUDIO_BANDWIDTH_HZ).toBeGreaterThan(usable);
    r.core.setScene({ hardwareEnabled: true, transmitters: [{ ...sim(), frequencyHz: CENTRE }] });
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: bright(), label: 'bright' });
    expect(status(r)).toMatchObject({ rendering: true, audio: { loaded: true, reason: 'Audio peaks limited to fit the band' } });
    expect(status(r).audio?.peakDeviationHz).toBeLessThanOrEqual(usable - SCENE_AUDIO_BANDWIDTH_HZ + 1);
    // A clip that fits is left alone
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: clip([[1000, 0.2]]), label: 'quiet' });
    expect(status(r)).toMatchObject({ rendering: true, audio: { loaded: true, reason: '' } });
  });

  it('computes the pre-emphasised peak from the samples as the modulator does', () => {
    for (const samples of [bright(), noiseClip(), clip([[1000, 0.5]]), clip([[10_000, 1]])]) {
      const unit = preemphasisPeak(samples, 75e-6 * SCENE_AUDIO_RATE_HZ);
      expect(unit * SCENE_AUDIO_DEVIATION_HZ).toBeCloseTo(peakOf(samples, FS), 3);
    }
  });

  it('holds the clip once, takes it over without a copy, and releases the old source when a clip is replaced', () => {
    const r = mk();
    r.core.setScene(scene);
    const samples = clip([[1000, 0.5]]);
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples, label: 'sine' });
    const held = (r.core as unknown as { sceneAudio_: Map<string, { samples: Float32Array }> }).sceneAudio_.get('sim-fm-1');
    expect(held?.samples).toBe(samples);
    const sources = (r.core as unknown as { sources_: Map<string, unknown> }).sources_;
    const first = sources.get('sim-fm-1');
    // At the moment the new clip is being checked, the old source is already gone
    let seen: unknown = 'unset';
    const core = r.core as unknown as { checkAudio_: (...a: unknown[]) => unknown };
    const real = core.checkAudio_.bind(core);
    core.checkAudio_ = (...a: unknown[]) => {
      seen = sources.get('sim-fm-1');

      return real(...a);
    };
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: clip([[2000, 0.5]]), label: 'other' });
    expect(first).toBeDefined();
    expect(seen).toBeUndefined();
    expect(sources.get('sim-fm-1')).toBeDefined();
    expect(sources.get('sim-fm-1')).not.toBe(first);
  });

  it('keeps the audio through a rate-preserving reset and a new session', () => {
    const r = mk();
    r.core.setScene(scene);
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: clip([[1000, 0.5]]), label: 'sine' });
    r.run(5);
    r.retune(CENTRE - 500_000);
    expect(status(r).audio?.loaded).toBe(true);
    r.core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: CENTRE, newSession: true });
    expect(status(r).audio).toMatchObject({ loaded: true, label: 'sine' });
  });

  it('stays on the tone and says why when the audio is empty, not numbers, or at the wrong rate', () => {
    const cases: [string, Float32Array, number, RegExp][] = [
      ['empty', new Float32Array(0), SCENE_AUDIO_RATE_HZ, /empty/u],
      ['non-finite', Float32Array.from([0, 0.1, Number.NaN, 0.2]), SCENE_AUDIO_RATE_HZ, /not numbers/u],
      ['wrong rate', clip([[1000, 0.5]]), 44_100, /44100 Hz/u],
    ];
    for (const [name, samples, rate, why] of cases) {
      const r = mk();
      r.core.setScene(scene);
      expect(() => r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: rate, samples, label: name })).not.toThrow();
      r.run(30);
      // The station is still on the air with its tone
      expect(sinad(tail(r, 15), AUDIO_RATE_HZ, 1000)).toBeGreaterThanOrEqual(40);
      expect(status(r)).toMatchObject({ rendering: true, audio: { loaded: false } });
      expect(status(r).audio?.reason).toMatch(why);
    }
  });

  it('removes the audio on request and goes back to the tone', () => {
    const r = mk();
    r.core.setScene(scene);
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: clip([[3000, 0.5]]), label: 'three' });
    r.run(20);
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', samples: null });
    r.run(25);
    expect(sinad(tail(r, 12), AUDIO_RATE_HZ, 1000)).toBeGreaterThanOrEqual(40);
    expect(status(r).audio).toBeNull();
  });

  it('cuts a clip longer than the cap and says so', () => {
    const r = mk();
    r.core.setScene(scene);
    const long = new Float32Array((SCENE_AUDIO_MAX_SECONDS + 5) * SCENE_AUDIO_RATE_HZ);
    r.core.setSceneAudio({ type: 'scene-audio', id: 'sim-fm-1', audioRateHz: SCENE_AUDIO_RATE_HZ, samples: long, label: 'long' });
    r.run(3);
    expect(status(r).audio).toMatchObject({ loaded: true, seconds: SCENE_AUDIO_MAX_SECONDS, cut: true });
    expect(status(r).audio?.reason).toMatch(/Cut/u);
  });
});

describe('squelch: carrier gate in the channel audio', () => {
  /** The test signal's empty frequency, 1.5 MHz below its reference. */
  const EMPTY_HZ = CENTRE - 1_500_000;
  const made: Rig[] = [];
  afterEach(() => {
    for (const r of made.splice(0)) {
      r.core.dispose();
    }
  });
  /** A rig that is disposed after the test: the wasm backend caps total memory. */
  const mk = (vfo: VfoSettings): Rig => {
    const r = rig(vfo);
    made.push(r);

    return r;
  };
  /** A rig with the hardware scene on, so the noise floor is measured from the spectrum, run long enough to settle it. */
  const squelchRig = (frequencyHz: number, squelch: number): Rig => {
    const r = mk(nfm(frequencyHz, { squelch }));
    r.core.setScene({ hardwareEnabled: true, transmitters: [] });
    r.run(30);

    return r;
  };
  /**
   * A weak station over the stand-in noise (the radio's contribution off, so the floor is exactly -49 dBFS): about 9 dB
   * over the channel noise, so that the slider's top step (20 dB) can lift the threshold above it. The test signal's own
   * station is 50 dB over its noise, which the slider cannot gate.
   */
  const weakRig = (squelch: number): Rig => {
    const r = mk(nfm(STATION_HZ, { squelch }));
    r.core.setScene({ hardwareEnabled: false, transmitters: [{ id: 'sim-weak', enabled: true, frequencyHz: STATION_HZ, levelDbfs: -68, deviationHz: 2500, toneHz: 1000 }] });
    r.run(30);

    return r;
  };
  const weakExcessDb = (): number => {
    const st = weakRig(1).core.stats().receiver;

    return st.powerDbfs - ((st.squelchThresholdDbfs as number) - 2);
  };
  /** Channel power over channel noise, dB, as the squelch sees it: read from the threshold of squelch step 1 (noise plus 2 dB). */
  const excessDb = (frequencyHz: number): number => {
    const r = squelchRig(frequencyHz, 1);
    const st = r.core.stats().receiver;

    return st.powerDbfs - ((st.squelchThresholdDbfs as number) - 2);
  };
  const open = (r: Rig): boolean => r.core.stats().receiver.squelchOpen;
  const peak = (a: Float32Array): number => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const maxStep = (a: Float32Array): number => {
    let m = 0;
    for (let i = 1; i < a.length; i++) {
      m = Math.max(m, Math.abs(a[i] - a[i - 1]));
    }

    return m;
  };

  it('with the slider at zero passes everything, untouched, and reports no threshold', () => {
    const plain = mk(nfm(STATION_HZ));
    plain.run(10);
    const off = mk(nfm(STATION_HZ, { squelch: 0 }));
    off.run(10);
    expect(off.joined()).toEqual(plain.joined());
    expect(open(off)).toBe(true);
    expect(off.core.stats().receiver.squelchThresholdDbfs).toBeNull();
    // Even on an empty frequency
    const empty = mk(nfm(EMPTY_HZ, { squelch: 0 }));
    empty.run(10);
    expect(open(empty)).toBe(true);
    expect(peak(empty.joined())).toBeGreaterThan(0);
  });

  it('a threshold far above the station mutes it: exact silence, status closed', () => {
    const r = weakRig(10);
    const st = r.core.stats().receiver;
    expect(st.noiseMeasured).toBe(true);
    expect(st.squelchOpen).toBe(false);
    expect(st.squelchThresholdDbfs).not.toBeNull();
    expect(st.squelchThresholdDbfs as number).toBeGreaterThan(st.powerDbfs);
    // The status noise figure is the squelch's own: threshold = noise + slider dB (slider 10 = 20 dB)
    if (st.noiseDbfs !== null) expect((st.squelchThresholdDbfs as number) - st.noiseDbfs).toBeCloseTo(squelchThresholdDb(10), 6);
    expect(peak(r.audio.at(-1) as Float32Array)).toBe(0);
  });

  it('a threshold between noise and station opens on the station and stays closed on an empty frequency', () => {
    const station = squelchRig(STATION_HZ, 5);
    expect(open(station)).toBe(true);
    expect(peak(station.audio.at(-1) as Float32Array)).toBeGreaterThan(0.05);
    const st = station.core.stats().receiver;
    expect(st.powerDbfs).toBeGreaterThan(st.squelchThresholdDbfs as number);
    const empty = squelchRig(EMPTY_HZ, 5);
    expect(open(empty)).toBe(false);
    expect(peak(empty.audio.at(-1) as Float32Array)).toBe(0);
    // Slider 10 is 20 dB: threshold is the channel noise plus 20 dB, and the channel noise comes from the measured floor
    const e = empty.core.stats().receiver;
    expect((e.squelchThresholdDbfs as number) - 10).toBeLessThan(-50);
  });

  it('holds its state between the opening and closing thresholds (hysteresis 3 dB)', () => {
    const e = weakExcessDb();
    expect(e).toBeGreaterThan(6);
    expect(e).toBeLessThan(10);
    // Opened first, then the threshold is raised to 1.5 dB above the station's level: inside the 3 dB band, so it stays open for good
    const r = weakRig((e - 5) / 2);
    expect(open(r)).toBe(true);
    r.core.setVfo(nfm(STATION_HZ, { squelch: (e + 1.5) / 2 }));
    r.run(40);
    expect(open(r)).toBe(true);
    // Started closed at the same threshold: it stays closed, because the station is below the opening threshold
    const c = weakRig((e + 1.5) / 2);
    expect(open(c)).toBe(false);
    // Raised to 4 dB above the station, past the band: it closes
    r.core.setVfo(nfm(STATION_HZ, { squelch: (e + 4) / 2 }));
    r.run(40);
    expect(open(r)).toBe(false);
  });

  it('stays open for the 250 ms hang after the level drops, then closes', () => {
    const e = weakExcessDb();
    const r = weakRig((e - 5) / 2);
    expect(open(r)).toBe(true);
    r.core.setVfo(nfm(STATION_HZ, { squelch: (e + 10) / 2 }));
    // 250 ms is 15.2 blocks of 16.4 ms: open through 14 blocks, closed by the 17th
    r.run(14);
    expect(open(r)).toBe(true);
    r.run(3);
    expect(open(r)).toBe(false);
  });

  it('opens and closes with a 5 ms ramp: no click, and no clipped start', () => {
    const e = weakExcessDb();
    const steady = weakRig(0);
    steady.run(5);
    const steadyStep = maxStep(steady.audio.at(-1) as Float32Array);
    const steadyPeak = peak(steady.audio.at(-1) as Float32Array);
    // Closed, then opened
    const r = weakRig(10);
    r.core.setVfo(nfm(STATION_HZ, { squelch: (e - 5) / 2 }));
    r.run(1);
    const first = r.audio.at(-1) as Float32Array;
    expect(open(r)).toBe(true);
    const ramp = Math.round((AUDIO_RATE_HZ * 5) / 1000);
    expect(Math.abs(first[0])).toBeLessThan(steadyPeak / ramp + 1e-6);
    expect(maxStep(first)).toBeLessThan(2 * steadyStep + 1e-3);
    // The gain is full after the ramp: the opening block is not clipped beyond it
    expect(peak(first.subarray(ramp + 50))).toBeGreaterThan(0.8 * steadyPeak);
    // Closed again, after the hang
    r.core.setVfo(nfm(STATION_HZ, { squelch: 10 }));
    r.run(25);
    const tail = r.audio.slice(-18).reduce((a, b) => {
      const o = new Float32Array(a.length + b.length);
      o.set(a);
      o.set(b, a.length);

      return o;
    }, new Float32Array(0));
    expect(maxStep(tail)).toBeLessThan(2 * steadyStep + 1e-3);
    expect(peak(r.audio.at(-1) as Float32Array)).toBe(0);
    expect(open(r)).toBe(false);
  });

  it('closes the hang when tuned to another frequency (inside the span or not), to another mode, and on a new reset', () => {
    const e = weakExcessDb();
    const hot = (e + 10) / 2;
    const cases: [string, (r: Rig) => void][] = [
      ['a retune inside the first conversion span', (r) => r.core.setVfo(nfm(STATION_HZ + 50_000, { squelch: hot }))],
      ['a retune outside it', (r) => r.core.setVfo(nfm(EMPTY_HZ, { squelch: hot }))],
      ['a mode change', (r) => r.core.setVfo({ ...nfm(STATION_HZ, { squelch: hot }), mode: 'am' })],
      [
        'a reset of the hardware centre',
        (r) => {
          r.core.setVfo(nfm(STATION_HZ, { squelch: hot }));
          r.retune(CENTRE);
        },
      ],
    ];
    for (const [name, change] of cases) {
      const r = weakRig((e - 5) / 2);
      expect(open(r), name).toBe(true);
      change(r);
      r.run(1);
      // Without the reset the 250 ms hang keeps the gate open (and the new channel's noise audible) for 14 more blocks
      expect(open(r), name).toBe(false);
      expect(peak(r.audio.at(-1) as Float32Array), name).toBe(0);
    }
    // The same threshold change with the tuning left alone is the hang, as before
    const hang = weakRig((e - 5) / 2);
    hang.core.setVfo(nfm(STATION_HZ, { squelch: hot }));
    hang.run(1);
    expect(open(hang)).toBe(true);
  });

  it('keeps the squelch open and says the floor is not measured until it is; with the radio off the floor is exact', () => {
    const r = mk(nfm(STATION_HZ, { squelch: 5 }));
    const before = r.core.stats().receiver;
    expect(before.noiseMeasured).toBe(false);
    // The default floor is the figure in use, and it is the one reported
    expect(before.noiseDbfs).toBeCloseTo(-49 + 10 * Math.log10(12_500 / FS), 6);
    expect(before.squelchThresholdDbfs).toBeNull();
    expect(before.squelchOpen).toBe(true);
    r.run(1);
    const after = r.core.stats().receiver;
    expect(after.noiseMeasured).toBe(true);
    expect(after.noiseDbfs).toBeCloseTo(-62.86, 1);
    expect((after.squelchThresholdDbfs as number) - (after.noiseDbfs as number)).toBeCloseTo(squelchThresholdDb(5), 6);
    // Radio off: the stand-in noise is generated at the floor, so the floor is known from the start
    const off = mk(nfm(STATION_HZ, { squelch: 5 }));
    off.core.setScene({ hardwareEnabled: false, transmitters: [] });
    const st = off.core.stats().receiver;
    expect(st.noiseMeasured).toBe(true);
    off.run(1);
    const run = off.core.stats().receiver;
    expect(run.noiseMeasured).toBe(true);
    expect(run.noiseDbfs).toBeCloseTo(-49 + 10 * Math.log10(12_500 / FS), 6);
    expect((run.squelchThresholdDbfs as number) - (run.noiseDbfs as number)).toBeCloseTo(squelchThresholdDb(5), 6);
    // No signal on that channel: the exact floor closes the gate
    expect(open(off)).toBe(false);
  });

  it('measures the floor from the central 75 percent of the band, in the same place on the seeded test signal as before', () => {
    const r = mk(nfm(STATION_HZ, { squelch: 1 }));
    r.core.setScene({ hardwareEnabled: true, transmitters: [] });
    r.run(40);
    const sp = (r.spectra.at(-1) as Extract<DspEvent, { type: 'spectrum' }>).dbfs;
    const total = (bins: Float32Array): number => [...bins].sort((a, b) => a - b)[bins.length >> 2] + 10 * Math.log10(sp.length / 1.5);
    // Bin 0 is the centre: the outer quarter of the band is the middle of the array, so the central 75 percent is both ends
    const edge = sp.length / 8;
    const central = Float32Array.from([...sp.subarray(0, sp.length / 2 - edge), ...sp.subarray(sp.length / 2 + edge)]);
    // Seeded test signal: flat noise floor (no baseband roll-off), so both readings agree and read -34.8 dBFS
    expect(total(sp)).toBeCloseTo(-34.8, 0);
    expect(total(central)).toBeCloseTo(-34.8, 0);
    const st = r.core.stats().receiver;
    expect(st.noiseDbfs as number).toBeCloseTo(-34.8 + 10 * Math.log10(12_500 / FS), 0);
  });

  it('sends the same number of audio samples per block whether the gate is open or closed', () => {
    const lengths = (squelch: number): number[] => {
      const r = mk(nfm(STATION_HZ, { squelch }));
      r.core.setScene({ hardwareEnabled: true, transmitters: [] });
      r.run(12);

      return r.audio.map((a) => a.length);
    };
    expect(lengths(10)).toEqual(lengths(0));
    expect(lengths(10).length).toBe(12);
  });
});
