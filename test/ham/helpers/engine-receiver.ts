/**
 * The receive engine without a browser: the simulated radio's blocks through the real DSP, on demand and with no clock, so a mission's
 * station can be received the same way on every run. The programme is a stand-in tone (unit tests carry no recordings).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type EngineReading, type EngineReadingSource, readingFromChannel } from '@app/ham/engine-reading';
import type { HamStationManager } from '@app/ham/ham-station-manager';
import { rxTunedHz } from '@app/ham/radio/radio-settings';
import { profileOf } from '@app/ham/station/station-devices';
import { antennaLevels } from '@app/ham/station-antenna-levels';
import { DspCore } from '@app/sdr/engine/dsp-core';
import { demodModeFor } from '@app/sdr/engine/engine-math';
import { nearestTunerGainDb } from '@app/sdr/engine/radio-kinds';
import { BULLETIN_PERIOD_S } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { SimulatedHackrfSource } from '@app/sdr/engine/sim/simulated-hackrf';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { WasmBackend } from '@rftk/dsp-wasm';

const FS = 2_000_000;
const SAMPLES = 131_072;
/** Blocks per reading: the noise floor estimate and the channel filter have settled by then */
const BLOCKS = 8;

/** The channel is muted here: it is measured, and any audio sent is a fault */
const unheard = (): never => {
  throw new Error('A muted channel sent audio');
};

let tracks: ProgrammeTracks | null = null;
let backend: WasmBackend | null = null;

export async function loadEngineReceiver(): Promise<void> {
  const rate = 48_000;
  const samples = Float32Array.from({ length: rate * 3 }, (_v, i) => 0.7 * Math.sin((2 * Math.PI * 700 * i) / rate));
  tracks ??= buildProgrammeTracks({ samples, audioRateHz: rate }, BULLETIN_PERIOD_S);
  const dir = resolve(process.cwd(), 'public/sdr');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as { artifacts: Record<string, { file: string; sha256: string }> };
  const a = manifest.artifacts['wasm-simd'];
  backend ??= await WasmBackend.load('wasm-simd', new Uint8Array(readFileSync(resolve(dir, a.file))), { expectedSha256: a.sha256 });
}

/** A reading source that receives `sim`'s scene through this station's own bench. Equal settings give the equal reading. */
export function engineReceiver(m: HamStationManager, sim: { seed: number; scene: SimRadioScene }): EngineReadingSource {
  const cache = new Map<string, EngineReading>();

  return (id) => {
    const r = m.radio(id);
    if (!r || !tracks || !backend) return null;
    const tunedHz = rxTunedHz(r);
    const terms = antennaLevels(m, id, sim.scene.stations, tunedHz, null).stationTermsDb;
    const gainDb = nearestTunerGainDb(r.rfGainDb);
    const wideband = profileOf(m.device(id))?.receiverModel === 'hackrf';
    const fs = wideband ? 4_000_000 : FS;
    const lnaDb = r.lnaDb ?? 16;
    const vgaDb = r.vgaDb ?? 16;
    const key = JSON.stringify([tunedHz, r.mode, r.filterHz, r.squelch, wideband ? [lnaDb, vgaDb, r.ppm] : [gainDb, r.ppm], terms]);
    const known = cache.get(key);
    if (known) return known;

    const options = {
      centerFrequencyHz: tunedHz + 250_000,
      sampleRateHz: fs,
      ppmCorrection: r.ppm,
      transferBytes: SAMPLES * 2,
      seed: sim.seed,
      scene: sim.scene.stations,
      ambient: sim.scene.ambient !== false,
      tracks,
    };
    const src = wideband ? new SimulatedHackrfSource({ ...options, lnaDb, vgaDb }) : new SimulatedRtlsdrSource({ ...options, tunerGainDb: gainDb });
    src.scene.setStationTerms(terms);
    let clock = 0;
    const core = new DspCore(backend, { spectrum: () => undefined, audio: unheard, ack: () => undefined, epochMs: () => clock, now: () => clock });
    core.handle({ type: 'reset', sampleRateHz: fs, centerFrequencyHz: src.info.centerFrequencyHz as number, newSession: true, format: wideband ? 'cs8' : 'cu8' });
    core.setVfo({ frequencyHz: tunedHz, mode: demodModeFor(r.mode, tunedHz), bandwidthHz: r.filterHz, enabled: true, muted: true, ...(r.squelch ? { squelch: r.squelch } : {}) });
    let atRails = 0;
    for (let i = 0; i < BLOCKS; i++) {
      const f = src.renderBlock();
      const bytes = f.data;
      clock += (SAMPLES / fs) * 1000;
      core.handle({
        type: 'block',
        seq: i,
        buffer: bytes.buffer as ArrayBuffer,
        byteOffset: bytes.byteOffset,
        bytes: bytes.byteLength,
        startSample: f.startSample.toString(),
        arrivedAtMs: clock,
        breaks: [],
      });
      atRails = src.lastRailBytes / bytes.byteLength;
    }
    const measured = readingFromChannel({ tunedHz, gainDb: wideband ? null : gainDb, channel: core.stats().receiver, fullScaleFraction: atRails });
    const reading: EngineReading = { ...measured, radio: wideband ? 'hackrf' : 'rtlsdr', sampleRateHz: fs, ...(wideband ? { lnaDb, vgaDb } : {}) };
    core.dispose();
    cache.set(key, reading);

    return reading;
  };
}
