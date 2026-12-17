/// <reference lib="webworker" />
/**
 * I/O worker of the receiver engine: owns the radio and hands sample blocks to the DSP worker.
 * Receive only. The HackRF driver refuses every request outside its receive set.
 */
import type { DspError, IqFrame } from '@rftk/dsp-types';
import { HackrfWebusbSource, type UsbDeviceLike } from '@rftk/iq-hackrf';
import { type TestTone, testSignalBlock, testSignalTones } from './engine-math';
import { type BlockAck, type BlockMessage, type EngineConfig, type IoCommand, type IoContinuity, type IoEvent, MAX_BLOCKS_WAITING } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (e: IoEvent): void => ctx.postMessage(e);
const HACKRF = { vendorId: 0x1d50, productId: 0x6089 };
const STATUS_MS = 500;

interface UsbLike {
  getDevices(): Promise<(UsbDeviceLike & { vendorId: number; productId: number })[]>;
}
const usb = (): UsbLike | null => (navigator as unknown as { usb?: UsbLike }).usb ?? null;

let dspPort: MessagePort | null = null;
let config: EngineConfig | null = null;
let hackrf: HackrfWebusbSource | null = null;
let testTimer: ReturnType<typeof setTimeout> | null = null;
let testTones: TestTone[] = [];
let testTemplate: Int8Array | null = null;
let statusTimer: ReturnType<typeof setInterval> | null = null;
let running = false;
/** Start and stop requests run one at a time, in the order they arrive. */
let chain: Promise<void> = Promise.resolve();

// ---- block hand-off with acknowledgements ------------------------------------------------------------------------
let seq = 0;
let acked = 0;
let maxWaiting = 0;
let blocksRefused = 0;
let delivered = 0n;
let refusedSamples = 0n;
let discontinuities = 0;
let firstAt = 0;
let lastAt = 0;
let samplesSinceFirst = 0;
let pendingBreak = true;

function resetCounters(): void {
  seq = 0;
  acked = 0;
  maxWaiting = 0;
  blocksRefused = 0;
  delivered = 0n;
  refusedSamples = 0n;
  discontinuities = 0;
  firstAt = 0;
  lastAt = 0;
  samplesSinceFirst = 0;
  pendingBreak = true;
}

const waiting = (): number => seq - acked;

/** Hands one block to the DSP worker. Returns false (and counts it) when the DSP worker is too far behind. */
function sendBlock(buffer: ArrayBuffer, byteOffset: number, bytes: number, startSample: bigint, broken: boolean): boolean {
  const samples = bytes >> 1;
  const now = performance.now();
  if (!dspPort || waiting() >= MAX_BLOCKS_WAITING) {
    blocksRefused++;
    refusedSamples += BigInt(samples);
    pendingBreak = true;

    return false;
  }
  if (firstAt === 0) {
    firstAt = now;
  } else {
    samplesSinceFirst += samples;
  }
  lastAt = now;
  const discontinuity = broken || pendingBreak;
  if (discontinuity && seq > 0) {
    discontinuities++;
  }
  pendingBreak = false;
  const msg: BlockMessage = { type: 'block', seq: seq++, buffer, byteOffset, bytes, startSample: startSample.toString(), discontinuity };
  dspPort.postMessage(msg, [buffer]);
  delivered += BigInt(samples);
  if (waiting() > maxWaiting) {
    maxWaiting = waiting();
  }

  return true;
}

function continuity(): IoContinuity {
  const c = hackrf?.continuity;

  return {
    samplesDelivered: delivered.toString(),
    applicationLostSamples: refusedSamples.toString(),
    blocksSent: seq,
    blocksRefused,
    maxBlocksWaiting: maxWaiting,
    elapsedMs: lastAt - firstAt,
    samplesSinceFirst,
    transfers: c?.transfers ?? 0,
    transportFailures: c?.transportFailures ?? 0,
    shortTransfers: c?.shortTransfers ?? 0,
    countersSupported: c?.countersSupported ?? null,
    deviceOverrunEvents: c?.deviceOverrunEvents ?? null,
    deviceLongestOverrunBytes: c?.deviceLongestOverrunBytes ?? null,
    deviceSentMinusHostBytes: c?.deviceSentMinusHostBytes ?? null,
    deviceError: c?.deviceError ?? null,
    counterReadFailures: c?.counterReadFailures ?? 0,
    discontinuities,
  };
}

function resetDsp(c: EngineConfig, newSession: boolean): void {
  const msg: BlockMessage = { type: 'reset', sampleRateHz: c.sampleRateHz, centerFrequencyHz: c.centerFrequencyHz, newSession };
  dspPort?.postMessage(msg);
  pendingBreak = true;
}

// ---- sources -----------------------------------------------------------------------------------------------------
async function findHackrf(): Promise<UsbDeviceLike | null> {
  const u = usb();
  if (!u) {
    return null;
  }
  const devices = await u.getDevices();

  return devices.find((d) => d.vendorId === HACKRF.vendorId && d.productId === HACKRF.productId) ?? null;
}

async function fail(message: string): Promise<void> {
  if (!running) {
    return;
  }
  running = false;
  stopTimers();
  const last = continuity();
  const source = hackrf;
  hackrf = null;
  try {
    await source?.dispose();
  } catch {
    /* the radio may already be gone */
  }
  let deviceGone = false;
  if (config?.source === 'hackrf') {
    try {
      deviceGone = (await findHackrf()) === null;
    } catch {
      deviceGone = true;
    }
  }
  post({ type: 'failed', message, deviceGone, continuity: last });
}

async function startHackrf(c: EngineConfig): Promise<void> {
  const device = await findHackrf();
  if (!device) {
    throw new Error(usb() ? 'No HackRF is available to this page. Connect it and allow it in the browser.' : 'This browser cannot reach USB radios from a worker.');
  }
  const source = new HackrfWebusbSource(device, {
    centerFrequencyHz: c.centerFrequencyHz,
    sampleRateHz: c.sampleRateHz,
    lnaGainDb: c.lnaGainDb,
    vgaGainDb: c.vgaGainDb,
    transferBytes: c.transferBytes,
    transfersInFlight: c.transfersInFlight,
    counterPollMs: 1000,
  });
  hackrf = source;
  await source.start({
    get pressure() {
      return waiting() >= MAX_BLOCKS_WAITING ? ('full' as const) : ('ok' as const);
    },
    whenReady: async () => {},
    fail: (e: DspError) => void fail(e.message),
    push: (f: IqFrame) => {
      const view = f.data as Int8Array;
      const broken = Boolean(f.events?.some((e) => e.kind === 'loss' || e.kind === 'retune' || e.kind === 'rate-change'));
      const ok = sendBlock(view.buffer as ArrayBuffer, view.byteOffset, f.count * 2, f.startSample, broken);

      return { accepted: ok ? f.count : 0, droppedSamples: ok ? 0n : BigInt(f.count) };
    },
  });
  const hw = source.info.hardware as Record<string, unknown>;
  post({
    type: 'started',
    info: {
      label: source.info.label ?? 'HackRF One',
      ...(typeof hw.board === 'string' ? { board: hw.board } : {}),
      ...(typeof hw.firmware === 'string' ? { firmware: hw.firmware } : {}),
      sampleRateHz: c.sampleRateHz,
      centerFrequencyHz: c.centerFrequencyHz,
    },
  });
}

/** Built-in signal source, paced by this computer's clock. Used for checks that must run without a radio. */
function startTestSignal(c: EngineConfig): void {
  const samples = c.transferBytes >> 1;
  testTones = testSignalTones(c.centerFrequencyHz, c.sampleRateHz);
  testTemplate = testSignalBlock(samples, c.sampleRateHz, c.centerFrequencyHz, testTones);
  const periodMs = (samples / c.sampleRateHz) * 1000;
  const t0 = performance.now();
  let made = 0;
  let index = 0n;
  const tick = (): void => {
    if (!running) {
      return;
    }
    const due = Math.floor((performance.now() - t0) / periodMs) + 1;
    // Never try to catch up more than a few blocks: a stalled timer must not turn into a burst
    if (due - made > 4) {
      index += BigInt(due - made - 4) * BigInt(samples);
      made = due - 4;
      pendingBreak = true;
    }
    while (made < due) {
      const block = (testTemplate as Int8Array).slice();
      sendBlock(block.buffer, 0, block.byteLength, index, false);
      index += BigInt(samples);
      made++;
    }
    testTimer = setTimeout(tick, Math.max(0, t0 + made * periodMs - performance.now()));
  };
  post({ type: 'started', info: { label: 'Test signal', sampleRateHz: c.sampleRateHz, centerFrequencyHz: c.centerFrequencyHz } });
  tick();
}

function stopTimers(): void {
  if (testTimer !== null) {
    clearTimeout(testTimer);
  }
  if (statusTimer !== null) {
    clearInterval(statusTimer);
  }
  testTimer = null;
  statusTimer = null;
}

async function start(c: EngineConfig): Promise<void> {
  if (running) {
    await stop(false);
  }
  config = { ...c };
  resetCounters();
  resetDsp(c, true);
  running = true;
  try {
    if (c.source === 'hackrf') {
      await startHackrf(c);
    } else {
      startTestSignal(c);
    }
    statusTimer = setInterval(() => post({ type: 'status', continuity: continuity() }), STATUS_MS);
  } catch (e) {
    await fail(e instanceof Error ? e.message : String(e));
  }
}

async function stop(report: boolean): Promise<void> {
  if (!running) {
    if (report) {
      post({ type: 'stopped', continuity: continuity() });
    }

    return;
  }
  running = false;
  stopTimers();
  const source = hackrf;
  try {
    // stop() drains the reads in flight and takes the final counter reading; dispose() then closes the device so
    // other programs can use the radio
    await source?.stop();
  } catch {
    /* carry on to release */
  }
  const last = continuity();
  hackrf = null;
  try {
    await source?.dispose();
  } catch {
    /* the radio may already be gone */
  }
  if (report) {
    post({ type: 'stopped', continuity: last });
  }
}

async function retune(hz: number): Promise<void> {
  if (!running || !config) {
    return;
  }
  config.centerFrequencyHz = hz;
  if (hackrf) {
    await hackrf.retune(hz);
  } else {
    // The test carriers stay at their frequencies: only the receiver moved
    testTemplate = testSignalBlock(config.transferBytes >> 1, config.sampleRateHz, hz, testTones);
  }
  resetDsp(config, false);
  post({ type: 'retuned', centerFrequencyHz: hz });
}

ctx.onmessage = (ev: MessageEvent<IoCommand>) => {
  const m = ev.data;
  if (m.type === 'attach') {
    dspPort = m.port;
    dspPort.onmessage = (e: MessageEvent<BlockAck>) => {
      if (e.data.type === 'ack') {
        acked = Math.max(acked, e.data.seq + 1);
      }
    };

    return;
  }
  chain = chain
    .then(async () => {
      if (m.type === 'start') {
        await start(m.config);
      } else if (m.type === 'stop') {
        await stop(true);
      } else if (m.type === 'retune') {
        await retune(m.centerFrequencyHz);
      } else if (m.type === 'gain' && running && config) {
        config.lnaGainDb = m.lnaGainDb;
        config.vgaGainDb = m.vgaGainDb;
        await hackrf?.setGain({ lnaGainDb: m.lnaGainDb, vgaGainDb: m.vgaGainDb });
      }
    })
    .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
};
