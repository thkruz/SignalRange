// Simulated stations added to a real RTL-SDR's stream follow the tuner gain like real stations do. The "real" radio here
// is a synthetic cu8 tone of known level, moved with the gain by rftk's measured gain per label (what a real station does).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DspCore, type DspOutputs } from '@app/sdr/engine/dsp-core';
import type { BlockMessage, DspEvent, SceneSettings, SceneTransmitter } from '@app/sdr/engine/protocol';
import { HYBRID_AUTO_GAIN_FALLBACK_DB, HYBRID_CALIBRATION_OFFSET_DB, HYBRID_LEVEL_CALIBRATED, hybridDbfs, hybridLevelNote } from '@app/sdr/engine/sim/hybrid-level';
import { BULLETIN_PERIOD_S } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import type { VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { SIM_AUTO_GAIN_DB } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { RTLSDR_BLOG_V3 } from '@klgs/equipment/receivers/rtlsdr-blog-v3';
import { WasmBackend } from '@rftk/dsp-wasm';
import { gainStepIndex, stepGainDb } from '@rftk/rx-frontend';
import { beforeAll, describe, expect, it } from 'vitest';

const FS = 2_000_000;
const CENTRE = 90_000_000;
const SAMPLES = 131_072;
const BIN_HZ = FS / 4096;
const REAL_BIN = 700;
const SIM_BIN = 300;
const BLOCKS = 6;
/** The stand-in real tone is raised by this much (same at every step) so that 8-bit rounding does not blur its small steps. */
const REAL_TONE_BOOST_DB = 12;
/** Noise bandwidth of the Hann window in bins: the sum of a tone's bin powers is this much above its amplitude. */
const HANN_NOISE_BINS = 1.5;

let backend: WasmBackend;
let tracks: ProgrammeTracks;
beforeAll(async () => {
  const dir = resolve(process.cwd(), 'public/sdr');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as { artifacts: Record<string, { file: string; sha256: string }> };
  const a = manifest.artifacts['wasm-simd'];
  backend = await WasmBackend.load('wasm-simd', new Uint8Array(readFileSync(resolve(dir, a.file))), { expectedSha256: a.sha256 });
  const n = 48_000 * 3;
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48_000);
  }
  tracks = buildProgrammeTracks({ samples: s, audioRateHz: 48_000 }, BULLETIN_PERIOD_S);
}, 60_000);

/** The stand-in real station: -45 dBFS at the lowest step (a stronger tone than the old table so that 8-bit rounding does not blur it), rising by the measured gain of each step label (a real station moves that way). */
function realStationDbfs(gainDb: number): number {
  return -45 + stepGainDb(RTLSDR_BLOG_V3, gainStepIndex(RTLSDR_BLOG_V3, gainDb)) - stepGainDb(RTLSDR_BLOG_V3, 0);
}

/** A cu8 block holding one complex tone at a spectrum bin centre, `dbfs` below full scale (8-bit rounding and rails like a dongle). */
function realBlock(bin: number, dbfs: number): Uint8Array {
  const amp = 10 ** ((dbfs + REAL_TONE_BOOST_DB) / 20);
  const bytes = new Uint8Array(SAMPLES * 2);
  const k = (bin * SAMPLES) / 4096;
  for (let i = 0; i < SAMPLES; i++) {
    const ph = (2 * Math.PI * k * i) / SAMPLES;
    bytes[2 * i] = Math.max(0, Math.min(255, Math.round(127.5 + 127.5 * amp * Math.cos(ph))));
    bytes[2 * i + 1] = Math.max(0, Math.min(255, Math.round(127.5 + 127.5 * amp * Math.sin(ph))));
  }

  return bytes;
}

const station = (over: Partial<SceneTransmitter> = {}): SceneTransmitter => ({
  id: 'sim-fm-1',
  enabled: true,
  frequencyHz: CENTRE + SIM_BIN * BIN_HZ,
  levelDbfs: -40,
  levelDbm: -90,
  deviationHz: 0,
  toneHz: 1000,
  ...over,
});

interface Run {
  spectrum: Float32Array;
  status: NonNullable<ReturnType<DspCore['stats']>['scene']>;
  core: DspCore;
}

/** Runs the stand-in radio at `gainDb` through DspCore with `scene`; the fake real gain step scales the real tone. */
function run(scene: SceneSettings, gainDb: number, o: { realOn?: boolean; tracksOn?: boolean } = {}): Run {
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
  core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: CENTRE, newSession: true, format: 'cu8' });
  if (o.tracksOn) {
    core.setSceneProgramme(tracks);
  }
  core.setScene(scene);
  const block = o.realOn === false ? new Uint8Array(SAMPLES * 2).fill(128) : realBlock(REAL_BIN, realStationDbfs(gainDb));
  for (let i = 0; i < BLOCKS; i++) {
    clock += (SAMPLES / FS) * 1000;
    const copy = block.slice();
    const m: BlockMessage = {
      type: 'block',
      seq: i,
      buffer: copy.buffer,
      byteOffset: 0,
      bytes: copy.byteLength,
      startSample: String(BigInt(i) * BigInt(SAMPLES)),
      arrivedAtMs: 1_700_000_000_000 + clock,
      breaks: [],
    };
    core.handle(m);
  }

  return { spectrum: spectra.at(-1)?.dbfs as Float32Array, status: core.stats().scene as Run['status'], core };
}

const sceneAt = (gain: number | 'auto', t: SceneTransmitter = station(), extra: Partial<SceneSettings> = {}): SceneSettings => ({
  hardwareEnabled: true,
  transmitters: [t],
  frontEnd: { radio: 'rtlsdr-v3', tunerGainDb: gain },
  ...extra,
});

/** Power of a tone near a bin: the sum over its neighbours, dBFS (the station sits tens of Hz off the bin centre). */
const toneDb = (sp: Float32Array, bin: number): number =>
  10 * Math.log10([-2, -1, 0, 1, 2].reduce((a, d) => a + 10 ** ((sp[bin + d] as number) / 10), 0)) - 10 * Math.log10(HANN_NOISE_BINS);

describe('hybrid gain tracking', () => {
  it('keeps the fallback gain equal to the simulated radio automatic-gain step', () => {
    expect(HYBRID_AUTO_GAIN_FALLBACK_DB).toBe(SIM_AUTO_GAIN_DB);
  });

  it('moves a simulated station by the same dB as the stand-in real station while neither clips', () => {
    const steps = [0, 19.7, 25.4];
    const reads = steps.map((g) => {
      const r = run(sceneAt(g), g);

      return { real: toneDb(r.spectrum, REAL_BIN), sim: toneDb(r.spectrum, SIM_BIN) };
    });
    for (let i = 1; i < steps.length; i++) {
      const dReal = reads[i].real - reads[0].real;
      const dSim = reads[i].sim - reads[0].sim;
      expect(Math.abs(dSim - dReal)).toBeLessThan(0.5);
    }
    // And it really moved: 0 to 25.4 dB is tens of dB
    expect(reads[2].sim - reads[0].sim).toBeGreaterThan(25);
  });

  it('is no longer a fixed dBFS: the same station reads very differently at 0 and 49.6 dB', () => {
    const lo = toneDb(run(sceneAt(0), 0, { realOn: false }).spectrum, SIM_BIN);
    const mid = toneDb(run(sceneAt(19.7), 19.7, { realOn: false }).spectrum, SIM_BIN);
    expect(mid - lo).toBeGreaterThan(15);
    // The level it reads is the one the mapping predicts (frequency error and wobble move it a few tenths)
    expect(Math.abs(mid - hybridDbfs(-90, 19.7, CENTRE))).toBeLessThan(0.8);
    // Without a front end (HackRF) the fixed dBFS is untouched
    const fixed = toneDb(run({ hardwareEnabled: true, transmitters: [station({ levelDbm: undefined, levelDbfs: -40 })] }, 19.7, { realOn: false }).spectrum, SIM_BIN);
    expect(Math.abs(fixed - -40)).toBeLessThan(0.5);
  });

  it('saturates the sum to the 8-bit range instead of wrapping', () => {
    const loud = station({ levelDbm: -40, frequencyHz: CENTRE + SIM_BIN * BIN_HZ });
    const r = run(sceneAt(49.6, loud), 0, { realOn: false });
    const compose = (r.core as unknown as { compose_(b: Uint8Array, s: bigint): Uint8Array }).compose_.bind(r.core);
    const f = new Float32Array(compose(new Uint8Array(SAMPLES * 2).fill(128), 0n).slice().buffer);
    let max = 0;
    for (const v of f) {
      max = Math.max(max, Math.abs(v));
    }
    expect(max).toBeLessThanOrEqual(1);
    expect(max).toBeGreaterThan(0.99);
    // Rail to rail: it clips, it does not fold back
    expect(f.filter((v) => Math.abs(v) >= 0.99).length).toBeGreaterThan(SAMPLES / 4);
  });

  it('is deterministic', () => {
    const a = run(sceneAt(25.4), 25.4);
    const b = run(sceneAt(25.4), 25.4);
    expect(Array.from(a.spectrum)).toEqual(Array.from(b.spectrum));
  });

  it('puts the station off the bin centre by the simulated radio frequency error (off-grid like a real one)', () => {
    const r = run(sceneAt(19.7), 19.7, { realOn: false });
    const peak = r.spectrum[SIM_BIN] as number;
    const total = toneDb(r.spectrum, SIM_BIN);
    // Not a mathematically pure bin-centre tone: a tone exactly on a bin would give the whole level in one bin
    expect(total - peak).toBeGreaterThan(0);
  });

  it('states what the level rests on: calibrated on one unit to about +/-2 dB, no offset on top', () => {
    const r = run(sceneAt(19.7), 19.7, { realOn: false });
    expect(r.status.levelModel?.gainDb).toBe(19.7);
    expect(r.status.levelModel?.gainAssumed).toBe(false);
    expect(r.status.levelModel?.calibrated).toBe(HYBRID_LEVEL_CALIBRATED);
    expect(r.status.levelModel?.note).toContain('calibrated on one unit to about +/-2 dB');
    expect(r.status.levelModel?.note).not.toContain('extrapolated');
    expect(r.status.levelModel?.note).not.toContain('uncalibrated');
    expect(r.status.transmitters[0]?.levelDbm).toBe(-90);
    expect(r.status.transmitters[0]?.levelDbfs).toBeCloseTo(hybridDbfs(-90, 19.7, CENTRE), 6);
    expect(HYBRID_CALIBRATION_OFFSET_DB).toBe(0);
    expect(HYBRID_LEVEL_CALIBRATED).toBe(true);
  });

  it('maps -90 dBm at 90.3 MHz through the measured anchor, gain per label and response (worked example)', () => {
    // A tone of P dBm at label 19.7 near 100 MHz reads P + 42.9 dBFS (rftk anchor, +/-2 dB); 90.3 MHz is inside the measured 30 to 340 MHz response.
    const at = (g: number): number => hybridDbfs(-90, g, 90.3e6);
    expect(at(19.7)).toBeCloseTo(-90 + 42.9, 0);
    // Gain moves the reading by the measured step difference, not by the label difference
    for (const g of [0, 25.4, 49.6]) {
      expect(at(g) - at(19.7)).toBeCloseTo(stepGainDb(RTLSDR_BLOG_V3, gainStepIndex(RTLSDR_BLOG_V3, g)) - stepGainDb(RTLSDR_BLOG_V3, gainStepIndex(RTLSDR_BLOG_V3, 19.7)), 6);
    }
    expect(at(0)).toBeLessThan(at(19.7));
    expect(at(49.6)).toBeGreaterThan(at(25.4));
  });

  it('says the level is extrapolated outside the measured response range, and not inside it', () => {
    expect(hybridLevelNote(19.7, 100e6)).not.toContain('extrapolated');
    expect(hybridLevelNote(19.7, 435e6)).toContain('extrapolated');
    expect(hybridLevelNote(19.7, 435e6)).toContain('about +/-2 dB');
  });

  it('says so in automatic gain and uses the documented fallback', () => {
    const r = run(sceneAt('auto'), 19.7, { realOn: false });
    expect(r.status.levelModel?.gainAssumed).toBe(true);
    expect(r.status.levelModel?.gainDb).toBe(HYBRID_AUTO_GAIN_FALLBACK_DB);
    expect(r.status.levelModel?.note).toContain('automatic gain');
    expect(hybridLevelNote('auto', CENTRE)).toContain('step unknown');
    expect(toneDb(r.spectrum, SIM_BIN)).toBeCloseTo(toneDb(run(sceneAt(29.7), 29.7, { realOn: false }).spectrum, SIM_BIN), 3);
  });

  it('renders stations from the simulated radio generator at their dBm and moves them with the gain', () => {
    const v: VirtualTransmitter = {
      id: 'v1',
      frequencyHz: CENTRE + SIM_BIN * BIN_HZ,
      levelDbm: -70,
      kind: 'wfm-stereo',
      deviationHz: 75_000,
      programmeOffsetS: 0,
    };
    const at = (g: number): number => {
      const r = run({ hardwareEnabled: true, transmitters: [], frontEnd: { radio: 'rtlsdr-v3', tunerGainDb: g }, virtualStations: [v] }, g, { realOn: false, tracksOn: true });
      expect(r.status.transmitters[0]?.rendering).toBe(true);

      // An FM carrier spreads over many bins: compare total power across the occupied bins
      let p = 0;
      for (let b = SIM_BIN - 60; b <= SIM_BIN + 60; b++) {
        p += 10 ** ((r.spectrum[b] as number) / 10);
      }

      return 10 * Math.log10(p);
    };
    const d = at(25.4) - at(12.5);
    expect(Math.abs(d - (hybridDbfs(-70, 25.4, CENTRE) - hybridDbfs(-70, 12.5, CENTRE)))).toBeLessThan(1);
  });
  describe('antenna model (sandbox)', () => {
    const v: VirtualTransmitter = { id: 'v1', frequencyHz: CENTRE + SIM_BIN * BIN_HZ, levelDbm: -70, kind: 'wfm-stereo', deviationHz: 75_000, programmeOffsetS: 0 };
    const bandPower = (r: Run, from: number, to: number): number => {
      let p = 0;
      for (let b = from; b <= to; b++) p += 10 ** ((r.spectrum[b] as number) / 10);

      return 10 * Math.log10(p);
    };
    const sim = (antenna?: SceneSettings['antenna']): number =>
      bandPower(
        run({ hardwareEnabled: true, transmitters: [], frontEnd: { radio: 'rtlsdr-v3', tunerGainDb: 19.7 }, virtualStations: [v], ...(antenna ? { antenna } : {}) }, 19.7, {
          realOn: false,
          tracksOn: true,
        }),
        SIM_BIN - 60,
        SIM_BIN + 60
      );

    it('(f) applies the per-station term to a simulated station, as the simulated radio does', () => {
      const d = sim() - sim({ stationTermsDb: { v1: -9 } });
      expect(Math.abs(d - 9)).toBeLessThan(0.5);
    });

    it('(g) attenuates the real samples only when asked, never amplifies, and says so in the diagnostics', () => {
      const at = (antenna?: SceneSettings['antenna']): Run =>
        run({ hardwareEnabled: true, transmitters: [], frontEnd: { radio: 'rtlsdr-v3', tunerGainDb: 19.7 }, ...(antenna ? { antenna } : {}) }, 19.7);
      const off = toneDb(at().spectrum, REAL_BIN);
      expect(Math.abs(toneDb(at({ stationTermsDb: {} }).spectrum, REAL_BIN) - off)).toBeLessThan(0.05);
      const down = at({ stationTermsDb: {}, realSamplesDb: -6 });
      expect(Math.abs(off - toneDb(down.spectrum, REAL_BIN) - 6)).toBeLessThan(0.7);
      expect(down.status.antennaNote).toContain('attenuated');
      expect(at().status.antennaNote).toBeUndefined();
      // A gain asked for is not applied
      expect(Math.abs(toneDb(at({ stationTermsDb: {}, realSamplesDb: 6 }).spectrum, REAL_BIN) - off)).toBeLessThan(0.05);
    });
  });
});
