// The simulated radio's antenna-port background: external noise that follows the tuner gain and the bench's antenna
// term, plus the sparse seeded weak signals. Measured through the engine's own DSP (DspCore, committed wasm build).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DspCore, type DspOutputs } from '@app/sdr/engine/dsp-core';
import type { BlockMessage, DspEvent } from '@app/sdr/engine/protocol';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { AMBIENT_FA_DB, ambientDensityDbmPerHz, externalNoiseFigureDb } from '@app/sdr/engine/sim/sim-ambient';
import { backgroundPlan, featuresInView } from '@app/sdr/engine/sim/sim-background';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { WasmBackend } from '@rftk/dsp-wasm';
import { beforeAll, describe, expect, it } from 'vitest';

const FS = 2_048_000;
const SAMPLES = 131_072;
const SEED = 4242;
const BIN_HZ = FS / 4096;

let tracks: ProgrammeTracks;
let backend: WasmBackend;
beforeAll(async () => {
  const rate = 48_000;
  const samples = new Float32Array(rate * 3);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / rate);
  }
  tracks = buildProgrammeTracks({ samples, audioRateHz: rate }, BULLETIN_PERIOD_S);
  const dir = resolve(process.cwd(), 'public/sdr');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as { artifacts: Record<string, { file: string; sha256: string }> };
  const a = manifest.artifacts['wasm-simd'];
  backend = await WasmBackend.load('wasm-simd', new Uint8Array(readFileSync(resolve(dir, a.file))), { expectedSha256: a.sha256 });
}, 60_000);

/** The tuning nearest 99.5 MHz (where the real dongle was measured) with no neighbour, carrier or spur in the +-280 kHz that the floor is measured over (the scene stations are set to -200 dBm here), so the floor is the noise alone. */
function emptyCentre(): number {
  const plan = backgroundPlan(
    SEED,
    SANDBOX_SCENE.map((t) => t.frequencyHz)
  );
  for (let d = 0; d <= 9e6; d += 0.25e6) {
    for (const c of [99.5e6 + d, 99.5e6 - d]) {
      if (featuresInView(plan, c, 560_000).every((f) => f.id === 'spur-near')) {
        return c;
      }
    }
  }
  throw new Error('no empty tuning');
}

/** Mean display level (dBFS per bin) of the clean part of the span (200 to 245 kHz either side), the power-averaged spectra of `blocks` blocks. */
function floorDb(centreHz: number, gain: number, terms: Record<string, number> | null, blocks = 6, ambient = true): number {
  const src = new SimulatedRtlsdrSource({
    centerFrequencyHz: centreHz,
    sampleRateHz: FS,
    tunerGainDb: gain,
    transferBytes: SAMPLES * 2,
    seed: SEED,
    scene: SANDBOX_SCENE.map((t) => ({ ...t, levelDbm: -200 })),
    tracks,
    ambient,
  });
  if (terms) {
    src.scene.setStationTerms(terms);
  }
  const spectra: Extract<DspEvent, { type: 'spectrum' }>[] = [];
  let clock = 0;
  const out: DspOutputs = {
    spectrum: (e) => {
      if (e.type === 'spectrum') {
        spectra.push(e);
      }
    },
    audio: () => undefined,
    ack: () => undefined,
    epochMs: () => 1_700_000_000_000 + clock,
    now: () => clock,
  };
  const core = new DspCore(backend, out);
  core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: centreHz, newSession: true, format: 'cu8' });
  for (let i = 0; i < blocks; i++) {
    const f = src.renderBlock();
    const bytes = f.data as Uint8Array;
    clock += (SAMPLES / FS) * 1000;
    const m: BlockMessage = {
      type: 'block',
      seq: i,
      buffer: bytes.buffer as ArrayBuffer,
      byteOffset: bytes.byteOffset,
      bytes: bytes.byteLength,
      startSample: f.startSample.toString(),
      arrivedAtMs: 1_700_000_000_000 + clock,
      breaks: [],
    };
    core.handle(m);
  }
  core.dispose();
  const n = 4096;
  let sum = 0;
  let cnt = 0;
  for (const e of spectra.slice(1)) {
    const d = e.dbfs;
    for (let h = 200_000; h <= 245_000; h += BIN_HZ) {
      sum += 10 ** ((d[Math.round(h / BIN_HZ)] as number) / 10) + 10 ** ((d[n - Math.round(h / BIN_HZ)] as number) / 10);
      cnt += 2;
    }
  }

  return 10 * Math.log10(sum / cnt);
}

// A handful of blocks through the radio and the wasm DSP, repeated for several gains
describe('simulated antenna-port background', { timeout: 90_000 }, () => {
  it('is a plan that does not change with the tuning, keeps clear of the stations, and is sparse', () => {
    const occupied = SANDBOX_SCENE.map((t) => t.frequencyHz);
    const a = backgroundPlan(SEED, occupied);
    expect(backgroundPlan(SEED, occupied)).toEqual(a);
    expect(backgroundPlan(SEED + 1, occupied)).not.toEqual(a);
    expect(a.neighbours.length).toBeGreaterThanOrEqual(25);
    expect(a.neighbours.length).toBeLessThanOrEqual(60);
    expect(a.carriers.length).toBeGreaterThanOrEqual(6);
    expect(a.carriers.length).toBeLessThanOrEqual(24);
    for (const w of a.neighbours) {
      expect(occupied.every((o) => Math.abs(o - w.frequencyHz) >= 380_000)).toBe(true);
      expect(w.excessDb).toBeGreaterThanOrEqual(-4.01);
      expect(w.excessDb).toBeLessThanOrEqual(15.01);
    }
  });

  it('uses the external noise factor and the P.372 slope, and gives the stated density through the antenna term', () => {
    expect(externalNoiseFigureDb(98e6)).toBeCloseTo(AMBIENT_FA_DB, 6);
    // 27.7 dB per decade: 146.55 MHz is 4.8 dB lower than 98 MHz
    expect(externalNoiseFigureDb(98e6) - externalNoiseFigureDb(146.55e6)).toBeCloseTo(27.7 * Math.log10(146.55 / 98), 6);
    expect(ambientDensityDbmPerHz(98e6, -11) - ambientDensityDbmPerHz(98e6, -60)).toBeCloseTo(49, 6);
  });

  it('puts the empty-band floor within 2 dB of the real dongle at 3.7 dB gain (-73.1 dBFS per bin) and rises about 1 dB per dB with gain', () => {
    const c = emptyCentre();
    const at37 = floorDb(c, 3.7, null);
    expect(Math.abs(at37 - -73.1)).toBeLessThan(2);
    const at197 = floorDb(c, 19.7, null);
    // Real: -73.1 at 3.7 and -61.6 at 19.7 (0.72 dB per dB over that span); both must sit within 2 dB of the real values
    expect(Math.abs(at197 - -61.6)).toBeLessThan(2);
    const slope = (floorDb(c, 28, null) - at37) / (28 - 3.7);
    // The real floor rises 0.84 dB per dB from 3.7 to 28 dB (the receiver's own noise is flat); within 20 percent of 1
    expect(slope).toBeGreaterThan(0.8);
    expect(slope).toBeLessThan(1.2);
  });

  it('follows the antenna term: a disconnected antenna drops the external noise and leaves the receiver noise', () => {
    const c = emptyCentre();
    const connected = floorDb(c, 19.7, null);
    const none = floorDb(c, 19.7, Object.fromEntries(SANDBOX_SCENE.map((t) => [t.id, -60])));
    const receiverOnly = floorDb(c, 19.7, null, 6, false);
    expect(connected - none).toBeGreaterThan(8);
    // What is left is the receiver's own noise (the simulated front end's table plus the ADC), within 1 dB
    expect(Math.abs(none - receiverOnly)).toBeLessThan(1);
    // A 6 dB better antenna raises the floor 6 dB
    const better = floorDb(c, 19.7, Object.fromEntries(SANDBOX_SCENE.map((t) => [t.id, -5])));
    expect(better - connected).toBeGreaterThan(4);
  });
});
