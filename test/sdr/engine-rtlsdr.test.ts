import { type EngineDeps, SdrEngine } from '@app/sdr/engine/engine-client';
import { type DspEvent, type IoCommand, type IoEvent, NO_BREAKS } from '@app/sdr/engine/protocol';
import { describe, expect, it } from 'vitest';

class FakeWorker {
  sent: unknown[] = [];
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  postMessage(m: unknown): void {
    this.sent.push(m);
  }
  terminate(): void {}
  emit(data: IoEvent | DspEvent): void {
    this.onmessage?.({ data } as MessageEvent);
  }
  commands(): IoCommand[] {
    return this.sent.filter((m): m is IoCommand => (m as IoCommand).type !== 'attach');
  }
}

const programme = { samples: new Float32Array(480), audioRateHz: 48_000 };

function rig() {
  const ioW = new FakeWorker();
  const dspW = new FakeWorker();
  const deps: EngineDeps = {
    createIoWorker: () => ioW,
    createDspWorker: () => dspW,
    wasmBaseUrl: 'http://x/sdr/',
    now: () => 0,
  };
  const engine = new SdrEngine(deps);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };
  const run = async (over = {}): Promise<void> => {
    const p = engine.startSimulated(7, programme, { centerFrequencyHz: 100e6, ...over });
    await settle();
    dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await settle();
  };

  return { engine, ioW, dspW, run, settle };
}

describe('SdrEngine with the simulated USB SDR', () => {
  it('starts at its defaults: 2 MS/s and 8.7 dB gain', async () => {
    const r = rig();
    await r.run();
    expect(r.ioW.commands().at(-1)).toMatchObject({ type: 'start', config: { source: 'rtlsdr', sampleRateHz: 2_000_000, tunerGainDb: 8.7 } });
  });
  it('moves an impossible sample rate to a valid one', async () => {
    const r = rig();
    await r.run({ sampleRateHz: 8e6 });
    expect(r.engine.config.sampleRateHz).toBe(3_200_000);
  });
  it('sends gain as one tuner value or auto, never a LNA and VGA pair', async () => {
    const r = rig();
    await r.run();
    r.ioW.emit({ type: 'started', info: { label: 'x', sampleRateHz: 2_048_000, centerFrequencyHz: 100e6 } });
    r.engine.setTunerGain(29.7);
    r.engine.setTunerGain('auto');
    expect(r.ioW.commands().filter((c) => c.type === 'tuner-gain')).toEqual([
      { type: 'tuner-gain', tunerGainDb: 29.7 },
      { type: 'tuner-gain', tunerGainDb: 'auto' },
    ]);
  });
  it('keeps the centre inside what the tuner can reach', async () => {
    const r = rig();
    const p = r.engine.startSimulated(7, programme, { centerFrequencyHz: 5e6 }, { centerHz: 5e6, spanHz: 1e6 });
    await r.settle();
    r.dspW.emit({ type: 'ready', variant: 'wasm' });
    await p;
    await r.settle();
    expect(r.engine.config.centerFrequencyHz).toBeGreaterThanOrEqual(24e6);
  });
  it('claims no more than "no loss seen", because the source has no counters', async () => {
    const r = rig();
    await r.run();
    r.ioW.emit({ type: 'started', info: { label: 'x', sampleRateHz: 2_048_000, centerFrequencyHz: 100e6 } });
    r.ioW.emit({
      type: 'status',
      continuity: {
        samplesDelivered: '20480000',
        applicationLostSamples: '0',
        blocksSent: 80,
        blocksRefused: 0,
        maxBlocksWaiting: 1,
        elapsedMs: 10_000,
        samplesSinceFirst: 20_480_000,
        breaks: { ...NO_BREAKS },
      },
    });
    const c = r.engine.diagnostics().continuity;
    expect(c?.verdict).toBe('no-loss-detected');
  });
  it('a wideband start after a USB SDR run goes back to 8 MS/s', async () => {
    const r = rig();
    await r.run();
    r.ioW.emit({ type: 'failed', message: 'Unable to claim interface.', continuity: null });
    expect(r.engine.state).toBe('error');
    await r.engine.startSimulated(7, programme, {}, undefined, true, undefined, 'hackrf');
    expect(r.engine.config.sampleRateHz).toBe(8_000_000);
    expect(r.engine.config.tunerGainDb).toBeUndefined();
    expect(r.engine.radioKind).toBe('hackrf');
  });
});

describe('SdrEngine with the simulated RTL-SDR Blog V3', () => {
  const runSim = async (r: ReturnType<typeof rig>): Promise<void> => {
    const p = r.engine.startSimulated(7, programme, { centerFrequencyHz: 98e6 });
    await r.settle();
    r.dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await r.settle();
  };

  it('starts as an RTL-SDR at its defaults with the programme sent first', async () => {
    const r = rig();
    await runSim(r);
    const cmds = r.ioW.commands();
    const sim = cmds.findIndex((c) => c.type === 'sim-programme');
    const start = cmds.findIndex((c) => c.type === 'start');
    expect(sim).toBeGreaterThanOrEqual(0);
    expect(sim).toBeLessThan(start);
    expect(cmds[start]).toMatchObject({ config: { source: 'rtlsdr', simulated: { seed: 7 }, sampleRateHz: 2_000_000, tunerGainDb: 8.7 } });
    expect(r.engine.simulated).toBe(true);
    expect(r.engine.radioKind).toBe('rtlsdr');
  });

  it('sends the programme once per worker, and the test signal is no longer simulated', async () => {
    const r = rig();
    await runSim(r);
    r.ioW.emit({ type: 'started', info: { label: 'Simulated RTL-SDR Blog V3', sampleRateHz: 2e6, centerFrequencyHz: 98e6 } });
    r.engine.stop();
    r.ioW.emit({ type: 'stopped', continuity: null as never });
    await r.settle();
    await r.engine.startSimulated(7, programme);
    await r.settle();
    expect(r.ioW.commands().filter((c) => c.type === 'sim-programme')).toHaveLength(1);
    r.engine.stop();
    r.ioW.emit({ type: 'stopped', continuity: null as never });
    await r.settle();
    await r.engine.start('test-signal');
    await r.settle();
    const starts = r.ioW.commands().filter((c) => c.type === 'start');
    expect(starts[starts.length - 1]).toMatchObject({ config: { source: 'test-signal' } });
    expect((starts[starts.length - 1] as Extract<IoCommand, { type: 'start' }>).config.simulated).toBeUndefined();
    expect(r.engine.simulated).toBe(false);
  });

  it("measures a mission's channel with the sound off, and the sandbox's only for its audio", async () => {
    const r = rig();
    const settings = { tunedHz: 146.55e6, mode: 'FM', filterHz: 15_000, view: { centerHz: 146.55e6, spanHz: 1e5 }, volume: 5, squelch: 0 };
    await runSim(r);
    r.engine.follow(settings, 0);
    expect(r.engine.diagnostics().vfo).toMatchObject({ enabled: false });
    r.engine.dispose();

    const m = rig();
    const p = m.engine.startSimulated(7, programme, { centerFrequencyHz: 146.3e6 }, undefined, false, { stations: [] });
    await m.settle();
    m.dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    m.engine.follow(settings, 0);
    expect(m.engine.diagnostics().vfo).toMatchObject({ enabled: true, muted: true });
    m.engine.stopAudio();
    expect(m.engine.diagnostics().vfo).toMatchObject({ enabled: true, muted: true });
  });

  it('reports an error when the simulated radio fails', async () => {
    const r = rig();
    await runSim(r);
    r.ioW.emit({ type: 'started', info: { label: 'Simulated RTL-SDR Blog V3', sampleRateHz: 2e6, centerFrequencyHz: 98e6 } });
    r.ioW.emit({ type: 'failed', message: 'boom', continuity: null });
    expect(r.engine.state).toBe('error');
  });
});
