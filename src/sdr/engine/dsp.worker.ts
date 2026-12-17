/// <reference lib="webworker" />
/**
 * DSP worker of the receiver engine: runs the rftk WebAssembly pipeline on each block and posts spectra to the page.
 * Stage 1 computes the wideband spectrum only; channels, demodulators and audio arrive in stage 2.
 */
import { WasmBackend, type WasmPipeline } from '@rftk/dsp-wasm';
import { type BlockAck, type BlockMessage, type DspCommand, type DspEvent, type DspStats, SPECTRUM_FFT } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (e: DspEvent, transfer: Transferable[] = []): void => ctx.postMessage(e, transfer);

/** Spectra are averaged in power and posted no more often than this, ms (about 60 a second). */
const POST_INTERVAL_MS = 16;
const STATS_MS = 500;

let backend: WasmBackend | null = null;
let pipeline: WasmPipeline | null = null;
let port: MessagePort | null = null;
let sampleRateHz = 0;
let centerFrequencyHz = 0;

const acc = new Float64Array(SPECTRUM_FFT);
let accN = 0;
let lastPostAt = 0;
let spectrumSeq = 0;
let lastSample = 0n;
let expectedNext: bigint | null = null;

let blocks = 0;
let dspOverruns = 0;
let msSum = 0;
let msMax = 0;
let signalMsSum = 0;
let spectraPosted = 0;
let indexGaps = 0;

function resetStats(): void {
  blocks = 0;
  dspOverruns = 0;
  msSum = 0;
  msMax = 0;
  signalMsSum = 0;
  spectraPosted = 0;
  indexGaps = 0;
}

function stats(): DspStats {
  return {
    blocks,
    lateBlocks: dspOverruns,
    msMean: blocks ? msSum / blocks : 0,
    msMax,
    fractionOfRealTime: signalMsSum ? msSum / signalMsSum : 0,
    spectraPosted,
    indexGaps,
  };
}

async function load(wasmBaseUrl: string): Promise<void> {
  const manifest = (await (await fetch(`${wasmBaseUrl}manifest.json`)).json()) as { artifacts: Record<string, { file: string; sha256: string }> };
  let lastError: unknown = null;
  for (const variant of ['wasm-simd', 'wasm'] as const) {
    const a = manifest.artifacts[variant];
    if (!a) {
      continue;
    }
    try {
      const bytes = new Uint8Array(await (await fetch(`${wasmBaseUrl}${a.file}`)).arrayBuffer());
      backend = await WasmBackend.load(variant, bytes, { expectedSha256: a.sha256 });
      post({ type: 'ready', variant });

      return;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError ?? new Error('no WebAssembly DSP build is listed in the manifest');
}

function reset(rate: number, centre: number): void {
  pipeline?.dispose();
  pipeline = null;
  sampleRateHz = rate;
  centerFrequencyHz = centre;
  acc.fill(0);
  accN = 0;
  expectedNext = null;
  if (!backend) {
    return;
  }
  pipeline = backend.createPipeline({
    format: 'cs8',
    sampleRateHz: rate,
    mixHz: 0,
    taps: [1],
    decimation: 1,
    fftSize: SPECTRUM_FFT,
    window: 'hann',
    averages: 4,
    maxFrameBytes: 1 << 22,
  });
}

function onBlock(m: Extract<BlockMessage, { type: 'block' }>): void {
  const t0 = performance.now();
  const start = BigInt(m.startSample);
  const samples = m.bytes >> 1;
  if (expectedNext !== null && start !== expectedNext && !m.discontinuity) {
    indexGaps++;
  }
  expectedNext = start + BigInt(samples);
  if (pipeline) {
    if (m.discontinuity) {
      // A break in the stream: spectra must not average across it
      acc.fill(0);
      accN = 0;
    }
    pipeline.process(new Uint8Array(m.buffer, m.byteOffset, m.bytes & ~1), start);
    for (const s of pipeline.drain()) {
      if (s.warmup) {
        continue;
      }
      const d = s.dbfs;
      for (let i = 0; i < SPECTRUM_FFT; i++) {
        acc[i] += 10 ** (d[i] / 10);
      }
      accN++;
      lastSample = s.lastSample;
    }
    if (accN > 0 && t0 - lastPostAt >= POST_INTERVAL_MS) {
      const out = new Float32Array(SPECTRUM_FFT);
      for (let i = 0; i < SPECTRUM_FFT; i++) {
        out[i] = 10 * Math.log10(acc[i] / accN + 1e-20);
        acc[i] = 0;
      }
      accN = 0;
      lastPostAt = t0;
      spectraPosted++;
      post({ type: 'spectrum', seq: ++spectrumSeq, dbfs: out, centerFrequencyHz, sampleRateHz, lastSample: lastSample.toString() }, [out.buffer]);
    }
  }
  const ack: BlockAck = { type: 'ack', seq: m.seq };
  port?.postMessage(ack);
  const ms = performance.now() - t0;
  const signalMs = sampleRateHz ? (samples / sampleRateHz) * 1000 : 0;
  blocks++;
  msSum += ms;
  signalMsSum += signalMs;
  if (ms > msMax) {
    msMax = ms;
  }
  if (signalMs > 0 && ms > signalMs) {
    dspOverruns++;
  }
}

ctx.onmessage = (ev: MessageEvent<DspCommand>) => {
  const m = ev.data;
  if (m.type === 'init') {
    load(m.wasmBaseUrl).catch((e: unknown) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }));

    return;
  }
  port = m.port;
  port.onmessage = (e: MessageEvent<BlockMessage>) => {
    try {
      if (e.data.type === 'reset') {
        if (e.data.newSession) {
          resetStats();
        }
        reset(e.data.sampleRateHz, e.data.centerFrequencyHz);
      } else {
        onBlock(e.data);
      }
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };
};

setInterval(() => {
  if (blocks > 0) {
    post({ type: 'stats', stats: stats() });
  }
}, STATS_MS);
