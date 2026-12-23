import { type EngineDeps, type RadioPick, SdrEngine } from '@app/sdr/engine/engine-client';
import type { DspEvent, IoCommand, IoEvent } from '@app/sdr/engine/protocol';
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

const TUNER_3: RadioPick = { kind: 'rtlsdr', serialNumber: '003', productName: 'KerberosSDR', label: 'KerberosSDR tuner 3' };

function rig(pick: RadioPick | null) {
  const ioW = new FakeWorker();
  const dspW = new FakeWorker();
  let requested = 0;
  let hackrfAsked = 0;
  const deps: EngineDeps = {
    createIoWorker: () => ioW,
    createDspWorker: () => dspW,
    wasmBaseUrl: 'http://x/sdr/',
    requestHackrf: async () => {
      hackrfAsked++;

      return true;
    },
    requestRadio: async () => {
      requested++;

      return pick;
    },
    now: () => 0,
  };
  const engine = new SdrEngine(deps);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };
  const run = async (over = {}): Promise<void> => {
    const p = engine.startRadio({ centerFrequencyHz: 100e6, ...over });
    await settle();
    dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await settle();
  };

  return { engine, ioW, dspW, run, settle, asked: () => ({ requested, hackrfAsked }) };
}

describe('SdrEngine with an RTL-SDR family radio', () => {
  it('does nothing when the chooser is closed', async () => {
    const r = rig(null);
    await r.engine.startRadio();
    expect(r.engine.state).toBe('idle');
    expect(r.ioW.sent).toEqual([]);
  });
  it('starts the picked tuner at the RTL defaults: 2 MS/s, 8.7 dB gain, that serial', async () => {
    const r = rig(TUNER_3);
    await r.run();
    expect(r.ioW.commands()).toEqual([
      expect.objectContaining({ type: 'start', config: expect.objectContaining({ source: 'rtlsdr', sampleRateHz: 2_000_000, tunerGainDb: 8.7, deviceSerial: '003' }) }),
    ]);
    expect(r.asked()).toEqual({ requested: 1, hackrfAsked: 0 });
    expect(r.engine.pickedRadio?.label).toBe('KerberosSDR tuner 3');
    expect(r.engine.radioKind).toBe('rtlsdr');
    r.ioW.emit({ type: 'started', info: { label: 'KerberosSDR tuner 3', sampleRateHz: 2_048_000, centerFrequencyHz: 100e6 } });
    expect(r.engine.state).toBe('running');
    expect(r.engine.diagnostics().info?.label).toBe('KerberosSDR tuner 3');
  });
  it('moves an impossible sample rate to a valid one', async () => {
    const r = rig(TUNER_3);
    await r.run({ sampleRateHz: 8e6 });
    expect(r.engine.config.sampleRateHz).toBe(3_200_000);
  });
  it('sends gain as one tuner value or auto, never a LNA and VGA pair', async () => {
    const r = rig(TUNER_3);
    await r.run();
    r.ioW.emit({ type: 'started', info: { label: 'x', sampleRateHz: 2_048_000, centerFrequencyHz: 100e6 } });
    r.engine.setTunerGain(29.7);
    r.engine.setTunerGain('auto');
    expect(r.ioW.commands().slice(1)).toEqual([
      { type: 'tuner-gain', tunerGainDb: 29.7 },
      { type: 'tuner-gain', tunerGainDb: 'auto' },
    ]);
  });
  it('keeps the centre inside what the tuner can reach', async () => {
    const r = rig(TUNER_3);
    const p = r.engine.startRadio({ centerFrequencyHz: 5e6 }, { centerHz: 5e6, spanHz: 1e6 });
    await r.settle();
    r.dspW.emit({ type: 'ready', variant: 'wasm' });
    await p;
    await r.settle();
    expect(r.engine.config.centerFrequencyHz).toBeGreaterThanOrEqual(24e6);
  });
  it('waits for the same tuner to come back after an unplug', async () => {
    const r = rig(TUNER_3);
    await r.run();
    r.ioW.emit({ type: 'started', info: { label: 'x', sampleRateHz: 2_048_000, centerFrequencyHz: 100e6 } });
    r.ioW.emit({ type: 'failed', message: 'The device was disconnected.', deviceGone: true, continuity: null });
    expect(r.engine.state).toBe('lost');
    r.engine.stop();
    expect(r.engine.state).toBe('idle');
  });
  it('reports no radio-side loss counters for an RTL-SDR', async () => {
    const r = rig(TUNER_3);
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
        transfers: 80,
        transportFailures: 0,
        shortTransfers: 0,
        countersSupported: null,
        deviceOverrunEvents: null,
        deviceLongestOverrunBytes: null,
        deviceSentMinusHostBytes: null,
        deviceError: null,
        counterReadFailures: 0,
        breaks: { start: 0, 'hardware-overrun': 0, 'application-loss': 0, transport: 0, retune: 0, 'rate-change': 0, disconnect: 0, 'source-stall': 0 },
      },
    });
    const c = r.engine.diagnostics().continuity;
    expect(c?.verdict).toBe('no-loss-detected');
  });
  it('a HackRF start after an RTL-SDR run goes back to 8 MS/s and no serial', async () => {
    const r = rig(TUNER_3);
    await r.run();
    r.ioW.emit({ type: 'failed', message: 'Unable to claim interface.', deviceGone: false, continuity: null });
    expect(r.engine.state).toBe('error');
    await r.engine.start('hackrf');
    expect(r.engine.config.sampleRateHz).toBe(8_000_000);
    expect(r.engine.config.deviceSerial).toBeUndefined();
    expect(r.engine.radioKind).toBe('hackrf');
  });
});

describe('SdrEngine with the simulated RTL-SDR Blog V3', () => {
  const programme = { samples: new Float32Array(480), audioRateHz: 48_000 };
  const runSim = async (r: ReturnType<typeof rig>): Promise<void> => {
    const p = r.engine.startSimulated(7, programme, { centerFrequencyHz: 98e6 });
    await r.settle();
    r.dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await r.settle();
  };

  it('starts as an RTL-SDR at its defaults with the programme sent first, and asks for no radio', async () => {
    const r = rig(TUNER_3);
    await runSim(r);
    const cmds = r.ioW.commands();
    const sim = cmds.findIndex((c) => c.type === 'sim-programme');
    const start = cmds.findIndex((c) => c.type === 'start');
    expect(sim).toBeGreaterThanOrEqual(0);
    expect(sim).toBeLessThan(start);
    expect(cmds[start]).toMatchObject({ config: { source: 'rtlsdr', simulated: { seed: 7 }, sampleRateHz: 2_000_000, tunerGainDb: 8.7 } });
    expect(r.asked()).toEqual({ requested: 0, hackrfAsked: 0 });
    expect(r.engine.simulated).toBe(true);
    expect(r.engine.radioKind).toBe('rtlsdr');
  });

  it('sends the programme once per worker, and a real radio start is no longer simulated', async () => {
    const r = rig(TUNER_3);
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
    await r.run();
    const starts = r.ioW.commands().filter((c) => c.type === 'start');
    expect(starts[starts.length - 1]).toMatchObject({ config: { source: 'rtlsdr', deviceSerial: '003' } });
    expect((starts[starts.length - 1] as Extract<IoCommand, { type: 'start' }>).config.simulated).toBeUndefined();
    expect(r.engine.simulated).toBe(false);
  });

  it("measures a mission's channel with the sound off, and the sandbox's only for its audio", async () => {
    const r = rig(null);
    const settings = { tunedHz: 146.55e6, mode: 'FM', filterHz: 15_000, view: { centerHz: 146.55e6, spanHz: 1e5 }, volume: 5, squelch: 0 };
    await runSim(r);
    r.engine.follow(settings, 0);
    expect(r.engine.diagnostics().vfo).toMatchObject({ enabled: false });
    r.engine.dispose();

    const m = rig(null);
    const p = m.engine.startSimulated(7, programme, { centerFrequencyHz: 146.3e6 }, undefined, false, { stations: [] });
    await m.settle();
    m.dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    m.engine.follow(settings, 0);
    expect(m.engine.diagnostics().vfo).toMatchObject({ enabled: true, muted: true });
    m.engine.stopAudio();
    expect(m.engine.diagnostics().vfo).toMatchObject({ enabled: true, muted: true });
  });

  it('does not wait for a USB device to come back when the simulated radio fails', async () => {
    const r = rig(TUNER_3);
    await runSim(r);
    r.ioW.emit({ type: 'started', info: { label: 'Simulated RTL-SDR Blog V3', sampleRateHz: 2e6, centerFrequencyHz: 98e6 } });
    r.ioW.emit({ type: 'failed', message: 'boom', deviceGone: false, continuity: null });
    expect(r.engine.state).toBe('error');
  });
});
