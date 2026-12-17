/// <reference lib="webworker" />
/**
 * DSP worker of the receiver engine: loads the rftk WebAssembly build and runs `DspCore` on the blocks the I/O worker
 * sends. Spectra go to the page; audio goes straight to the audio worklet over its own port.
 */
import { WasmBackend } from '@rftk/dsp-wasm';
import { DspCore } from './dsp-core';
import type { BlockAck, BlockMessage, DspCommand, DspEvent, VfoSettings } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (e: DspEvent, transfer: Transferable[] = []): void => ctx.postMessage(e, transfer);
const STATS_MS = 500;

let core: DspCore | null = null;
let port: MessagePort | null = null;
let audioPort: MessagePort | null = null;
/** Tuning that arrived before the WebAssembly build finished loading. */
let vfo: VfoSettings | null = null;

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
      const backend = await WasmBackend.load(variant, bytes, { expectedSha256: a.sha256 });
      core = new DspCore(backend, {
        spectrum: (e) => post(e, [e.dbfs.buffer]),
        audio: (m, transfer) => audioPort?.postMessage(m, transfer),
        ack: (seq) => {
          const ack: BlockAck = { type: 'ack', seq };
          port?.postMessage(ack);
        },
        epochMs: () => performance.timeOrigin + performance.now(),
        now: () => performance.now(),
      });
      core.setVfo(vfo);
      post({ type: 'ready', variant });

      return;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError ?? new Error('no WebAssembly DSP build is listed in the manifest');
}

function guarded(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

ctx.onmessage = (ev: MessageEvent<DspCommand>) => {
  const m = ev.data;
  if (m.type === 'init') {
    load(m.wasmBaseUrl).catch((e: unknown) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }));
  } else if (m.type === 'audio-port') {
    guarded(() => core?.audioSinkChanged());
    audioPort = m.port;
  } else if (m.type === 'vfo') {
    vfo = m.vfo;
    guarded(() => core?.setVfo(m.vfo));
  } else {
    port = m.port;
    port.onmessage = (e: MessageEvent<BlockMessage>) => guarded(() => core?.handle(e.data));
  }
};

setInterval(() => {
  if (core && core.blocksProcessed > 0) {
    post({ type: 'stats', stats: core.stats() });
  }
}, STATS_MS);
