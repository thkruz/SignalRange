/**
 * @file gains - the two receive gains: snapping, the engine command, and what the I/O worker sets on the simulated receiver.
 * Receive only: no command for the RF amplifier, antenna power or transmit exists.
 */
import { type EngineDeps, SdrEngine } from '@app/sdr/engine/engine-client';
import { DEFAULT_RECEIVE_GAINS, LNA_GAIN, snapGain, snapGains, VGA_GAIN } from '@app/sdr/engine/gains';
import { clampRxCentreHz, type IoCommand, type IoContinuity, type IoEvent, NO_BREAKS, RX_CENTRE_MAX_HZ, RX_CENTRE_MIN_HZ } from '@app/sdr/engine/protocol';
import type { SimulatedHackrfSource } from '@app/sdr/engine/sim/simulated-hackrf';
import { afterEach, describe, expect, it, vi } from 'vitest';

const HOSTILE: unknown[] = [
  Number.NaN,
  -1,
  -1000,
  1e9,
  -1e9,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  7,
  9,
  12.5,
  41,
  63,
  '16',
  'loud',
  null,
  undefined,
  {},
  [],
  true,
  0.4,
  -0.4,
];

describe('snapGain', () => {
  it('keeps legal values', () => {
    for (let v = 0; v <= 40; v += 8) {
      expect(snapGain(v, LNA_GAIN, 16)).toBe(v);
    }
    for (let v = 0; v <= 62; v += 2) {
      expect(snapGain(v, VGA_GAIN, 16)).toBe(v);
    }
  });
  it('clamps to the range', () => {
    expect(snapGain(-5, LNA_GAIN, 16)).toBe(0);
    expect(snapGain(100, LNA_GAIN, 16)).toBe(40);
    expect(snapGain(1e9, VGA_GAIN, 16)).toBe(62);
    expect(snapGain(Number.NEGATIVE_INFINITY, VGA_GAIN, 16)).toBe(0);
    expect(snapGain(Number.POSITIVE_INFINITY, VGA_GAIN, 16)).toBe(62);
  });
  it('snaps to the nearest step, halves up', () => {
    expect(snapGain(11, LNA_GAIN, 16)).toBe(8);
    expect(snapGain(12, LNA_GAIN, 16)).toBe(16);
    expect(snapGain(37, VGA_GAIN, 16)).toBe(38);
    expect(snapGain(61.2, VGA_GAIN, 16)).toBe(62);
  });
  it('uses the fallback (itself snapped) for anything that is not a number', () => {
    for (const bad of [Number.NaN, '16', 'x', null, undefined, {}, [], true]) {
      expect(snapGain(bad, LNA_GAIN, 24)).toBe(24);
      expect(snapGain(bad, LNA_GAIN, 25)).toBe(24);
      expect(snapGain(bad, LNA_GAIN, Number.NaN)).toBe(0);
    }
  });
  it('always returns a legal value for hostile input', () => {
    for (const v of HOSTILE) {
      const l = snapGain(v, LNA_GAIN, 16);
      const g = snapGain(v, VGA_GAIN, 16);
      expect(l % 8).toBe(0);
      expect(l).toBeGreaterThanOrEqual(0);
      expect(l).toBeLessThanOrEqual(40);
      expect(g % 2).toBe(0);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(62);
    }
  });
  it('snapGains keeps the other half when one is missing', () => {
    expect(snapGains({ lnaDb: 24 }, { lnaDb: 8, vgaDb: 30 })).toEqual({ lnaDb: 24, vgaDb: 30 });
    expect(snapGains(null)).toEqual(DEFAULT_RECEIVE_GAINS);
  });
});

// ---- the engine ------------------------------------------------------------------------------------------------------
class FakeWorker {
  sent: unknown[] = [];
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  postMessage(m: unknown): void {
    this.sent.push(m);
  }
  terminate(): void {}
  emit(data: IoEvent | { type: 'ready'; variant: string }): void {
    this.onmessage?.({ data } as MessageEvent);
  }
  commands(): IoCommand[] {
    return this.sent.filter((m): m is IoCommand => (m as IoCommand).type !== 'attach');
  }
}

const PROGRAMME = { samples: new Float32Array(480), audioRateHz: 48_000 };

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
  const run = async (source: 'hackrf' | 'test-signal' = 'hackrf'): Promise<void> => {
    const over = { centerFrequencyHz: 100e6 };
    const p = source === 'hackrf' ? engine.startSimulated(1, PROGRAMME, over, undefined, true, undefined, 'hackrf') : engine.start(source, over);
    await settle();
    dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await settle();
    ioW.emit({ type: 'started', info: { label: 'HackRF One', sampleRateHz: 8e6, centerFrequencyHz: 100e6 } });
  };

  return { engine, ioW, run, settle };
}
const gainCommands = (w: FakeWorker) => w.commands().filter((c) => c.type === 'gain');

const IO_BASE: IoContinuity = {
  samplesDelivered: '80000000',
  applicationLostSamples: '0',
  blocksSent: 610,
  blocksRefused: 0,
  maxBlocksWaiting: 1,
  elapsedMs: 10_000,
  samplesSinceFirst: 80_000_000,
  breaks: { ...NO_BREAKS },
};

describe('SdrEngine.setGains', () => {
  it('sends one gain command per change while running, with legal values, and never restarts the stream', async () => {
    const r = rig();
    await r.run();
    const starts = r.ioW.commands().filter((c) => c.type === 'start').length;
    const first = r.engine.setGains({ lnaDb: 22, vgaDb: 41 });
    expect(first).toEqual({ lnaDb: 24, vgaDb: 42 });
    expect(gainCommands(r.ioW)).toEqual([{ type: 'gain', lnaGainDb: 24, vgaGainDb: 42 }]);
    r.engine.setGains({ lnaDb: 24, vgaDb: 42 });
    expect(gainCommands(r.ioW)).toHaveLength(1);
    r.engine.setGains({ vgaDb: 10 });
    expect(gainCommands(r.ioW).at(-1)).toEqual({ type: 'gain', lnaGainDb: 24, vgaGainDb: 10 });
    expect(r.ioW.commands().filter((c) => c.type === 'start')).toHaveLength(starts);
    expect(r.ioW.commands().some((c) => c.type === 'stop')).toBe(false);
    expect(r.engine.state).toBe('running');
  });

  it('only ever puts clamped legal values in a command, whatever it is given', async () => {
    const r = rig();
    await r.run();
    for (const a of HOSTILE) {
      for (const b of HOSTILE) {
        r.engine.setGains({ lnaDb: a, vgaDb: b });
      }
    }
    expect(gainCommands(r.ioW).length).toBeGreaterThan(0);
    for (const c of r.ioW.commands()) {
      if (c.type === 'gain') {
        expect(Object.keys(c).sort()).toEqual(['lnaGainDb', 'type', 'vgaGainDb']);
        expect(c.lnaGainDb % 8).toBe(0);
        expect(c.lnaGainDb).toBeGreaterThanOrEqual(0);
        expect(c.lnaGainDb).toBeLessThanOrEqual(40);
        expect(c.vgaGainDb % 2).toBe(0);
        expect(c.vgaGainDb).toBeGreaterThanOrEqual(0);
        expect(c.vgaGainDb).toBeLessThanOrEqual(62);
      }
      // No command or field of any kind for the amplifier, antenna power or transmit
      expect(JSON.stringify(c)).not.toMatch(/\bamp|bias|antenna|\btx|transmit/iu);
    }
  });

  it('remembers the gains across stop and start, and starts the radio with them', async () => {
    const r = rig();
    await r.run();
    r.engine.setGains({ lnaDb: 32, vgaDb: 50 });
    r.engine.stop();
    r.ioW.emit({ type: 'stopped', continuity: null as never });
    await r.settle();
    await r.run();
    const starts = r.ioW.commands().filter((c): c is Extract<IoCommand, { type: 'start' }> => c.type === 'start');
    expect(starts.at(-1)?.config.lnaGainDb).toBe(32);
    expect(starts.at(-1)?.config.vgaGainDb).toBe(50);
    expect(r.engine.diagnostics().gains).toEqual({ lnaDb: 32, vgaDb: 50 });
  });

  it('sets gains before the first start, sends nothing then, and starts with them', async () => {
    const r = rig();
    r.engine.setGains({ lnaDb: 0, vgaDb: 0 });
    expect(gainCommands(r.ioW)).toHaveLength(0);
    await r.run();
    const start = r.ioW.commands().find((c): c is Extract<IoCommand, { type: 'start' }> => c.type === 'start');
    expect(start?.config.lnaGainDb).toBe(0);
    expect(start?.config.vgaGainDb).toBe(0);
  });

  it('sends nothing to the worker for the test signal', async () => {
    const r = rig();
    await r.run('test-signal');
    r.engine.setGains({ lnaDb: 8, vgaDb: 8 });
    expect(gainCommands(r.ioW)).toHaveLength(0);
    expect(r.engine.gains).toEqual({ lnaDb: 8, vgaDb: 8 });
  });

  it('reports the overload fraction from the latest status report', async () => {
    const r = rig();
    await r.run();
    expect(r.engine.diagnostics().fullScaleFraction).toBeNull();
    r.ioW.emit({ type: 'status', continuity: { ...IO_BASE, fullScaleFraction: 0.02 } });
    expect(r.engine.diagnostics().fullScaleFraction).toBe(0.02);
  });
});

// ---- the I/O worker's own handlers, fed hostile messages ---------------------------------------------------------------
describe('the I/O worker under hostile start, gain and retune messages', () => {
  const START = {
    source: 'hackrf',
    sampleRateHz: 8e6,
    centerFrequencyHz: 100e6,
    lnaGainDb: 16,
    vgaGainDb: 16,
    transferBytes: 512,
    simulated: { seed: 1, scene: { stations: [], ambient: false } },
  };

  /** Loads the worker module and sends it commands the way the page does. `gains` lists what reaches the receiver. */
  async function workerRig(): Promise<{ gains: { lnaGainDb?: number; vgaGainDb?: number }[]; events: IoEvent[]; send: (m: IoCommand) => void; stopped: () => Promise<void> }> {
    const gains: { lnaGainDb?: number; vgaGainDb?: number }[] = [];
    const events: IoEvent[] = [];
    vi.spyOn(self, 'postMessage').mockImplementation(((m: IoEvent) => {
      events.push(m);
    }) as never);
    vi.resetModules();
    const sim = await import('@app/sdr/engine/sim/simulated-hackrf');
    const real = sim.SimulatedHackrfSource.prototype.setGain;
    vi.spyOn(sim.SimulatedHackrfSource.prototype, 'setGain').mockImplementation(function (this: SimulatedHackrfSource, g) {
      gains.push(g);

      return real.call(this, g);
    });
    await import('@app/sdr/engine/io.worker');
    const handler = (self as unknown as { onmessage: (e: { data: IoCommand }) => void }).onmessage;
    handler({ data: { type: 'sim-programme', ...PROGRAMME } });

    return {
      gains,
      events,
      send: (m) => handler({ data: m }),
      stopped: async () => {
        for (let i = 0; i < 400 && !events.some((e) => e.type === 'stopped'); i++) {
          await new Promise((r) => setTimeout(r, 5));
        }
      },
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps every gain legal, whatever the page sends', async () => {
    const w = await workerRig();
    w.send({ type: 'start', config: { ...START, lnaGainDb: Number.NaN, vgaGainDb: 1e9 } as never });
    for (const a of HOSTILE) {
      for (const b of [HOSTILE[0], HOSTILE[1], HOSTILE[3], 'x']) {
        w.send({ type: 'gain', lnaGainDb: a as number, vgaGainDb: b as number });
      }
    }
    w.send({ type: 'stop' });
    await w.stopped();
    expect(w.events.some((e) => e.type === 'failed')).toBe(false);
    expect(w.gains).toHaveLength(HOSTILE.length * 4);
    for (const g of w.gains) {
      expect(snapGain(g.lnaGainDb, LNA_GAIN, Number.NaN)).toBe(g.lnaGainDb);
      expect(snapGain(g.vgaGainDb, VGA_GAIN, Number.NaN)).toBe(g.vgaGainDb);
    }
  });

  it('holds a retune and a start below 1 MHz or above 6 GHz to the radio range instead of ending the session', async () => {
    const w = await workerRig();
    w.send({ type: 'start', config: { ...START, centerFrequencyHz: 100 } as never });
    w.send({ type: 'retune', centerFrequencyHz: 7e9 });
    w.send({ type: 'retune', centerFrequencyHz: Number.NaN });
    w.send({ type: 'retune', centerFrequencyHz: 146e6 });
    w.send({ type: 'stop' });
    await w.stopped();
    expect(w.events.some((e) => e.type === 'failed')).toBe(false);
    const retuned = w.events.flatMap((e) => (e.type === 'retuned' ? [e.centerFrequencyHz] : []));
    expect(retuned).toEqual([6e9, 1e6, 146e6]);
    expect(w.events.find((e) => e.type === 'started')).toMatchObject({ info: { centerFrequencyHz: 1e6 } });
  });
});

describe('clampRxCentreHz', () => {
  it('holds a centre to the radio range, and a number that is not one to the bottom of it', () => {
    expect(clampRxCentreHz(146e6)).toBe(146e6);
    expect(clampRxCentreHz(0)).toBe(RX_CENTRE_MIN_HZ);
    expect(clampRxCentreHz(-5)).toBe(RX_CENTRE_MIN_HZ);
    expect(clampRxCentreHz(Number.NaN)).toBe(RX_CENTRE_MIN_HZ);
    expect(clampRxCentreHz(7e9)).toBe(RX_CENTRE_MAX_HZ);
    expect(clampRxCentreHz(Number.POSITIVE_INFINITY)).toBe(RX_CENTRE_MAX_HZ);
  });
});
