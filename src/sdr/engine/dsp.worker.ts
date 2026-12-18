/// <reference lib="webworker" />
/**
 * DSP worker of the receiver engine: loads the rftk WebAssembly build and runs `DspCore` on the blocks the I/O worker
 * sends. Spectra go to the page; audio goes straight to the audio worklet over its own port.
 */
import { WasmBackend } from '@rftk/dsp-wasm';
import { DspCore } from './dsp-core';
import { type BlockAck, type BlockMessage, DEFAULT_SCENE, type DspCommand, type DspEvent, type SceneAudioCommand, type SceneSettings, type VfoSettings } from './protocol';
import type { ProgrammeTracks } from './sim/sim-programme';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (e: DspEvent, transfer: Transferable[] = []): void => ctx.postMessage(e, transfer);
const STATS_MS = 500;

let core: DspCore | null = null;
let port: MessagePort | null = null;
let audioPort: MessagePort | null = null;
/** Tuning that arrived before the WebAssembly build finished loading. */
let vfo: VfoSettings | null = null;
let scene: SceneSettings = DEFAULT_SCENE;
let programme: ProgrammeTracks | null = null;
/**
 * Programme audio that arrived before the WebAssembly build finished loading, by station id. Emptied as soon as the
 * core holds the clips: the core keeps the one copy (see DspCore.checkAudio_), so this map never holds a clip for good.
 */
const sceneAudio = new Map<string, SceneAudioCommand>();

/** The only files this worker fetches, by build variant. Names from the manifest or a message are never used in a URL. */
const WASM_FILES = { 'wasm-simd': 'rftk-dsp-simd.wasm', wasm: 'rftk-dsp.wasm' } as const;

/**
 * Folder the builds are served from: always this worker's own origin. The page may name a path on that origin; anything
 * else (another origin, another scheme) is refused, so a message cannot make the worker fetch from elsewhere.
 */
function wasmFolder(requested: string): string {
  const own = ctx.location.origin;
  const url = new URL(requested, own);
  if (url.origin !== own) {
    throw new Error('WebAssembly builds are only loaded from this application');
  }

  return `${own}${url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`}`;
}

async function load(requestedBaseUrl: string): Promise<void> {
  const wasmBaseUrl = wasmFolder(requestedBaseUrl);
  const manifest = (await (await fetch(`${wasmBaseUrl}manifest.json`)).json()) as { artifacts: Record<string, { file: string; sha256: string }> };
  let lastError: unknown = null;
  for (const variant of ['wasm-simd', 'wasm'] as const) {
    const a = manifest.artifacts[variant];
    if (!a) {
      continue;
    }
    try {
      if (a.file !== WASM_FILES[variant]) {
        throw new Error(`unexpected file name in the WebAssembly manifest: ${a.file}`);
      }
      const bytes = new Uint8Array(await (await fetch(`${wasmBaseUrl}${WASM_FILES[variant]}`)).arrayBuffer());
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
      for (const a of sceneAudio.values()) {
        core.setSceneAudio(a);
      }
      if (programme) {
        core.setSceneProgramme(programme);
      }
      core.setScene(scene);
      sceneAudio.clear();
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
  } else if (m.type === 'scene') {
    scene = m.scene;
    guarded(() => core?.setScene(m.scene));
  } else if (m.type === 'scene-programme') {
    programme = m.tracks;
    guarded(() => core?.setSceneProgramme(m.tracks));
  } else if (m.type === 'scene-audio') {
    if (m.samples === null || core) {
      // With the core running it takes the clip over; the worker keeps no second copy
      sceneAudio.delete(m.id);
    } else {
      sceneAudio.set(m.id, m);
    }
    guarded(() => core?.setSceneAudio(m));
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
