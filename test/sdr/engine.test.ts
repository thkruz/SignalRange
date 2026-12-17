import { type EngineDeps, SdrEngine } from '@app/sdr/engine/engine-client';
import { chooseCentre, HACKRF_LOSS_OBSERVABILITY, mapSpectrum, summariseContinuity, testSignalBlock, testSignalTones } from '@app/sdr/engine/engine-math';
import type { DspEvent, IoCommand, IoContinuity, IoEvent } from '@app/sdr/engine/protocol';
import { SPECTRUM_FFT } from '@app/sdr/engine/protocol';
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
  discontinuities: 0,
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
    expect(Math.max(...b)).toBeLessThan(64);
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

function rig(allow = true) {
  const ioW = new FakeWorker();
  const dspW = new FakeWorker();
  let clock = 0;
  const deps: EngineDeps = {
    createIoWorker: () => ioW,
    createDspWorker: () => dspW,
    wasmBaseUrl: 'http://x/sdr/',
    requestHackrf: async () => allow,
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
