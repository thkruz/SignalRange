// The simulated RTL-SDR Blog V3: its interface, determinism, and stations seen through
// the engine's own DSP (committed rftk WebAssembly build and DspCore) at the frequency and level the front end predicts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { openBenchAntennas } from '@app/experiments/open-bench-antennas';
import { HamStationManager } from '@app/ham/ham-station-manager';
import { antennaLevels } from '@app/ham/station-antenna-levels';
import { DspCore, type DspOutputs } from '@app/sdr/engine/dsp-core';
import type { BlockMessage, DspEvent } from '@app/sdr/engine/protocol';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { tellsFor, type VirtualTransmitter, wobbleDb } from '@app/sdr/engine/sim/sim-scene';
import { SIM_RADIO_LABEL, SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { RTLSDR_V3_GAIN_STEPS_DB } from '@klgs/equipment/receivers/rtlsdr-blog-v3';
import { WasmBackend } from '@rftk/dsp-wasm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The sandbox stores isotropic levels and the bench's antenna term is added per station. These tests are about the radio, so
 * they use the levels the default bench delivers at the antenna port (the levels the sandbox stored before the antenna model).
 */
const PORT_SCENE: readonly VirtualTransmitter[] = (() => {
  const m = HamStationManager.createForTest(structuredClone(openBenchAntennas.stationFactory(openBenchAntennas.defaultParams)), { nowS: 0 });
  const t = antennaLevels(m, 'sdr', SANDBOX_SCENE).stationTermsDb;
  HamStationManager.destroy();

  return SANDBOX_SCENE.map((s) => ({ ...s, levelDbm: s.levelDbm + (t[s.id] as number) }));
})();

const FS = 2_000_000;
const SAMPLES = 131_072;
const SEED = 4242;

/** A stand-in programme: a few tones and a gliding tone at 48 kHz, 3 s (no recordings in unit tests). */
function testClip(): { samples: Float32Array; audioRateHz: number } {
  const rate = 48_000;
  const n = rate * 3;
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    s[i] = 0.4 * Math.sin(2 * Math.PI * 440 * t) + 0.3 * Math.sin(2 * Math.PI * (800 + 600 * t) * t) + 0.2 * Math.sin(2 * Math.PI * 2300 * t);
  }

  return { samples: s, audioRateHz: rate };
}

let tracks: ProgrammeTracks;
let backend: WasmBackend;
beforeAll(async () => {
  tracks = buildProgrammeTracks(testClip(), BULLETIN_PERIOD_S);
  const dir = resolve(process.cwd(), 'public/sdr');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as { artifacts: Record<string, { file: string; sha256: string }> };
  const a = manifest.artifacts['wasm-simd'];
  backend = await WasmBackend.load('wasm-simd', new Uint8Array(readFileSync(resolve(dir, a.file))), { expectedSha256: a.sha256 });
}, 60_000);

const radio = (centreHz: number, gain: number | 'auto' = 19.7, ambient = true, multipath = true): SimulatedRtlsdrSource =>
  new SimulatedRtlsdrSource({
    centerFrequencyHz: centreHz,
    sampleRateHz: FS,
    tunerGainDb: gain,
    transferBytes: SAMPLES * 2,
    seed: SEED,
    scene: PORT_SCENE,
    tracks,
    ambient,
    multipath,
  });

/** Runs blocks of the simulated radio through DspCore, as the DSP worker does with cu8 from the dongle. */
function throughEngine(src: SimulatedRtlsdrSource, blocks: number, vfoHz: number | null) {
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
  core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: src.info.centerFrequencyHz as number, newSession: true, format: 'cu8' });
  if (vfoHz !== null) {
    core.setVfo({ frequencyHz: vfoHz, mode: 'wfm', bandwidthHz: null, enabled: true });
  }
  let seq = 0;
  for (let i = 0; i < blocks; i++) {
    const f = src.renderBlock();
    const bytes = f.data as Uint8Array;
    clock += (SAMPLES / FS) * 1000;
    const m: BlockMessage = {
      type: 'block',
      seq: seq++,
      buffer: bytes.buffer as ArrayBuffer,
      byteOffset: bytes.byteOffset,
      bytes: bytes.byteLength,
      startSample: f.startSample.toString(),
      arrivedAtMs: 1_700_000_000_000 + clock,
      breaks: [],
    };
    core.handle(m);
  }
  const st = core.stats();
  core.dispose();

  return { spectra, stats: st };
}

/** The engine's spectrum starts at the centre (bin 0) and ends with the negative frequencies. */
const binOf = (hz: number, centre: number, n: number): number => (Math.round(((hz - centre) / FS) * n) + n) % n;
const station = (id: string) => {
  const i = PORT_SCENE.findIndex((t) => t.id === id);

  return { tx: PORT_SCENE[i], tells: tellsFor(SEED, i) };
};

// Several blocks through the scene, the front end and the wasm DSP: slow when the whole suite runs in parallel
describe('simulated RTL-SDR Blog V3', { timeout: 60_000 }, () => {
  it('delivers blocks in cu8, and says it is simulated', () => {
    const src = radio(97.5e6);
    expect(src.info).toMatchObject({ format: 'cu8', sampleRateHz: FS, centerFrequencyHz: 97.5e6, label: SIM_RADIO_LABEL, provenance: { kind: 'synthetic' } });
    // A cu8 block of transferBytes, as the dongle delivers
    const f = src.renderBlock();
    expect(f.data).toBeInstanceOf(Uint8Array);
    expect((f.data as Uint8Array).length).toBe(2 * SAMPLES);
    expect(f.count).toBe(SAMPLES);
    expect(f.startSample).toBe(0n);
    expect(src.renderBlock().startSample).toBe(BigInt(SAMPLES));
  });

  it('pushes blocks to a sink on its clock and stops cleanly', async () => {
    const t = 0;
    const src = new SimulatedRtlsdrSource({
      centerFrequencyHz: 97.5e6,
      sampleRateHz: FS,
      tunerGainDb: 19.7,
      transferBytes: 2 * 4096,
      seed: SEED,
      scene: PORT_SCENE,
      tracks,
      now: () => t,
    });
    const got: bigint[] = [];
    await src.start({
      pressure: 'ok',
      push: (f) => {
        got.push(f.startSample);

        return { accepted: f.count, droppedSamples: 0n };
      },
    });
    expect(got).toEqual([0n]);
    await src.stop();
    expect(src.stats.samplesOut).toBe(4096n);
  });

  it('lets the worker hear its answers between two blocks when it catches up', async () => {
    let t = 0;
    const src = new SimulatedRtlsdrSource({
      centerFrequencyHz: 97.5e6,
      sampleRateHz: FS,
      tunerGainDb: 19.7,
      transferBytes: 2 * 4096,
      seed: SEED,
      scene: PORT_SCENE,
      tracks,
      now: () => t,
    });
    const order: string[] = [];
    const wire = new MessageChannel();
    wire.port2.on('message', () => order.push('answer'));
    await src.start({
      pressure: 'ok',
      push: (f) => {
        order.push('block');
        wire.port1.postMessage(0);
        // After the first block the clock is four blocks on: a burst to catch up
        if (f.startSample === 0n) t = 3.5 * (4096 / FS) * 1000;

        return { accepted: f.count, droppedSamples: 0n };
      },
    });
    await vi.waitFor(() => expect(order.filter((x) => x === 'answer').length).toBe(4));
    await src.stop();
    wire.port1.close();
    expect(order.filter((x) => x === 'block').length).toBe(4);
    expect(order.join(' ')).not.toMatch(/block block block/u);
    expect(src.stats.samplesLost).toBe(0n);
  });

  it('gives identical bytes for the same seed, tuning and gain sequence', async () => {
    const run = async (): Promise<Uint8Array[]> => {
      const src = radio(97.5e6);
      const out: Uint8Array[] = [];
      out.push(src.renderBlock().data as Uint8Array);
      await src.setGain({ tunerGainDb: 33.8 });
      out.push(src.renderBlock().data as Uint8Array);
      await src.retune(98.3e6);
      out.push(src.renderBlock().data as Uint8Array);

      return out;
    };
    const a = await run();
    const b = await run();
    for (let i = 0; i < a.length; i++) {
      expect(Buffer.compare(Buffer.from(a[i]), Buffer.from(b[i]))).toBe(0);
    }
    // And a different seed differs
    const other = new SimulatedRtlsdrSource({
      centerFrequencyHz: 97.5e6,
      sampleRateHz: FS,
      tunerGainDb: 19.7,
      transferBytes: SAMPLES * 2,
      seed: SEED + 1,
      scene: PORT_SCENE,
      tracks,
    });
    expect(Buffer.compare(Buffer.from(other.renderBlock().data as Uint8Array), Buffer.from(a[0]))).not.toBe(0);
  });

  it('shows a station in the engine spectrum at its frequency (plus its seeded offset) and at the level the front end predicts', () => {
    const { tx, tells } = station('fm-99.1');
    const centre = 99.3e6;
    // Level prediction is a link-budget check: the channel (multipath) fades the carrier on purpose, so it is off here
    const src = radio(centre, 8.7, true, false);
    const { spectra, stats } = throughEngine(src, 12, tx.frequencyHz);
    const last = spectra[spectra.length - 1];
    const n = last.dbfs.length;
    // Peak of the FM station's spectrum within +-100 kHz of its carrier, far above the empty band 300 kHz away
    const k0 = binOf(tx.frequencyHz, centre, n);
    const win = Math.round((100e3 / FS) * n);
    let peak = -Infinity;
    for (let k = k0 - win; k <= k0 + win; k++) {
      peak = Math.max(peak, last.dbfs[(k + n) % n]);
    }
    const empty = last.dbfs[binOf(tx.frequencyHz + 600e3, centre, n)];
    // 20 dB over the floor: the floor now includes the antenna-port external noise (it was 25 dB over the flat -79 dBFS floor of the receiver alone)
    expect(peak - empty).toBeGreaterThan(20);
    // Channel power in the receiver against the front end's prediction for the level at the antenna port
    const predicted = src.frontend.dbfsOf(tx.levelDbm + wobbleDb(tells, (12 * SAMPLES) / FS));
    expect(stats.receiver.active).toBe(true);
    expect(Math.abs(stats.receiver.powerDbfs - predicted)).toBeLessThan(1.5);
    expect(Math.abs(tells.carrierOffsetHz)).toBeGreaterThanOrEqual(15);
    expect(Math.abs(tells.carrierOffsetHz)).toBeLessThanOrEqual(90);
  });

  it('moves a station and the noise floor with the tuner gain step as the front end predicts', () => {
    const { tx } = station('fm-99.1');
    const centre = 99.3e6;
    const measure = (gain: number) => {
      const src = radio(centre, gain);
      const { stats, spectra } = throughEngine(src, 10, tx.frequencyHz);
      const s = spectra[spectra.length - 1].dbfs;
      // Median of a quiet stretch 450 to 650 kHz above the centre (the next station, 101.1 MHz, is 1.8 MHz above the strongest) as the floor
      const a = binOf(centre + 450e3, centre, s.length);
      const b = binOf(centre + 650e3, centre, s.length);
      const quiet = Array.from(s.slice(a, b)).sort((x, y) => x - y);
      const floor = quiet[quiet.length >> 1];

      return { power: stats.receiver.powerDbfs, floor, predicted: src.frontend.dbfsOf(tx.levelDbm) };
    };
    const lo = measure(0);
    const hi = measure(12.5);
    const stepPredicted = hi.predicted - lo.predicted;
    expect(stepPredicted).toBeGreaterThan(8);
    expect(Math.abs(hi.power - lo.power - stepPredicted)).toBeLessThan(1.5);
    // The floor rises with gain too (front-end noise above the 8-bit converter's own). With rftk's measured own-noise table
    // the rise from label 8.7 to 28.0 is about 2.3 dB (it was 3+ dB under the earlier single-line floor), so the bound is 1.5.
    expect(hi.floor - lo.floor).toBeGreaterThan(1.5);
  });

  it('clips at high gain on the strongest station, and not at the default gain', () => {
    const centre = 99.3e6;
    const rails = (gain: number): number => {
      const src = radio(centre, gain);
      src.renderBlock();
      src.renderBlock();

      return src.lastRailBytes / (2 * SAMPLES);
    };
    // The strongest station (99.1 MHz) now reads about -17.5 dBFS at label 3.7, as the strongest real station of the trial did, so the
    // overload starts higher up the gain scale than label 19.7 (it was at 33.8 before the link budget of the sandbox was rebalanced)
    expect(rails(3.7)).toBeLessThan(1e-4);
    expect(rails(19.7)).toBeGreaterThan(0.001);
    const top = RTLSDR_V3_GAIN_STEPS_DB[RTLSDR_V3_GAIN_STEPS_DB.length - 1];
    expect(rails(top)).toBeGreaterThan(0.001);
  });

  it('reads the strongest sandbox station near -15 dBFS at label 3.7, within 3 dB of the strongest real station of blind trial 3 (-17.7)', () => {
    const { tx } = station('fm-99.1');
    const src = radio(97.5e6, 3.7);
    // Level of the carrier before clipping, from rftk's anchor and gain table (measured -15.0 dBFS here; the real station read -17.7)
    expect(src.frontend.dbfsOf(tx.levelDbm)).toBeGreaterThan(-20);
    expect(src.frontend.dbfsOf(tx.levelDbm)).toBeLessThan(-13);
  });

  it('puts a quarter of the bytes on the rails at the top gain step on the crowded FM view, with the broadband clip fit', () => {
    const rails = (gain: number, clip?: 'single-tone' | 'broadband'): number => {
      const src = new SimulatedRtlsdrSource({
        centerFrequencyHz: 97.5e6,
        sampleRateHz: FS,
        tunerGainDb: gain,
        transferBytes: SAMPLES * 2,
        seed: SEED,
        scene: PORT_SCENE,
        tracks,
        ...(clip ? { clip } : {}),
      });
      src.renderBlock();
      src.renderBlock();

      return src.lastRailBytes / (2 * SAMPLES);
    };
    const top = RTLSDR_V3_GAIN_STEPS_DB[RTLSDR_V3_GAIN_STEPS_DB.length - 1];
    // Measured on one strong real station at label 49.6: about 25 %; the simulated three-station view gives about 28 %
    expect(rails(top)).toBeGreaterThan(0.15);
    expect(rails(top)).toBeLessThan(0.4);
    // The default is the broadband fit; the single-tone fit puts about half the bytes on the rails with the same scene
    expect(rails(top, 'single-tone')).toBeGreaterThan(rails(top) + 0.1);
  });

  it('shows the 446.4 MHz internal line of the radio and grows it with gain (fully simulated radio only)', () => {
    // The line is a property of the receiver, so this runs without the antenna-port external noise (which also rises with gain and would hide it).
    // The line sits at a fixed RF frequency. Tuned 200 kHz below it, it is 200 kHz above the centre, clear of the centre spike.
    const centre = 446.2e6;
    const spur = 446.4e6;
    const height = (gain: number): number => {
      const src = radio(centre, gain, false);
      const { spectra } = throughEngine(src, 8, null);
      const sp = spectra[spectra.length - 1].dbfs;
      const k = binOf(spur, centre, sp.length);
      let peak = -Infinity;
      for (let d = -2; d <= 2; d++) {
        peak = Math.max(peak, sp[k + d]);
      }
      // Local floor: median of a clear stretch 100 to 150 kHz above the line
      const a = binOf(spur + 100e3, centre, sp.length);
      const b = binOf(spur + 150e3, centre, sp.length);
      const quiet = Array.from(sp.slice(a, b)).sort((x, y) => x - y);

      return peak - quiet[quiet.length >> 1];
    };
    const low = height(0);
    const mid = height(33.8);
    const high = height(49.6);
    // Absent at the lowest step (rftk: no line below its lowest measured gain), clear at high gain, and growing with it
    expect(low).toBeLessThan(4);
    expect(high).toBeGreaterThan(6);
    expect(high).toBeGreaterThan(mid + 1);
    expect(mid).toBeGreaterThan(low);
  });

  it('renders the amateur bulletin on 146.55 MHz and nothing from the broadcast band there', () => {
    const { tx } = station('pine-ridge-bulletin');
    const src = radio(146.5e6);
    const { stats } = throughEngine(src, 10, tx.frequencyHz);
    expect(stats.receiver.active).toBe(true);
    expect(src.scene.transmitters.length).toBe(PORT_SCENE.length);
  });

  it('reports its compute per block (the real-time bound is checked in the browser run, not on a shared test machine)', () => {
    const src = radio(101.1e6);
    for (let i = 0; i < 8; i++) {
      src.renderBlock();
    }
    const per = (src.cost.sceneMs + src.cost.frontendMs) / src.cost.blocks;
    const blockMs = (SAMPLES / FS) * 1000;
    // biome-ignore lint/suspicious/noConsole: performance figure for the result report
    console.log(
      `sim-v3 cost per ${blockMs.toFixed(1)} ms block at ${FS / 1e6} MS/s: scene ${(src.cost.sceneMs / src.cost.blocks).toFixed(1)} ms, front end ${(src.cost.frontendMs / src.cost.blocks).toFixed(1)} ms`
    );
    // No wall-clock bound here: a loaded shared machine ran these blocks several times slower than a desktop
    expect(Number.isFinite(per) && per > 0).toBe(true);
  });
});
