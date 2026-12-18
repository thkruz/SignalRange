import { type EngineAudio, type EngineDeps, SdrEngine } from '@app/sdr/engine/engine-client';
import {
  channelNoiseDbfs,
  chooseCentre,
  HACKRF_LOSS_OBSERVABILITY,
  mapSpectrum,
  SQUELCH_HANG_MS,
  SQUELCH_HYSTERESIS_DB,
  SquelchGate,
  squelchThresholdDb,
  summariseContinuity,
  testSignalBlock,
  testSignalTones,
  USABLE_FRACTION,
  wideSpans,
} from '@app/sdr/engine/engine-math';
import {
  type AudioControl,
  type AudioStats,
  type Discontinuity,
  type DspEvent,
  type DspStats,
  type IoCommand,
  type IoContinuity,
  type IoEvent,
  MAX_DISCONTINUITIES_KEPT,
  NO_BREAKS,
  type SceneSettings,
  type SceneTransmitter,
  SPECTRUM_FFT,
} from '@app/sdr/engine/protocol';
import { describe, expect, it } from 'vitest';

const io = (over: Partial<IoContinuity> = {}): IoContinuity => ({
  samplesDelivered: '80000000',
  applicationLostSamples: '0',
  blocksSent: 610,
  blocksRefused: 0,
  maxBlocksWaiting: 1,
  elapsedMs: 10_000,
  samplesSinceFirst: 80_000_000,
  transfers: 610,
  transportFailures: 0,
  shortTransfers: 0,
  countersSupported: true,
  deviceOverrunEvents: 0,
  deviceLongestOverrunBytes: 0,
  deviceSentMinusHostBytes: null,
  deviceError: 0,
  counterReadFailures: 0,
  breaks: { ...NO_BREAKS },
  ...over,
});

describe('mapSpectrum', () => {
  const fs = 8e6;
  const flat = (): Float32Array => new Float32Array(SPECTRUM_FFT).fill(-80);
  const scratch = new Float32Array(SPECTRUM_FFT);

  it('puts a bin above centre to the right of centre on the display', () => {
    const sp = flat();
    // FFT order: index k is k * fs / N above centre
    sp[SPECTRUM_FFT / 8] = -20; // +1 MHz
    const out = new Float32Array(800);
    const median = mapSpectrum(sp, fs, 0, fs, out, 1e-14, scratch);
    const peak = out.indexOf(Math.max(...out));
    expect(median).toBeCloseTo(-80, 5);
    expect(peak).toBe(Math.floor(((1e6 + fs / 2) / fs) * 800));
  });
  it('puts a bin below centre to the left', () => {
    const sp = flat();
    sp[SPECTRUM_FFT - SPECTRUM_FFT / 4] = -20; // -2 MHz
    const out = new Float32Array(800);
    mapSpectrum(sp, fs, 0, fs, out, 1e-14, scratch);
    expect(out.indexOf(Math.max(...out))).toBe(Math.floor(((-2e6 + fs / 2) / fs) * 800));
  });
  it('fills display bins outside the sampled band', () => {
    const out = new Float32Array(100);
    mapSpectrum(flat(), fs, 6e6, 8e6, out, 1e-14, scratch);
    // the view runs from +2 to +10 MHz; only +2 to +4 MHz is sampled
    expect(out[10]).toBeCloseTo(1e-8, 12);
    expect(out[60]).toBeCloseTo(1e-14, 20);
  });
  it('keeps total power when several FFT bins fall in one display bin (mean, not sum)', () => {
    const out = new Float32Array(64);
    mapSpectrum(flat(), fs, 0, fs, out, 1e-14, scratch);
    for (const v of out) {
      expect(10 * Math.log10(v)).toBeCloseTo(-80, 4);
    }
  });
});

describe('chooseCentre', () => {
  const fs = 8e6;
  it('stays put while a wide view fits in the usable band', () => {
    expect(chooseCentre({ centerHz: 100.5e6, spanHz: 2e6 }, 100e6, fs)).toBe(100e6);
    expect(chooseCentre({ centerHz: 98e6, spanHz: 2e6 }, 100e6, fs)).toBe(100e6);
  });
  it('moves when the view leaves the usable band', () => {
    expect(chooseCentre({ centerHz: 103e6, spanHz: 2e6 }, 100e6, fs)).toBe(103e6);
  });
  it('keeps the centre spike out of a narrow view', () => {
    const c = chooseCentre({ centerHz: 100e6, spanHz: 200e3 }, 100e6, fs);
    expect(c).toBe(101e6);
    // and then stays there while the narrow view moves around nearby
    expect(chooseCentre({ centerHz: 100.3e6, spanHz: 200e3 }, c, fs)).toBe(c);
    expect(chooseCentre({ centerHz: 99.2e6, spanHz: 200e3 }, c, fs)).toBe(c);
  });
  it('rounds to a kilohertz', () => {
    expect(chooseCentre({ centerHz: 146_520_250, spanHz: 6e6 }, 100e6, fs) % 1000).toBe(0);
  });
  it('settles for every span and sample rate a radio offers: a second call never moves the centre again', () => {
    // A 500 kHz view at 2 MS/s used to alternate between centre + 250 kHz and centre - 250 kHz on every call
    const spans = [25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000];
    const rates = [1e6, 1.5e6, 2e6, 2.048e6, 2.5e6, 3e6, 4e6, 8e6, 10e6, 16e6, 20e6];
    for (const usable of [0.8, 0.84]) {
      for (const rate of rates) {
        for (const spanHz of spans) {
          for (const start of [96.9e6, 96.9e6 + rate / 8, 96.9e6 - rate / 8, 90e6]) {
            const view = { centerHz: 96.9e6, spanHz };
            const first = chooseCentre(view, start, rate, usable);
            const second = chooseCentre(view, first, rate, usable);
            expect(second, `rate ${rate} span ${spanHz} from ${start}`).toBe(first);
          }
        }
      }
    }
  });
  it('keeps the spike out of a 500 kHz view at 2 MS/s, with the view inside the usable band', () => {
    const view = { centerHz: 96.9e6, spanHz: 500_000 };
    const c = chooseCentre(view, 96.9e6, 2e6, 0.8);
    expect(Math.abs(c - 96.9e6)).toBeGreaterThan(250_000 + 25_000);
    expect(Math.abs(c - 96.9e6) + 250_000).toBeLessThanOrEqual(0.8e6);
  });
  it('centres the view and accepts the spike when no offset fits', () => {
    // 500 kHz of view in 1 MS/s: 800 kHz usable, so no offset clears the view and keeps it inside
    expect(chooseCentre({ centerHz: 96.9e6, spanHz: 500_000 }, 90e6, 1e6, 0.8)).toBe(96.9e6);
  });
});

describe('wideSpans', () => {
  it('offers 4 MHz and the usable band at 8 MS/s', () => {
    expect(wideSpans(8e6)).toEqual([
      { hz: 4_000_000, full: false },
      { hz: 6_720_000, full: true },
    ]);
  });
  it('offers nothing without a sample rate and never more than the usable band', () => {
    expect(wideSpans(0)).toEqual([]);
    expect(wideSpans(Number.NaN)).toEqual([]);
    for (const w of wideSpans(8e6)) {
      expect(w.hz).toBeLessThanOrEqual(8e6 * USABLE_FRACTION);
    }
    // a 2 MS/s capture has nothing wider than the simulated radio's 2 MHz
    expect(wideSpans(2e6)).toEqual([]);
  });
});

describe('chooseCentre at wide spans', () => {
  const fs = 8e6;
  const full = wideSpans(fs)[1].hz;
  it('keeps the centre for a full-span view on the hardware centre, with no spike offset', () => {
    expect(chooseCentre({ centerHz: 100e6, spanHz: full }, 100e6, fs)).toBe(100e6);
  });
  it('does not retune again once a full-span view has been followed, even off the kilohertz grid', () => {
    const view = { centerHz: 100_000_300, spanHz: full };
    const c = chooseCentre(view, 100e6, fs);
    expect(c).toBe(100_000_000);
    expect(chooseCentre(view, c, fs)).toBe(c);
    const moved = { centerHz: 101_500_000, spanHz: full };
    const c2 = chooseCentre(moved, c, fs);
    expect(c2).toBe(101_500_000);
    expect(chooseCentre(moved, c2, fs)).toBe(c2);
  });
  it('retunes once per pan step at full span, then settles', () => {
    let centre = 100e6;
    let retunes = 0;
    for (let i = 1; i <= 5; i++) {
      const view = { centerHz: 100e6 + i * (full / 4), spanHz: full };
      for (let k = 0; k < 3; k++) {
        const want = chooseCentre(view, centre, fs);
        if (want !== centre) {
          retunes++;
          centre = want;
        }
      }
    }
    expect(retunes).toBe(5);
  });
  it('tuning inside a full-span view does not move the hardware', () => {
    // the view stays where it is while the tuned frequency moves about in it
    const view = { centerHz: 100e6, spanHz: full };
    for (const _ of [-3e6, -1e6, 0, 2e6, 3e6]) {
      expect(chooseCentre(view, 100e6, fs)).toBe(100e6);
    }
  });
  it('a 4 MHz view can drift 1.36 MHz either way without a retune, then retunes', () => {
    expect(chooseCentre({ centerHz: 101.3e6, spanHz: 4e6 }, 100e6, fs)).toBe(100e6);
    expect(chooseCentre({ centerHz: 98.7e6, spanHz: 4e6 }, 100e6, fs)).toBe(100e6);
    expect(chooseCentre({ centerHz: 101.5e6, spanHz: 4e6 }, 100e6, fs)).toBe(101.5e6);
  });
});

describe('testSignalBlock', () => {
  const fs = 8e6;
  const n = 4096;
  const tones = testSignalTones(146e6, fs);
  /** Power of the block at `cycles` cycles per block (a single DFT bin), in counts squared. */
  const binPower = (b: Int8Array, cycles: number): number => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const ph = (-2 * Math.PI * ((cycles * i) % n)) / n;
      re += b[2 * i] * Math.cos(ph) - b[2 * i + 1] * Math.sin(ph);
      im += b[2 * i] * Math.sin(ph) + b[2 * i + 1] * Math.cos(ph);
    }

    return (re * re + im * im) / (n * n);
  };
  it('puts the strong carrier 1 MHz above the first centre and stays inside 8 bits', () => {
    const b = testSignalBlock(n, fs, 146e6, tones);
    expect(b.length).toBe(2 * n);
    expect(Math.max(...b)).toBeLessThan(96);
    expect(Math.sqrt(binPower(b, n / 8))).toBeCloseTo(40, 0);
    expect(Math.sqrt(binPower(b, -(5 * n) / 16))).toBeCloseTo(8, 0);
  });
  it('keeps the carriers at their frequencies when the receiver retunes', () => {
    // Receiver moved up 2 MHz: the 147 MHz carrier is now 1 MHz below centre
    const b = testSignalBlock(n, fs, 148e6, tones);
    expect(Math.sqrt(binPower(b, -n / 8))).toBeCloseTo(40, 0);
    expect(Math.sqrt(binPower(b, n / 8))).toBeLessThan(2);
  });
  it('drops a carrier that is outside the sampled band', () => {
    const b = testSignalBlock(n, fs, 160e6, tones);
    let power = 0;
    for (let i = 0; i < n; i++) {
      power += b[2 * i] ** 2 + b[2 * i + 1] ** 2;
    }
    expect(Math.sqrt(power / n)).toBeLessThan(5);
  });
});

describe('summariseContinuity', () => {
  it('does not claim proof while the radio is still streaming', () => {
    const s = summariseContinuity(io(), null, 8e6, HACKRF_LOSS_OBSERVABILITY);
    expect(s.verdict).toBe('no-loss-detected');
    expect(s.headline).toMatch(/compared when it stops/u);
  });
  it('claims proof only with zero overruns and an exact byte match after stopping', () => {
    expect(summariseContinuity(io({ deviceSentMinusHostBytes: 0 }), null, 8e6, HACKRF_LOSS_OBSERVABILITY).verdict).toBe('no-loss-proven');
    expect(summariseContinuity(io({ deviceSentMinusHostBytes: 512 }), null, 8e6, HACKRF_LOSS_OBSERVABILITY).verdict).toBe('loss');
    expect(summariseContinuity(io({ deviceSentMinusHostBytes: -512 }), null, 8e6, HACKRF_LOSS_OBSERVABILITY).verdict).toBe('inconsistent');
  });
  it('reports a radio overrun with its size', () => {
    const s = summariseContinuity(io({ deviceOverrunEvents: 1, deviceLongestOverrunBytes: 3072 }), null, 8e6, HACKRF_LOSS_OBSERVABILITY);
    expect(s.verdict).toBe('loss');
    expect(s.headline).toMatch(/overran 1 time \(longest 3072 bytes\)/u);
  });
  it('says so when the firmware has no counters', () => {
    const s = summariseContinuity(io({ countersSupported: false, deviceOverrunEvents: null, deviceLongestOverrunBytes: null }), null, 8e6, HACKRF_LOSS_OBSERVABILITY);
    expect(s.verdict).toBe('no-loss-detected');
    expect(s.headline).toMatch(/cannot report its own overruns/u);
  });
  it('counts refused blocks as lost and late blocks as late', () => {
    const lost = summariseContinuity(io({ blocksRefused: 2, applicationLostSamples: '262144' }), null, 8e6, HACKRF_LOSS_OBSERVABILITY);
    expect(lost.verdict).toBe('loss');
    const late = summariseContinuity(
      io({ deviceSentMinusHostBytes: 0 }),
      { blocks: 600, lateBlocks: 3, msMean: 4, msMax: 20, fractionOfRealTime: 0.25, spectraPosted: 500, indexGaps: 0 },
      8e6,
      HACKRF_LOSS_OBSERVABILITY
    );
    expect(late.verdict).toBe('no-loss-proven');
    expect(late.lateBlocks).toBe(3);
  });
  it('measures the sample rate against the clock, with its uncertainty', () => {
    const s = summariseContinuity(io({ samplesSinceFirst: 79_996_800 }), null, 8e6, HACKRF_LOSS_OBSERVABILITY);
    expect(s.report.rateErrorPpm).toBeCloseTo(-40, 6);
    expect(s.report.rateErrorUncertaintyPpm).toBeGreaterThan(50);
  });
});

/** A worker stand-in: records what it is sent and lets the test answer. */
class FakeWorker {
  sent: unknown[] = [];
  terminated = false;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  postMessage(m: unknown): void {
    this.sent.push(m);
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(data: IoEvent | DspEvent): void {
    this.onmessage?.({ data } as MessageEvent);
  }
  commands(): IoCommand[] {
    return this.sent.filter((m): m is IoCommand => (m as IoCommand).type !== 'attach');
  }
}

function rig(allow = true, createAudio?: () => Promise<EngineAudio>) {
  const ioW = new FakeWorker();
  const dspW = new FakeWorker();
  let clock = 0;
  const deps: EngineDeps = {
    createIoWorker: () => ioW,
    createDspWorker: () => dspW,
    wasmBaseUrl: 'http://x/sdr/',
    requestHackrf: async () => allow,
    createAudio,
    now: () => clock,
  };
  const engine = new SdrEngine(deps);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };
  const run = async (): Promise<void> => {
    const p = engine.start('hackrf', { centerFrequencyHz: 100e6 });
    await settle();
    dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await settle();
    ioW.emit({ type: 'started', info: { label: 'HackRF One', sampleRateHz: 8e6, centerFrequencyHz: 100e6 } });
  };
  const spectrum = (centre = 100e6): void => {
    dspW.emit({ type: 'spectrum', seq: 1, dbfs: new Float32Array(SPECTRUM_FFT).fill(-70), centerFrequencyHz: centre, sampleRateHz: 8e6, lastSample: '0' });
  };

  return { engine, ioW, dspW, run, spectrum, settle, tick: (ms: number) => (clock += ms) };
}

describe('SdrEngine', () => {
  it('does nothing when the operator cancels the device chooser', async () => {
    const r = rig(false);
    await r.engine.start('hackrf');
    expect(r.engine.state).toBe('idle');
    expect(r.ioW.sent).toEqual([]);
  });
  it('starts the workers, waits for the DSP engine, then starts the radio', async () => {
    const r = rig();
    const p = r.engine.start('hackrf', { centerFrequencyHz: 100e6 });
    await r.settle();
    expect(r.engine.state).toBe('starting');
    expect(r.ioW.commands()).toEqual([]);
    r.dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await r.settle();
    expect(r.ioW.commands()).toEqual([expect.objectContaining({ type: 'start', config: expect.objectContaining({ source: 'hackrf', sampleRateHz: 8e6, transfersInFlight: 4 }) })]);
    r.ioW.emit({ type: 'started', info: { label: 'HackRF One', sampleRateHz: 8e6, centerFrequencyHz: 100e6 } });
    expect(r.engine.state).toBe('running');
    // no picture until the first spectrum arrives
    expect(r.engine.radio).toBeNull();
    r.spectrum();
    expect(r.engine.radio).not.toBeNull();
  });
  it('draws each spectrum at the centre it was measured at, even after a retune was asked', async () => {
    const r = rig();
    await r.run();
    r.spectrum(100e6);
    const out = new Float32Array(100);
    r.tick(1000);
    r.engine.follow({ view: { centerHz: 104e6, spanHz: 2e6 } }, 1000);
    expect(r.ioW.commands().at(-1)).toEqual({ type: 'retune', centerFrequencyHz: 104e6 });
    // The old spectrum still describes 96 to 104 MHz: a view of 103 to 105 MHz shows its upper edge on the left only
    expect(r.engine.spectrumRow({ centerHz: 104e6, spanHz: 2e6 }, out)).toBeCloseTo(-70, 4);
    expect(out[10]).toBeCloseTo(1e-7, 10);
    expect(out[90]).toBeCloseTo(1e-14, 20);
    // one retune at a time
    r.tick(1000);
    r.engine.follow({ view: { centerHz: 110e6, spanHz: 2e6 } }, 2000);
    expect(r.ioW.commands().filter((c) => c.type === 'retune')).toHaveLength(1);
    r.ioW.emit({ type: 'retuned', centerFrequencyHz: 104e6 });
    expect(r.engine.config.centerFrequencyHz).toBe(104e6);
  });
  it('reports continuity from the workers and proves nothing until the radio has stopped', async () => {
    const r = rig();
    await r.run();
    r.ioW.emit({ type: 'status', continuity: io() });
    expect(r.engine.diagnostics().continuity?.verdict).toBe('no-loss-detected');
    r.engine.stop();
    expect(r.engine.state).toBe('stopping');
    r.ioW.emit({ type: 'stopped', continuity: io({ deviceSentMinusHostBytes: 0 }) });
    expect(r.engine.state).toBe('idle');
    expect(r.engine.diagnostics().continuity?.verdict).toBe('no-loss-proven');
  });
  it('waits for an unplugged radio instead of giving up, and stops waiting when told to stop', async () => {
    const r = rig();
    await r.run();
    r.spectrum();
    r.ioW.emit({ type: 'failed', message: 'The device was disconnected.', deviceGone: true, continuity: io({ deviceOverrunEvents: 0 }) });
    expect(r.engine.state).toBe('lost');
    expect(r.engine.active).toBe(true);
    expect(r.engine.radio).toBeNull();
    r.engine.stop();
    expect(r.engine.state).toBe('idle');
  });
  it('reports an error when the radio cannot be started at all', async () => {
    const r = rig();
    const p = r.engine.start('hackrf');
    await r.settle();
    r.dspW.emit({ type: 'ready', variant: 'wasm' });
    await p;
    await r.settle();
    r.ioW.emit({ type: 'failed', message: 'Unable to claim interface.', deviceGone: false, continuity: null });
    expect(r.engine.state).toBe('error');
    expect(r.engine.diagnostics().message).toBe('Unable to claim interface.');
  });
  it('reports an error and frees the workers when the DSP engine cannot load', async () => {
    const r = rig();
    const p = r.engine.start('test-signal');
    await r.settle();
    r.dspW.emit({ type: 'error', message: 'hash mismatch' });
    await p;
    await r.settle();
    expect(r.engine.state).toBe('error');
    expect(r.engine.diagnostics().message).toMatch(/hash mismatch/u);
    expect(r.dspW.terminated).toBe(true);
  });
  it('counts drawn frames once per new spectrum', async () => {
    const r = rig();
    await r.run();
    const out = new Float32Array(10);
    for (let i = 0; i < 5; i++) {
      r.tick(10);
      r.spectrum();
      r.engine.spectrumRow({ centerHz: 100e6, spanHz: 8e6 }, out);
      r.engine.spectrumRow({ centerHz: 100e6, spanHz: 8e6 }, out);
    }
    expect(r.engine.diagnostics().framesPerSecond).toBe(5);
    expect(r.engine.diagnostics().spectraPerSecond).toBe(5);
  });
});

const TIME_ORIGIN_MS = 1_700_000_000_000;

/** A sound card stand-in. Its worker port is one end of a real channel. */
class FakeAudio implements EngineAudio {
  readonly channel = new MessageChannel();
  readonly workerPort = this.channel.port2;
  controls: AudioControl[] = [];
  listener: ((s: AudioStats) => void) | null = null;
  isRunning = true;
  closed = false;
  control(m: AudioControl): void {
    this.controls.push(m);
  }
  onStats(fn: (s: AudioStats) => void): void {
    this.listener = fn;
  }
  outputTimestamp(): { contextTime: number; performanceTime: number } {
    return { contextTime: 2, performanceTime: 1000 };
  }
  timeOriginMs(): number {
    return TIME_ORIGIN_MS;
  }
  async resume(): Promise<boolean> {
    return this.isRunning;
  }
  running(): boolean {
    return this.isRunning;
  }
  close(): void {
    this.closed = true;
  }
  volumes(): number[] {
    return this.controls.filter((c): c is Extract<AudioControl, { type: 'volume' }> => c.type === 'volume').map((c) => c.gain);
  }
}

const audioStats = (over: Partial<AudioStats> = {}): AudioStats => ({
  type: 'stats',
  outputRateHz: 48_000,
  state: 'playing',
  occupancyMs: 60,
  occupancyMinMs: 50,
  occupancyMeanMs: 60,
  occupancyMaxMs: 70,
  targetMs: 60,
  correctionPpm: 12,
  underruns: 0,
  overruns: 0,
  droppedSamples: 0,
  framesPlayed: 1000,
  framesSilent: 0,
  breaksFaded: 0,
  sourceGapMaxMs: 0,
  arrivalGapMaxMs: 0,
  probe: null,
  frame: 96_000,
  ...over,
});

const program = (over: Partial<{ tunedHz: number; mode: string; filterHz: number; view: { centerHz: number; spanHz: number }; volume: number; squelch: number }> = {}) => ({
  tunedHz: 98.1e6,
  mode: 'FM',
  filterHz: 200e3,
  view: { centerHz: 100e6, spanHz: 8e6 },
  volume: 5,
  ...over,
});

const vfoCommands = (r: { dspW: FakeWorker }): { type: 'vfo'; vfo: Record<string, unknown> }[] =>
  r.dspW.sent.filter((m): m is { type: 'vfo'; vfo: Record<string, unknown> } => (m as { type: string }).type === 'vfo');

const breakAt = (id: number, over: Partial<Discontinuity> = {}): Discontinuity => ({
  id,
  cause: 'hardware-overrun',
  detectedAtMs: 1000 + id,
  firstSample: '100',
  lastSample: '200',
  earliestMs: 900 + id,
  latestMs: 1000 + id,
  positionKnown: false,
  lostSamples: null,
  lostSamplesKind: 'unknown',
  detail: 'test',
  ...over,
});

describe('SdrEngine receiver tuning', () => {
  it('sends the DSP worker a vfo built from the tuning: broadcast FM is wide, other FM is narrow', async () => {
    const r = rig();
    await r.run();
    r.engine.follow(program({ tunedHz: 98.1e6, mode: 'FM' }), 0);
    expect(vfoCommands(r).at(-1)?.vfo).toEqual({ frequencyHz: 98.1e6, mode: 'wfm', bandwidthHz: null, enabled: false });
    r.engine.follow(program({ tunedHz: 146.52e6, mode: 'FM', filterHz: 12_500 }), 0);
    expect(vfoCommands(r).at(-1)?.vfo).toEqual({ frequencyHz: 146.52e6, mode: 'nfm', bandwidthHz: 12_500, enabled: false });
  });
  it('maps AM, USB, LSB and CW to their own modes with the filter width', async () => {
    const r = rig();
    await r.run();
    const cases: [string, string, number][] = [
      ['AM', 'am', 8000],
      ['USB', 'usb', 2400],
      ['LSB', 'lsb', 2700],
      ['CW', 'cw', 500],
    ];
    for (const [mode, expected, filterHz] of cases) {
      r.engine.follow(program({ tunedHz: 100.2e6, mode, filterHz }), 0);
      expect(vfoCommands(r).at(-1)?.vfo).toEqual({ frequencyHz: 100.2e6, mode: expected, bandwidthHz: filterHz, enabled: false });
    }
  });
  it('carries the squelch slider to the vfo, and reads the gate state from the receiver status', async () => {
    const r = rig();
    await r.run();
    r.engine.follow(program({ squelch: 4 }), 0);
    expect(vfoCommands(r).at(-1)?.vfo.squelch).toBe(4);
    r.engine.follow(program({ squelch: 0 }), 10);
    expect(vfoCommands(r).at(-1)?.vfo.squelch).toBeUndefined();
    expect(r.engine.squelchOpen).toBe(true);
  });
  it('does not send an unchanged tuning twice', async () => {
    const r = rig();
    await r.run();
    r.engine.follow(program(), 0);
    r.engine.follow(program(), 10);
    r.engine.follow(program({ volume: 9 }), 20);
    expect(vfoCommands(r)).toHaveLength(1);
  });
  it('moves the receiver inside the band without retuning the hardware', async () => {
    const r = rig();
    await r.run();
    r.tick(1000);
    r.engine.follow(program({ tunedHz: 98.1e6 }), 1000);
    r.engine.follow(program({ tunedHz: 99.3e6 }), 2000);
    expect(vfoCommands(r)).toHaveLength(2);
    expect(vfoCommands(r)[1].vfo.frequencyHz).toBe(99.3e6);
    expect(r.ioW.commands().filter((c) => c.type === 'retune')).toEqual([]);
  });
  it('starts the hardware on the centre a narrow view needs, so no retune follows', async () => {
    const r = rig();
    const view = { centerHz: 146.52e6, spanHz: 200e3 };
    const want = chooseCentre(view, 146.52e6, 8e6);
    expect(want).not.toBe(146.52e6);
    const p = r.engine.start('hackrf', { centerFrequencyHz: 146.52e6 }, view);
    await r.settle();
    r.dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await r.settle();
    expect(r.ioW.commands()).toEqual([expect.objectContaining({ type: 'start', config: expect.objectContaining({ centerFrequencyHz: want, testReferenceHz: 146.52e6 }) })]);
    expect(r.engine.config.testReferenceHz).toBe(146.52e6);
    r.ioW.emit({ type: 'started', info: { label: 'HackRF One', sampleRateHz: 8e6, centerFrequencyHz: want } });
    r.tick(1000);
    r.engine.follow(program({ tunedHz: 146.52e6, mode: 'FM', view }), 1000);
    expect(r.ioW.commands().filter((c) => c.type === 'retune')).toEqual([]);
  });
});

describe('SdrEngine receive filter as shown', () => {
  it('names the wide filter for broadcast FM and the set filter for everything else', () => {
    const r = rig();
    // Broadcast FM: 200 kHz, whatever the narrow filter is set to
    expect(r.engine.receiveFilterHz('FM', 104.1e6, 15_000)).toBe(200_000);
    expect(r.engine.receiveFilterHz('FM', 88.1e6, 25_000)).toBe(200_000);
    // FM outside the broadcast band, and the other modes: as set
    expect(r.engine.receiveFilterHz('FM', 146.52e6, 15_000)).toBe(15_000);
    expect(r.engine.receiveFilterHz('AM', 104.1e6, 8000)).toBe(8000);
    expect(r.engine.receiveFilterHz('USB', 14.2e6, 2700)).toBe(2700);
    // Never wider than the channel path carries
    expect(r.engine.receiveFilterHz('AM', 104.1e6, 250_000)).toBe(220_000);
    // No filter set: the mode's own default
    expect(r.engine.receiveFilterHz('FM', 146.52e6, 0)).toBe(12_500);
  });
});

describe('SdrEngine audio', () => {
  const withAudio = () => {
    const audio: FakeAudio[] = [];
    const r = rig(true, async () => {
      const a = new FakeAudio();
      audio.push(a);

      return a;
    });

    return { r, audio };
  };
  const audioPorts = (r: { dspW: FakeWorker }): unknown[] => r.dspW.sent.filter((m) => (m as { type: string }).type === 'audio-port');

  it('opens the sound card on start and gives the DSP worker its port exactly once, also after a restart', async () => {
    const { r, audio } = withAudio();
    await r.run();
    await r.settle();
    expect(audio).toHaveLength(1);
    expect(audioPorts(r)).toEqual([{ type: 'audio-port', port: audio[0].workerPort }]);
    r.engine.follow(program(), 0);
    expect(vfoCommands(r).at(-1)?.vfo.enabled).toBe(true);
    expect(r.engine.audioRunning).toBe(true);
    r.engine.stop();
    r.ioW.emit({ type: 'stopped', continuity: io() });
    await r.run();
    await r.settle();
    expect(audio).toHaveLength(1);
    expect(audioPorts(r)).toHaveLength(1);
  });
  it('silences and restores the receiver with stopAudio and startAudio', async () => {
    const { r } = withAudio();
    await r.run();
    await r.settle();
    r.engine.follow(program(), 0);
    r.engine.stopAudio();
    expect(vfoCommands(r).at(-1)?.vfo.enabled).toBe(false);
    expect(r.engine.audioRunning).toBe(false);
    expect(r.engine.diagnostics().audioOn).toBe(false);
    await r.engine.startAudio();
    expect(vfoCommands(r).at(-1)?.vfo.enabled).toBe(true);
    expect(r.engine.audioRunning).toBe(true);
  });
  it('still runs, silently, when there is no sound card behind the engine', async () => {
    const r = rig();
    await r.run();
    r.engine.follow(program(), 0);
    expect(r.engine.state).toBe('running');
    expect(vfoCommands(r).at(-1)?.vfo.enabled).toBe(false);
    expect(r.engine.audioRunning).toBe(false);
    expect(r.engine.diagnostics().audio).toBeNull();
  });
  it('turns the program volume (0 to 10) into a squared gain, and does not repeat an unchanged one', async () => {
    const { r, audio } = withAudio();
    await r.run();
    await r.settle();
    const before = audio[0].volumes().length;
    r.engine.follow(program({ volume: 8 }), 0);
    expect(audio[0].volumes()).toHaveLength(before + 1);
    expect(audio[0].volumes().at(-1)).toBeCloseTo(0.64, 10);
    r.engine.follow(program({ volume: 8 }), 10);
    expect(audio[0].volumes()).toHaveLength(before + 1);
    r.engine.follow(program({ volume: 99 }), 20);
    expect(audio[0].volumes().at(-1)).toBe(1);
    r.engine.follow(program({ volume: -3 }), 30);
    expect(audio[0].volumes().at(-1)).toBe(0);
  });
  it('shows the audio statistics and the antenna-to-speaker latency worked out from the probe', async () => {
    const { r, audio } = withAudio();
    await r.run();
    await r.settle();
    expect(r.engine.diagnostics().audio).toBeNull();
    // Played at context frame 96480 = 2.01 s; the context time heard at performance time 1000 ms is 2.00 s,
    // so it is heard 10 ms after that: TIME_ORIGIN + 1010. It arrived at TIME_ORIGIN + 950: 60 ms on the host.
    // Add the block's own 20 ms: 80 ms. No DSP statistics yet, so no filter delay.
    const st = audioStats({ probe: { arrivedAtMs: TIME_ORIGIN_MS + 950, blockMs: 20, playedAtFrame: 96_480 } });
    audio[0].listener?.(st);
    const d = r.engine.diagnostics();
    expect(d.audio).toEqual(st);
    expect(d.latency?.hostMs).toBeCloseTo(60, 6);
    expect(d.latency?.antennaToSpeakerMs).toBeCloseTo(80, 6);
  });
  it('gives no latency until a probe has played', async () => {
    const { r, audio } = withAudio();
    await r.run();
    await r.settle();
    audio[0].listener?.(audioStats());
    expect(r.engine.diagnostics().audio?.underruns).toBe(0);
    expect(r.engine.diagnostics().latency).toBeNull();
  });
});

describe('SdrEngine stream breaks', () => {
  it('lists breaks in the order they arrive', async () => {
    const r = rig();
    await r.run();
    r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(1, { cause: 'start', positionKnown: true }) });
    r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(2) });
    r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(3, { cause: 'retune', positionKnown: true }) });
    expect(r.engine.diagnostics().discontinuities.map((d) => d.id)).toEqual([1, 2, 3]);
    expect(r.engine.diagnostics().discontinuitiesDropped).toBe(0);
  });
  it('hands each break to the waterfall once, without the start of the session', async () => {
    const r = rig();
    await r.run();
    r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(1, { cause: 'start', positionKnown: true }) });
    expect(r.engine.takeBreakMarks()).toEqual([]);
    r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(2, { earliestMs: 5000, latestMs: 5040 }) });
    r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(3, { cause: 'retune', positionKnown: true, earliestMs: 7000, latestMs: 7000 }) });
    expect(r.engine.takeBreakMarks()).toEqual([
      { cause: 'hardware-overrun', earliestMs: 5000, latestMs: 5040, positionKnown: false },
      { cause: 'retune', earliestMs: 7000, latestMs: 7000, positionKnown: true },
    ]);
    expect(r.engine.takeBreakMarks()).toEqual([]);
    expect(r.engine.diagnostics().discontinuities).toHaveLength(3);
  });
  it('keeps only the newest breaks and counts the ones dropped', async () => {
    const r = rig();
    await r.run();
    const extra = 3;
    for (let i = 1; i <= MAX_DISCONTINUITIES_KEPT + extra; i++) {
      r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(i) });
    }
    const d = r.engine.diagnostics();
    expect(d.discontinuities).toHaveLength(MAX_DISCONTINUITIES_KEPT);
    expect(d.discontinuities[0].id).toBe(extra + 1);
    expect(d.discontinuities.at(-1)?.id).toBe(MAX_DISCONTINUITIES_KEPT + extra);
    expect(d.discontinuitiesDropped).toBe(extra);
  });
  it('clears the list, the count and the pending marks when a new run starts', async () => {
    const r = rig();
    await r.run();
    r.ioW.emit({ type: 'discontinuity', discontinuity: breakAt(1) });
    r.engine.stop();
    r.ioW.emit({ type: 'stopped', continuity: io() });
    expect(r.engine.diagnostics().discontinuities).toHaveLength(1);
    await r.run();
    expect(r.engine.diagnostics().discontinuities).toEqual([]);
    expect(r.engine.diagnostics().discontinuitiesDropped).toBe(0);
    expect(r.engine.takeBreakMarks()).toEqual([]);
  });
});

describe('summariseContinuity loss classes', () => {
  const dsp = (indexGaps: number): DspStats =>
    ({ blocks: 600, lateBlocks: 0, msMean: 4, msMax: 20, fractionOfRealTime: 0.25, spectraPosted: 500, indexGaps }) as unknown as DspStats;
  const sum = (c: IoContinuity, d: DspStats | null = null) => summariseContinuity(c, d, 8e6, HACKRF_LOSS_OBSERVABILITY);

  it('finds no loss of any class in a clean run', () => {
    const s = sum(io({ deviceSentMinusHostBytes: 0 }));
    expect([s.applicationLoss, s.hardwareLoss, s.transportLoss]).toEqual([false, false, false]);
  });
  it('calls refused blocks, lost samples and unexplained index gaps application loss', () => {
    expect(sum(io({ blocksRefused: 1 })).applicationLoss).toBe(true);
    expect(sum(io({ applicationLostSamples: '262144' })).applicationLoss).toBe(true);
    expect(sum(io(), dsp(2)).applicationLoss).toBe(true);
    expect(sum(io(), dsp(0)).applicationLoss).toBe(false);
  });
  it('calls a device overrun hardware loss and not application loss', () => {
    const s = sum(io({ deviceOverrunEvents: 1, deviceLongestOverrunBytes: 3072 }));
    expect(s.hardwareLoss).toBe(true);
    expect(s.applicationLoss).toBe(false);
    expect(s.transportLoss).toBe(false);
  });
  it('calls failed or short transfers, and a byte mismatch of either sign, transport loss', () => {
    expect(sum(io({ transportFailures: 1 })).transportLoss).toBe(true);
    expect(sum(io({ shortTransfers: 1 })).transportLoss).toBe(true);
    expect(sum(io({ deviceSentMinusHostBytes: 512 })).transportLoss).toBe(true);
    expect(sum(io({ deviceSentMinusHostBytes: -512 })).transportLoss).toBe(true);
    expect(sum(io({ deviceSentMinusHostBytes: 0 })).transportLoss).toBe(false);
    expect(sum(io({ deviceSentMinusHostBytes: null })).transportLoss).toBe(false);
  });
  it('passes the break counts through', () => {
    const breaks = { ...NO_BREAKS, 'hardware-overrun': 2, retune: 1 };
    expect(sum(io({ breaks })).breaks).toEqual(breaks);
  });
});

describe('SdrEngine scene', () => {
  const sceneCommands = (r: { dspW: FakeWorker }): { type: 'scene'; scene: SceneSettings }[] =>
    r.dspW.sent.filter((m): m is { type: 'scene'; scene: SceneSettings } => (m as { type: string }).type === 'scene');
  const station: SceneTransmitter = { id: 'sim-fm-1', enabled: true, frequencyHz: 100.5e6, levelDbfs: -40, deviationHz: 30_000, toneHz: 1000 };

  it('starts with the radio alone and tells the DSP worker so once', async () => {
    const r = rig();
    await r.run();
    expect(r.engine.scene).toEqual({ hardwareEnabled: true, transmitters: [] });
    expect(sceneCommands(r)).toHaveLength(1);
    expect(sceneCommands(r)[0].scene).toEqual({ hardwareEnabled: true, transmitters: [] });
    expect(r.engine.diagnostics().scene).toEqual({ hardwareEnabled: true, transmitters: [] });
  });

  it('switches a contributor with one message to the DSP worker and none to the radio', async () => {
    const r = rig();
    await r.run();
    const radioCommands = r.ioW.commands().length;
    r.engine.setScene({ hardwareEnabled: true, transmitters: [station] });
    r.engine.setScene({ hardwareEnabled: true, transmitters: [station] });
    expect(sceneCommands(r)).toHaveLength(2);
    r.engine.setScene({ hardwareEnabled: false, transmitters: [station] });
    expect(sceneCommands(r)).toHaveLength(3);
    expect(sceneCommands(r).at(-1)?.scene).toEqual({ hardwareEnabled: false, transmitters: [station] });
    // The radio keeps streaming: nothing was said to its worker, and the engine never left the running state
    expect(r.ioW.commands()).toHaveLength(radioCommands);
    expect(r.engine.state).toBe('running');
  });

  it('keeps its own copy, so later changes to the caller object do nothing until set again', async () => {
    const r = rig();
    await r.run();
    const mine = { ...station };
    r.engine.setScene({ hardwareEnabled: true, transmitters: [mine] });
    mine.enabled = false;
    expect(r.engine.scene.transmitters[0].enabled).toBe(true);
  });

  it('remembers the scene set before the engine started and sends it when the DSP worker is ready', async () => {
    const r = rig();
    r.engine.setScene({ hardwareEnabled: true, transmitters: [station] });
    expect(sceneCommands(r)).toHaveLength(0);
    await r.run();
    expect(sceneCommands(r).at(-1)?.scene.transmitters).toEqual([station]);
  });

  describe('programme audio', () => {
    type AudioCmd = { type: 'scene-audio'; id: string; samples: Float32Array | null; audioRateHz?: number; label?: string };
    const audioCommands = (r: { dspW: FakeWorker }): AudioCmd[] => r.dspW.sent.filter((m): m is AudioCmd => (m as { type: string }).type === 'scene-audio');
    const clip = (): Float32Array => Float32Array.from({ length: 480 }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / 48_000));

    it('sends the samples once, apart from the scene, and names them in the scene settings', async () => {
      const r = rig();
      await r.run();
      r.engine.setScene({ hardwareEnabled: true, transmitters: [station] });
      r.engine.setSceneAudio('sim-fm-1', clip(), 48_000, 'tune');
      const sent = audioCommands(r).filter((c) => c.samples !== null);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ id: 'sim-fm-1', audioRateHz: 48_000, label: 'tune' });
      expect(sent[0].samples?.length).toBe(480);
      expect(sceneCommands(r).at(-1)?.scene.transmitters[0].audio).toEqual({ label: 'tune', seconds: 0.01 });
      // A later scene change from a caller that does not mention the audio keeps it, and does not send the samples again
      r.engine.setScene({ hardwareEnabled: true, transmitters: [{ ...station, enabled: false }] });
      expect(r.engine.scene.transmitters[0].audio).toEqual({ label: 'tune', seconds: 0.01 });
      expect(audioCommands(r).filter((c) => c.samples !== null)).toHaveLength(1);
    });

    it('holds the audio and sends it again to a restarted worker, and the removal as null', async () => {
      const r = rig();
      await r.run();
      r.engine.setScene({ hardwareEnabled: true, transmitters: [station] });
      r.engine.setSceneAudio('sim-fm-1', clip(), 48_000, 'tune');
      r.engine.stop();
      r.ioW.emit({ type: 'stopped', continuity: io() });
      const before = audioCommands(r).length;
      await r.run();
      const again = audioCommands(r).slice(before);
      expect(again).toHaveLength(1);
      expect(again[0].samples?.length).toBe(480);
      r.engine.setSceneAudio('sim-fm-1', null, 48_000, '');
      expect(audioCommands(r).at(-1)).toMatchObject({ id: 'sim-fm-1', samples: null });
      expect(r.engine.scene.transmitters[0].audio).toBeNull();
    });
  });
});

describe('squelch mapping and gate', () => {
  it('maps the slider as the prototype receiver does: 2 dB per step, 0 is off', () => {
    expect(squelchThresholdDb(0)).toBe(0);
    expect(squelchThresholdDb(-1)).toBe(0);
    expect(squelchThresholdDb(Number.NaN)).toBe(0);
    expect(squelchThresholdDb(1)).toBe(2);
    expect(squelchThresholdDb(10)).toBe(20);
  });

  it('scales the floor over the sampled band to the channel width', () => {
    // 12.5 kHz of an 8 MHz band: 10 log10(12.5e3 / 8e6) = -28.06 dB
    expect(channelNoiseDbfs(-35, 12_500, 8_000_000)).toBeCloseTo(-63.06, 1);
    expect(channelNoiseDbfs(-35, 8_000_000, 8_000_000)).toBeCloseTo(-35, 6);
  });

  it('opens at the threshold, holds inside the hysteresis band, and closes after the hang', () => {
    const g = new SquelchGate();
    expect(g.update(9, 10, 16)).toBe(false);
    expect(g.update(10, 10, 16)).toBe(true);
    expect(g.update(10 - SQUELCH_HYSTERESIS_DB + 0.1, 10, 16)).toBe(true);
    for (let t = 0; t < SQUELCH_HANG_MS * 4; t += 16) {
      expect(g.update(10 - SQUELCH_HYSTERESIS_DB + 0.1, 10, 16)).toBe(true);
    }
    let ms = 0;
    while (g.update(0, 10, 16)) {
      ms += 16;
      expect(ms).toBeLessThan(SQUELCH_HANG_MS + 32);
    }
    expect(ms).toBeGreaterThanOrEqual(SQUELCH_HANG_MS - 16);
    expect(g.open).toBe(false);
  });

  it('is always open with the threshold at zero, and ramps rather than steps', () => {
    const g = new SquelchGate();
    expect(g.update(Number.NEGATIVE_INFINITY, 0, 16)).toBe(true);
    const a = new Float32Array(100).fill(1);
    g.applyGain(a, 50_000);
    expect(a.every((v) => v === 1)).toBe(true);
    const c = new SquelchGate();
    c.update(0, 10, 16);
    const b = new Float32Array(500).fill(1);
    c.applyGain(b, 50_000);
    expect(b.every((v) => v === 0)).toBe(true);
    c.update(20, 10, 16);
    c.applyGain(b.fill(1), 50_000);
    expect(b[0]).toBeCloseTo(1 / 250, 6);
    expect(b[249]).toBeCloseTo(1, 6);
    expect(b[499]).toBe(1);
  });
});
