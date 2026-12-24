/// <reference lib="webworker" />
/**
 * I/O worker of the receiver engine: owns the radio and hands sample blocks to the DSP worker.
 * Receive only. The HackRF driver refuses every request outside its receive set.
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */
import type { DspError, IqFrame } from '@rftk/dsp-types';
import { type HackrfContinuity, HackrfWebusbSource, type UsbDeviceLike } from '@rftk/iq-hackrf';
import { RtlsdrWebusbSource } from '@rftk/iq-rtlsdr';
import { biasTeeStatusOf } from './bias-tee';
import { BreakLedger } from './breaks';
import { type TestTone, testSignalBlock, testSignalTones } from './engine-math';
import { snapGains } from './gains';
import {
  type BlockAck,
  type BlockMessage,
  clampRxCentreHz,
  type EngineConfig,
  type IoCommand,
  type IoContinuity,
  type IoEvent,
  MAX_BLOCKS_WAITING,
  type SourceInfo,
} from './protocol';
import { clampSampleRate, clampTuning, nearestTunerGainDb, type RadioKind, radioIdentity, usbIdsFor } from './radio-kinds';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from './sim/sandbox-scene';
import { buildProgrammeTracks, type ProgrammeClip, type ProgrammeTracks } from './sim/sim-programme';
import { type BuilderWorkerLike, ProgrammeBuilderClient } from './sim/sim-programme-builder';
import { SIM_HACKRF_LABEL, SimulatedHackrfSource } from './sim/simulated-hackrf';
import { SIM_RADIO_LABEL, SimulatedRtlsdrSource } from './sim/simulated-rtlsdr';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (e: IoEvent): void => ctx.postMessage(e);
const STATUS_MS = 500;
const epochMs = (): number => performance.timeOrigin + performance.now();
const ledger = new BreakLedger(epochMs);
/** Counter readings seen so far, to notice a new one. */
let counterReadsSeen = 0;
let overrunsSeen = 0;

type UsbDevice = UsbDeviceLike & { vendorId: number; productId: number };
interface UsbLike {
  getDevices(): Promise<UsbDevice[]>;
}
const usb = (): UsbLike | null => (navigator as unknown as { usb?: UsbLike }).usb ?? null;

let dspPort: MessagePort | null = null;
let config: EngineConfig | null = null;
let hackrf: HackrfWebusbSource | RtlsdrWebusbSource | SimulatedRtlsdrSource | null = null;
/** Programme audio for the simulated radio, and the station tracks built from it (built once, on the first start). */
let simClip: ProgrammeClip | null = null;
let simTracks: ProgrammeTracks | null = null;
/** Builds the simulated stations' programmes off this thread (sim-programme-builder.ts); made with simTracks. */
let simBuilder: ProgrammeBuilderClient | null = null;

/** Port to the builder worker, sent by the page ('sim-builder'). */
let simBuilderPort: MessagePort | null = null;

function makeSimBuilder(tracks: ProgrammeTracks, clip: ProgrammeClip): ProgrammeBuilderClient | null {
  const port = simBuilderPort;
  if (!port) {
    return null;
  }
  const w: BuilderWorkerLike = {
    postMessage: (m) => port.postMessage(m),
    get onmessage() {
      return null;
    },
    set onmessage(f) {
      port.onmessage = f as ((e: MessageEvent) => void) | null;
    },
    get onerror() {
      return null;
    },
    set onerror(f) {
      port.onmessageerror = f;
    },
    terminate: () => undefined,
  };

  return new ProgrammeBuilderClient(w, tracks, clip, BULLETIN_PERIOD_S, (message) => console.warn(`Simulated radio: ${message} Programmes are built in place.`));
}
let testTimer: ReturnType<typeof setTimeout> | null = null;
let testTones: TestTone[] = [];
let testTemplate: Int8Array | null = null;
let statusTimer: ReturnType<typeof setInterval> | null = null;
let running = false;
/** Raw 8-bit values at full scale (-128 or 127) and values seen, since the last status report. */
let windowFullScale = 0;
let windowValues = 0;
let fullScaleFraction: number | null = null;
/** Start and stop requests run one at a time, in the order they arrive. */
let chain: Promise<void> = Promise.resolve();

// ---- block hand-off with acknowledgements ------------------------------------------------------------------------
let seq = 0;
let acked = 0;
let maxWaiting = 0;
let blocksRefused = 0;
let delivered = 0n;
let refusedSamples = 0n;
let firstAt = 0;
let lastAt = 0;
let samplesSinceFirst = 0;
/** Stream index after the last block handed over. */
let nextIndex = 0n;

function resetCounters(): void {
  seq = 0;
  acked = 0;
  maxWaiting = 0;
  blocksRefused = 0;
  delivered = 0n;
  refusedSamples = 0n;
  firstAt = 0;
  lastAt = 0;
  samplesSinceFirst = 0;
  windowFullScale = 0;
  windowValues = 0;
  fullScaleFraction = null;
  nextIndex = 0n;
  counterReadsSeen = 0;
  overrunsSeen = 0;
  ledger.reset();
}

const waiting = (): number => seq - acked;

/** Hands one block to the DSP worker. Returns false (and counts it) when the DSP worker is too far behind. */
function sendBlock(buffer: ArrayBuffer, byteOffset: number, bytes: number, startSample: bigint): boolean {
  const samples = bytes >> 1;
  const now = performance.now();
  if (!dspPort || waiting() >= MAX_BLOCKS_WAITING) {
    blocksRefused++;
    refusedSamples += BigInt(samples);
    ledger.refused(samples);

    return false;
  }
  if (firstAt === 0) {
    firstAt = now;
  } else {
    samplesSinceFirst += samples;
  }
  lastAt = now;
  if (config?.source === 'rtlsdr') {
    // Overload on the RTL-SDR: unsigned 8-bit values at either rail (0 or 255)
    const raw = new Uint8Array(buffer, byteOffset, bytes);
    let full = 0;
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      if (v === 0 || v === 255) {
        full++;
      }
    }
    windowFullScale += full;
    windowValues += raw.length;
  } else if (config?.source === 'hackrf') {
    // Overload: count the raw values at full scale. One pass over the block, no copy.
    const raw = new Int8Array(buffer, byteOffset, bytes);
    let full = 0;
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      if (v === 127 || v === -128) {
        full++;
      }
    }
    windowFullScale += full;
    windowValues += raw.length;
  }
  const breaks = ledger.takeForBlock(startSample);
  for (const d of breaks) {
    post({ type: 'discontinuity', discontinuity: d });
  }
  const msg: BlockMessage = { type: 'block', seq: seq++, buffer, byteOffset, bytes, startSample: startSample.toString(), arrivedAtMs: epochMs(), breaks };
  dspPort.postMessage(msg, [buffer]);
  delivered += BigInt(samples);
  nextIndex = startSample + BigInt(samples);
  if (waiting() > maxWaiting) {
    maxWaiting = waiting();
  }

  return true;
}

function continuity(): IoContinuity {
  // The RTL-SDR driver reports the same fields without the HackRF's device counters
  const c = hackrf?.continuity as Partial<HackrfContinuity> | undefined;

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
    fullScaleFraction,
    simCost: hackrf instanceof SimulatedRtlsdrSource && hackrf.cost.blocks > 0 ? simCost(hackrf) : null,
    breaks: ledger.counts,
  };
}

function simCost(s: SimulatedRtlsdrSource): { sceneMs: number; frontendMs: number; blockMs: number; recentMs: number; slow: boolean } {
  const n = s.cost.blocks;

  return {
    sceneMs: s.cost.sceneMs / n,
    frontendMs: s.cost.frontendMs / n,
    blockMs: config ? (config.transferBytes / 2 / config.sampleRateHz) * 1000 : 0,
    recentMs: s.cost.recentMs,
    slow: s.behind(),
  };
}

function resetDsp(c: EngineConfig, newSession: boolean): void {
  const msg: BlockMessage = {
    type: 'reset',
    sampleRateHz: c.sampleRateHz,
    centerFrequencyHz: c.centerFrequencyHz,
    newSession,
    ...(c.source === 'rtlsdr' ? { format: 'cu8' as const } : {}),
  };
  dspPort?.postMessage(msg);
}

function endDsp(): void {
  const msg: BlockMessage = { type: 'end' };
  dspPort?.postMessage(msg);
}

// ---- sources -----------------------------------------------------------------------------------------------------
/** The radio of this kind the page has been allowed to use. With a serial, only that one (a KerberosSDR shows four). */
async function findRadio(kind: RadioKind, serial?: string): Promise<UsbDeviceLike | null> {
  const u = usb();
  if (!u) {
    return null;
  }
  const devices = await u.getDevices();
  const ids = usbIdsFor(kind);
  const ofKind = devices.filter((d) => ids.some((i) => i.vendorId === d.vendorId && i.productId === d.productId));

  return (serial ? ofKind.find((d) => d.serialNumber === serial) : ofKind[0]) ?? null;
}

async function fail(message: string): Promise<void> {
  if (!running) {
    return;
  }
  running = false;
  stopTimers();
  endDsp();
  post({ type: 'discontinuity', discontinuity: ledger.immediate('disconnect', nextIndex, `The stream stopped: ${message}`) });
  const last = continuity();
  const source = hackrf;
  hackrf = null;
  try {
    await source?.dispose();
  } catch {
    /* the radio may already be gone */
  }
  let deviceGone = false;
  if ((config?.source === 'hackrf' || config?.source === 'rtlsdr') && !config.simulated) {
    try {
      deviceGone = (await findRadio(config.source, config.deviceSerial)) === null;
    } catch {
      deviceGone = true;
    }
  }
  post({ type: 'failed', message, deviceGone, continuity: last });
}

/** Turns what the driver reports with a frame into break records. */
function noteDriverEvents(source: HackrfWebusbSource | RtlsdrWebusbSource | SimulatedRtlsdrSource, f: IqFrame): void {
  const c = source.continuity as Partial<HackrfContinuity>;
  if ((c.counterReads ?? 0) !== counterReadsSeen) {
    counterReadsSeen = c.counterReads ?? 0;
    ledger.pollMark(f.startSample);
  }
  const overruns = c.deviceOverrunEvents ?? 0;
  if (overruns > overrunsSeen) {
    ledger.hardwareOverrun(overruns - overrunsSeen, c.deviceLongestOverrunBytes ?? null, f.startSample);
    overrunsSeen = overruns;
  }
  for (const e of f.events ?? []) {
    if (e.kind === 'loss' && e.cause !== 'overrun') {
      // The radio's own overruns are taken from its counters above. Anything else is a fault on the way here.
      ledger.atNextBlock('transport', {
        lostSamples: e.count === 'known' ? Number(e.lostSamples) : null,
        lostSamplesKind: e.count === 'known' ? 'exact' : 'unknown',
        detail: e.cause === 'usb-drop' ? 'A USB transfer failed or came back short.' : 'The driver reported a loss it could not explain.',
      });
    } else if (e.kind === 'rate-change') {
      ledger.atNextBlock('rate-change', { lostSamples: 0, lostSamplesKind: 'none', detail: `The sample rate changed to ${e.sampleRateHz} Hz.` });
    }
  }
}

async function startHackrf(c: EngineConfig): Promise<void> {
  if (c.simulated) {
    await startSimulatedRadio(c, c.simulated);

    return;
  }
  const device = await findRadio('hackrf');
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
      noteDriverEvents(source, f);
      const ok = sendBlock(view.buffer as ArrayBuffer, view.byteOffset, f.count * 2, f.startSample);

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

/** The simulated RTL-SDR Blog V3: virtual stations through the rftk front-end model, on this computer's clock. */
/** Antenna terms for the simulated stations, kept from before the source exists and for a restart. */
let simTerms: Record<string, number> | null = null;

/** The antenna-power status a driver reported, as the fields of the 'started' message */
function biasTeeFields(hardware: unknown): Partial<SourceInfo> {
  return biasTeeStatusOf(hardware) ?? {};
}

async function startSimulatedRadio(c: EngineConfig, { seed, scene, ppm }: NonNullable<EngineConfig['simulated']>): Promise<void> {
  if (!simClip) {
    throw new Error('The simulated radio has no programme audio yet.');
  }
  if (!simTracks) {
    simTracks = buildProgrammeTracks(simClip, BULLETIN_PERIOD_S);
    simBuilder?.dispose();
    simBuilder = makeSimBuilder(simTracks, simClip);
  }
  const options = {
    centerFrequencyHz: c.centerFrequencyHz,
    sampleRateHz: c.sampleRateHz,
    ppmCorrection: ppm ?? 0,
    transferBytes: c.transferBytes,
    seed,
    scene: scene?.stations ?? SANDBOX_SCENE,
    ambient: scene?.ambient !== false,
    tracks: simTracks,
    ...(simBuilder ? { builder: simBuilder } : {}),
    // Each listening session starts the stations at a different point of their programmes
    sessionStart: Math.floor(Date.now() / 1000),
    onStall: (skipped) =>
      ledger.atNextBlock('source-stall', { lostSamples: skipped, lostSamplesKind: 'exact', detail: `The simulated radio fell behind its clock and skipped ${skipped} samples.` }),
  };
  const source =
    c.source === 'hackrf'
      ? new SimulatedHackrfSource({ ...options, lnaDb: c.lnaGainDb, vgaDb: c.vgaGainDb })
      : new SimulatedRtlsdrSource({ ...options, tunerGainDb: c.tunerGainDb ?? 'auto' });
  hackrf = source;
  if (simTerms) {
    source.scene.setStationTerms(simTerms);
  }
  await source.start({
    get pressure() {
      return waiting() >= MAX_BLOCKS_WAITING ? ('full' as const) : ('ok' as const);
    },
    whenReady: async () => {},
    fail: (e: DspError) => void fail(e.message),
    push: (f: IqFrame) => {
      const view = f.data as Uint8Array | Int8Array;
      noteDriverEvents(source, f);
      const ok = sendBlock(view.buffer as ArrayBuffer, view.byteOffset, f.count * 2, f.startSample);

      return { accepted: ok ? f.count : 0, droppedSamples: ok ? 0n : BigInt(f.count) };
    },
  });
  post({
    type: 'started',
    info: {
      label: c.source === 'hackrf' ? SIM_HACKRF_LABEL : SIM_RADIO_LABEL,
      ...biasTeeFields(source.info.hardware),
      sampleRateHz: c.sampleRateHz,
      centerFrequencyHz: c.centerFrequencyHz,
    },
  });
}

async function startRtlsdr(c: EngineConfig): Promise<void> {
  if (c.simulated) {
    await startSimulatedRadio(c, c.simulated);

    return;
  }
  const device = await findRadio('rtlsdr', c.deviceSerial);
  if (!device) {
    throw new Error(
      usb()
        ? `No ${c.deviceSerial ? `RTL-SDR with serial ${c.deviceSerial}` : 'RTL-SDR'} is available to this page. Connect it and allow it in the browser.`
        : 'This browser cannot reach USB radios from a worker.'
    );
  }
  const rate = c.sampleRateHz;
  const centre = c.centerFrequencyHz;
  const source = new RtlsdrWebusbSource(device, {
    centerFrequencyHz: centre,
    sampleRateHz: rate,
    tunerGainDb: c.tunerGainDb ?? 'auto',
    ppm: c.ppm ?? 0,
    transferBytes: c.transferBytes,
    transfersInFlight: c.transfersInFlight,
  });
  hackrf = source;
  await source.start({
    get pressure() {
      return waiting() >= MAX_BLOCKS_WAITING ? ('full' as const) : ('ok' as const);
    },
    whenReady: async () => {},
    fail: (e: DspError) => void fail(e.message),
    push: (f: IqFrame) => {
      const view = f.data as Uint8Array;
      noteDriverEvents(source, f);
      const ok = sendBlock(view.buffer as ArrayBuffer, view.byteOffset, f.count * 2, f.startSample);

      return { accepted: ok ? f.count : 0, droppedSamples: ok ? 0n : BigInt(f.count) };
    },
  });
  post({
    type: 'started',
    info: { label: radioIdentity(device, 'rtlsdr'), ...biasTeeFields(source.info.hardware), sampleRateHz: rate, centerFrequencyHz: centre },
  });
}

/** Built-in signal source, paced by this computer's clock. Used for checks that must run without a radio. */
function startTestSignal(c: EngineConfig): void {
  const samples = c.transferBytes >> 1;
  testTones = testSignalTones(c.testReferenceHz ?? c.centerFrequencyHz, c.sampleRateHz);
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
      const skipped = (due - made - 4) * samples;
      index += BigInt(skipped);
      made = due - 4;
      ledger.atNextBlock('source-stall', { lostSamples: skipped, lostSamplesKind: 'exact', detail: `The test source fell behind its clock and skipped ${skipped} samples.` });
    }
    while (made < due) {
      const block = (testTemplate as Int8Array).slice();
      sendBlock(block.buffer, 0, block.byteLength, index);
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

async function start(requested: EngineConfig): Promise<void> {
  if (running) {
    await stop(false);
  }
  // Whatever the page sent, the radio only ever gets legal receive gains
  const g = snapGains({ lnaDb: requested.lnaGainDb, vgaDb: requested.vgaGainDb });
  // A radio refuses a centre or rate outside its range: held to it here, so that a start never fails on the number.
  // The DSP is told the corrected values.
  const c: EngineConfig = {
    ...requested,
    lnaGainDb: g.lnaDb,
    vgaGainDb: g.vgaDb,
    ...(requested.source === 'hackrf' ? { centerFrequencyHz: clampRxCentreHz(requested.centerFrequencyHz) } : {}),
    ...(requested.source === 'rtlsdr'
      ? { sampleRateHz: clampSampleRate('rtlsdr', requested.sampleRateHz), centerFrequencyHz: clampTuning('rtlsdr', requested.centerFrequencyHz) }
      : {}),
  };
  config = { ...c };
  resetCounters();
  resetDsp(c, true);
  running = true;
  try {
    if (c.source === 'hackrf') {
      await startHackrf(c);
    } else if (c.source === 'rtlsdr') {
      await startRtlsdr(c);
    } else {
      startTestSignal(c);
    }
    statusTimer = setInterval(() => {
      if (windowValues > 0) {
        fullScaleFraction = windowFullScale / windowValues;
        windowFullScale = 0;
        windowValues = 0;
      } else {
        // No blocks in this window: the last figure is not a reading of now
        fullScaleFraction = null;
      }
      post({ type: 'status', continuity: continuity() });
    }, STATUS_MS);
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
  endDsp();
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

async function retune(requestedHz: number): Promise<void> {
  if (!running || !config) {
    return;
  }
  // A real radio refuses a centre outside its range, and a refused retune would end the session: clamp instead
  let hz = config.source === 'hackrf' ? clampRxCentreHz(requestedHz) : requestedHz;
  const fromHz = config.centerFrequencyHz;
  if (config.source === 'rtlsdr') {
    hz = clampTuning('rtlsdr', hz);
  }
  config.centerFrequencyHz = hz;
  ledger.atNextBlock('retune', { lostSamples: 0, lostSamplesKind: 'none', fromHz, toHz: hz, detail: `The hardware was retuned from ${fromHz} Hz to ${hz} Hz.` });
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
  if (m.type === 'sim-builder') {
    simBuilderPort = m.port;

    return;
  }
  if (m.type === 'sim-programme') {
    if (simClip?.samples !== m.samples) {
      simClip = { samples: m.samples, audioRateHz: m.audioRateHz };
      simTracks = null;
    }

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
        const g = snapGains({ lnaDb: m.lnaGainDb, vgaDb: m.vgaGainDb }, { lnaDb: config.lnaGainDb, vgaDb: config.vgaGainDb });
        config.lnaGainDb = g.lnaDb;
        config.vgaGainDb = g.vgaDb;
        if (hackrf instanceof HackrfWebusbSource || hackrf instanceof SimulatedHackrfSource) {
          await hackrf.setGain({ lnaGainDb: g.lnaDb, vgaGainDb: g.vgaDb });
        }
      } else if (m.type === 'station-terms') {
        simTerms = m.terms;
        if (hackrf instanceof SimulatedRtlsdrSource) {
          hackrf.scene.setStationTerms(m.terms);
        }
      } else if (m.type === 'sim-ppm') {
        if (config?.simulated) config.simulated = { ...config.simulated, ppm: m.ppm };
        if (hackrf instanceof SimulatedRtlsdrSource) {
          hackrf.setPpmCorrection(m.ppm);
        }
      } else if (m.type === 'tuner-gain' && running && config) {
        config.tunerGainDb = m.tunerGainDb;
        if (hackrf instanceof RtlsdrWebusbSource || hackrf instanceof SimulatedRtlsdrSource) {
          await hackrf.setGain({ tunerGainDb: m.tunerGainDb === 'auto' ? 'auto' : nearestTunerGainDb(m.tunerGainDb) });
        }
      }
    })
    .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
};
