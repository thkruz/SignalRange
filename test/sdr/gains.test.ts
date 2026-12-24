/**
 * @file gains - the two receive gains: snapping, the engine command, and the USB requests the radio driver can issue.
 * Receive only: the RF amplifier request is only ever "off", antenna power and transmit requests never exist.
 */
import { type EngineDeps, SdrEngine } from '@app/sdr/engine/engine-client';
import { DEFAULT_RECEIVE_GAINS, LNA_GAIN, snapGain, snapGains, VGA_GAIN } from '@app/sdr/engine/gains';
import { clampRxCentreHz, type IoCommand, type IoContinuity, type IoEvent, NO_BREAKS, RX_CENTRE_MAX_HZ, RX_CENTRE_MIN_HZ } from '@app/sdr/engine/protocol';
import { HackrfWebusbSource, type UsbControlSetup, type UsbDeviceLike } from '@rftk/iq-hackrf';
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

// ---- the driver, against a fake radio that records every control request ----------------------------------------------
interface Ctl {
  dir: 'out' | 'in';
  request: number;
  value: number;
  index: number;
}
class FakeRadio implements UsbDeviceLike {
  vendorId = 0x1d50;
  productId = 0x6089;
  productName = 'HackRF One';
  serialNumber = '0000abcd';
  // USB API 1.08, the first firmware interface with the antenna power option
  deviceVersionMajor = 1;
  deviceVersionMinor = 0;
  deviceVersionSubminor = 8;
  /** Mode the firmware runs: 0 idle, 2 receive, 3 and up transmit */
  private activeMode = 0;
  configuration: unknown = null;
  opened = false;
  ctl: Ctl[] = [];
  private cancels: Array<(e: Error) => void> = [];
  async open(): Promise<void> {
    this.opened = true;
  }
  async close(): Promise<void> {
    this.opened = false;
  }
  async selectConfiguration(): Promise<void> {}
  async claimInterface(): Promise<void> {}
  async releaseInterface(): Promise<void> {
    for (const c of this.cancels.splice(0)) {
      c(new Error('cancelled'));
    }
  }
  async controlTransferOut(s: UsbControlSetup, data?: BufferSource): Promise<{ status: string; bytesWritten?: number }> {
    this.ctl.push({ dir: 'out', request: s.request, value: s.value, index: s.index });
    if (s.request === 1) {
      this.activeMode = s.value === 0 ? 0 : s.value + 1;
    }

    return { status: 'ok', bytesWritten: data ? (data as ArrayBuffer).byteLength : 0 };
  }
  async controlTransferIn(s: UsbControlSetup): Promise<{ status: string; data?: DataView | undefined }> {
    this.ctl.push({ dir: 'in', request: s.request, value: s.value, index: s.index });
    if (s.request === 14) {
      return { status: 'ok', data: new DataView(Uint8Array.of(2).buffer) };
    }
    if (s.request === 41) {
      const state = new DataView(new ArrayBuffer(40));
      state.setUint32(4, this.activeMode, true);

      return { status: 'ok', data: state };
    }
    if (s.request === 15) {
      return { status: 'ok', data: new DataView(new TextEncoder().encode('2024.02.1\0').buffer) };
    }

    return { status: 'ok', data: new DataView(Uint8Array.of(1).buffer) };
  }
  async transferIn(): Promise<{ status: string; data?: DataView | undefined }> {
    return new Promise((_r, reject) => {
      this.cancels.push(reject);
    });
  }
}
const sink = () => ({
  pressure: 'ok' as const,
  whenReady: async () => {},
  fail: () => {},
  push: (f: { count: number }) => ({ accepted: f.count, droppedSamples: 0n }),
});

const REQ_MODE = 1;
const REQ_AMP = 17;
const REQ_LNA = 19;
const REQ_VGA = 20;
/** Requests the driver may use while a radio is held; nothing here transmits and nothing switches antenna power on. */
const RECEIVE_REQUESTS = new Set([1, 6, 7, 14, 15, 16, 17, 19, 20, 23, 41, 48]);
/** libhackrf: 23 antenna enable (bias tee; value 0 = off), 48 antenna power option, 21 TX VGA gain, 1 with value 2 is transmit mode. */
const REQ_ANTENNA_ENABLE = 23;
const REQ_TX_VGA = 21;
const REQ_ANTENNA_OPTION = 48;
/** Writes "clear" for off, receive and transmit; no field of it can switch antenna power on. */
const ANTENNA_OPTION_ALL_CLEAR = 0x1b6;

/** Antenna power may only ever be commanded off. */
function expectAntennaPowerOff(c: Ctl): void {
  if (c.request === REQ_ANTENNA_ENABLE) {
    expect(c).toMatchObject({ dir: 'out', value: 0 });
  }
  if (c.request === REQ_ANTENNA_OPTION) {
    expect(c).toMatchObject({ dir: 'out', value: ANTENNA_OPTION_ALL_CLEAR });
  }
}

async function runDriver(hostile: unknown[]): Promise<Ctl[]> {
  const radio = new FakeRadio();
  const src = new HackrfWebusbSource(radio, { centerFrequencyHz: 100e6, sampleRateHz: 8e6, transferBytes: 512, transfersInFlight: 1, counterPollMs: 0 });
  await src.start(sink());
  for (const a of hostile) {
    for (const b of hostile) {
      const g = snapGains({ lnaDb: a, vgaDb: b });
      await src.setGain({ lnaGainDb: g.lnaDb, vgaGainDb: g.vgaDb });
    }
  }
  await src.stop();
  await src.dispose();

  return radio.ctl;
}

describe('radio requests under any gain message', () => {
  it('after start, every hostile gain pair issues only the LNA and VGA requests, with legal values', async () => {
    const radio = new FakeRadio();
    const src = new HackrfWebusbSource(radio, { centerFrequencyHz: 100e6, sampleRateHz: 8e6, transferBytes: 512, transfersInFlight: 1, counterPollMs: 0 });
    await src.start(sink());
    const before = radio.ctl.length;
    for (const a of HOSTILE) {
      for (const b of HOSTILE) {
        const g = snapGains({ lnaDb: a, vgaDb: b });
        const from = radio.ctl.length;
        await src.setGain({ lnaGainDb: g.lnaDb, vgaGainDb: g.vgaDb });
        const sent = radio.ctl.slice(from);
        expect(sent.map((c) => c.request)).toEqual([REQ_LNA, REQ_VGA]);
        expect(sent[0]?.index).toBe(g.lnaDb);
        expect(sent[1]?.index).toBe(g.vgaDb);
        expect(sent[0]?.index ?? -1).toBeLessThanOrEqual(40);
        expect((sent[0]?.index ?? 1) % 8).toBe(0);
        expect(sent[1]?.index ?? -1).toBeLessThanOrEqual(62);
        expect((sent[1]?.index ?? 1) % 2).toBe(0);
      }
    }
    expect(radio.ctl.length).toBeGreaterThan(before);
    await src.stop();
    await src.dispose();
  });

  it('over a whole session the amplifier is only ever switched off, antenna power is only commanded off, and no transmit request exists', async () => {
    const ctl = await runDriver([Number.NaN, -1, 1e9, 12, 40, 62, 'x']);
    for (const c of ctl) {
      expect(RECEIVE_REQUESTS.has(c.request)).toBe(true);
      expectAntennaPowerOff(c);
      expect(c.request).not.toBe(REQ_TX_VGA);
      if (c.request === REQ_AMP) {
        expect(c.value).toBe(0);
        expect(c.dir).toBe('out');
      }
      if (c.request === REQ_MODE) {
        // 0 = off, 1 = receive. 2 would be transmit.
        expect([0, 1]).toContain(c.value);
      }
    }
    expect(ctl.some((c) => c.request === REQ_AMP)).toBe(true);
    expect(ctl.some((c) => c.request === REQ_ANTENNA_ENABLE)).toBe(true);
  });

  it('the driver itself refuses an illegal gain before any request is sent', async () => {
    const radio = new FakeRadio();
    const src = new HackrfWebusbSource(radio, { centerFrequencyHz: 100e6, sampleRateHz: 8e6, transferBytes: 512, transfersInFlight: 1, counterPollMs: 0 });
    await src.start(sink());
    const from = radio.ctl.length;
    await expect(src.setGain({ lnaGainDb: 9 })).rejects.toThrow();
    await expect(src.setGain({ vgaGainDb: Number.NaN })).rejects.toThrow();
    expect(radio.ctl.length).toBe(from);
    await src.stop();
    await src.dispose();
  });

  it('a gain change while running sends no mode request, so the stream is not stopped', async () => {
    const radio = new FakeRadio();
    const src = new HackrfWebusbSource(radio, { centerFrequencyHz: 100e6, sampleRateHz: 8e6, transferBytes: 512, transfersInFlight: 1, counterPollMs: 0 });
    await src.start(sink());
    const from = radio.ctl.length;
    await src.setGain({ lnaGainDb: 32, vgaGainDb: 40 });
    const sent = radio.ctl.slice(from);
    expect(sent.map((c) => c.request)).toEqual([REQ_LNA, REQ_VGA]);
    expect(sent.some((c) => c.request === REQ_MODE)).toBe(false);
    await src.stop();
    await src.dispose();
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

function rig() {
  const ioW = new FakeWorker();
  const dspW = new FakeWorker();
  const deps: EngineDeps = {
    createIoWorker: () => ioW,
    createDspWorker: () => dspW,
    wasmBaseUrl: 'http://x/sdr/',
    requestHackrf: async () => true,
    now: () => 0,
  };
  const engine = new SdrEngine(deps);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };
  const run = async (source: 'hackrf' | 'test-signal' = 'hackrf'): Promise<void> => {
    const p = engine.start(source, { centerFrequencyHz: 100e6 });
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
  const START = { source: 'hackrf', sampleRateHz: 8e6, centerFrequencyHz: 100e6, lnaGainDb: 16, vgaGainDb: 16, transferBytes: 512, transfersInFlight: 1 };

  /** Loads the worker module against a fake radio, and sends it commands the way the page does. */
  async function workerRig(): Promise<{ radio: FakeRadio; events: IoEvent[]; send: (m: IoCommand) => void; stopped: () => Promise<void> }> {
    const radio = new FakeRadio();
    const events: IoEvent[] = [];
    vi.spyOn(self, 'postMessage').mockImplementation(((m: IoEvent) => {
      events.push(m);
    }) as never);
    Object.defineProperty(navigator, 'usb', { value: { getDevices: async () => [radio] }, configurable: true });
    vi.resetModules();
    await import('@app/sdr/engine/io.worker');
    const handler = (self as unknown as { onmessage: (e: { data: IoCommand }) => void }).onmessage;

    return {
      radio,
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
    Reflect.deleteProperty(navigator, 'usb');
  });

  it('keeps every gain legal and issues only receive requests, whatever the page sends', async () => {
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
    expect(w.radio.ctl.length).toBeGreaterThan(0);
    for (const c of w.radio.ctl) {
      expect(RECEIVE_REQUESTS.has(c.request)).toBe(true);
      expectAntennaPowerOff(c);
      expect(c.request).not.toBe(REQ_TX_VGA);
      if (c.request === REQ_AMP) {
        expect(c.value).toBe(0);
      }
      if (c.request === REQ_MODE) {
        expect([0, 1]).toContain(c.value);
      }
      if (c.request === REQ_LNA) {
        expect(c.index % 8).toBe(0);
        expect(c.index).toBeLessThanOrEqual(40);
      }
      if (c.request === REQ_VGA) {
        expect(c.index % 2).toBe(0);
        expect(c.index).toBeLessThanOrEqual(62);
      }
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
