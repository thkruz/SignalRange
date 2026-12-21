// The bench's antenna, feed line and connections set the level of every station the sandbox SDR shows.
import { openBenchAntennas } from '@app/experiments/open-bench-antennas';
import { HamStationManager } from '@app/ham/ham-station-manager';
import { NO_ANTENNA_LEAKAGE_DB, nonDirectionalTermDb, realSampleTermDb, type StationGeometry } from '@app/ham/rf/station-antenna-term';
import { antennaLevels } from '@app/ham/station-antenna-levels';
import { type EngineDeps, SdrEngine } from '@app/sdr/engine/engine-client';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { SceneRenderer } from '@app/sdr/engine/sim/sim-scene';
import { afterEach, describe, expect, it } from 'vitest';
import { baseConfig, baseConnections, baseDevices, harness } from '../ham/manager/harness';

afterEach(() => HamStationManager.destroy());

const FM_97 = 'fm-99.1';
const FM_97B = 'fm-101.1';
const BULLETIN = 'pine-ridge-bulletin';
/** What the default bench delivers to the receiver port from the link budget of sandbox-scene.ts (stored level plus the bench term), dBm. */
const LEGACY_DBM: Record<string, number> = { 'fm-89.3': -46.4, 'fm-96.9': -48.6, 'fm-99.1': -44.4, 'fm-101.1': -59.5, 'fm-103.5': -70.7, [BULLETIN]: -78 };
const geo = (id: string): StationGeometry => {
  const s = SANDBOX_SCENE.find((v) => v.id === id);
  if (!s) throw new Error(id);

  return { id, frequencyHz: s.frequencyHz, bearing: s.bearing, polarization: s.polarization };
};
const RATE = 240_000;
const CENTRE = 99_100_000;
const tracks = (() => {
  const x = new Float32Array(48_000 * 3);
  for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48_000);

  return buildProgrammeTracks({ samples: x, audioRateHz: 48_000 }, BULLETIN_PERIOD_S);
})();
const ALL = SANDBOX_SCENE.map((s) => geo(s.id));

/** The bench with the SDR on an adjustable dipole instead of the vertical (optional own settings). */
function dipoleBench(overrides: Record<string, unknown> = {}) {
  const devices = baseDevices().map((d) =>
    d.id === 'sdr-ant'
      ? {
          ...d,
          antenna: {
            kind: 'adjustable-dipole' as const,
            overrides: { orientation: 'horizontal' as const, azDeg: 0, elementLengthsM: [0.49, 0.49] as [number, number], ...overrides },
          },
        }
      : d
  );

  return harness(baseConfig({ devices }));
}
const terms = (h: ReturnType<typeof harness>, ids = ALL) => antennaLevels(h.m, 'sdr', ids, 146_550_000, null).stationTermsDb;

describe('station levels from the bench antenna', () => {
  it('(a) the stored levels are the link-budget levels (table pinned)', () => {
    // Link budget of blind trial 3 (sandbox-scene.ts): ERP, distance, free-space loss and excess loss per station
    const stored: Record<string, number> = { 'fm-89.3': -33.9, 'fm-96.9': -37.5, 'fm-99.1': -33.6, 'fm-101.1': -48.8, 'fm-103.5': -60.8, [BULLETIN]: -77.2 };
    for (const s of SANDBOX_SCENE) expect(s.levelDbm, s.id).toBe(stored[s.id]);
  });

  it('(a) the default bench shows each station at its budgeted port level, within 0.5 dB', () => {
    const m = HamStationManager.createForTest(structuredClone(openBenchAntennas.stationFactory(openBenchAntennas.defaultParams)), { nowS: 0 });
    const t = antennaLevels(m, 'sdr', ALL, 146_550_000, null).stationTermsDb;
    for (const s of SANDBOX_SCENE) {
      const shown = s.levelDbm + (t[s.id] as number);
      expect(Math.abs(shown - (LEGACY_DBM[s.id] as number)), s.id).toBeLessThan(0.5);
    }
  });

  it('(b) turning a horizontal dipole end-on to a station drops it by the pattern null; a station 45 degrees off it does not move', () => {
    // Broadside on 99.1 (az 40) first, then end-on (axis points at it)
    const broad = terms(dipoleBench({ azDeg: 40 }));
    const end = terms(dipoleBench({ azDeg: 130 }));
    const drop = (broad[FM_97] as number) - (end[FM_97] as number);
    // The dipole pattern is floored at 0.03 in field: about 30 dB down at the null (antenna-model.ts), plus the polarisation change from the
    // axis geometry is not modelled, so the drop is the pattern's own null depth
    expect(drop).toBeGreaterThan(25);
    expect(drop).toBeLessThan(40);
    // 101.1 is at az 85, 45 degrees from 99.1: the angle between its bearing and the dipole axis is 45 degrees for both settings
    expect(Math.abs((broad[FM_97B] as number) - (end[FM_97B] as number))).toBeLessThan(1);
  });

  it('(c) vertical against horizontal costs the cross-polar figure on the bulletin; FM stations cost at most 3 dB', () => {
    const vert = terms(dipoleBench({ orientation: 'vertical' }));
    const horiz = terms(dipoleBench({ orientation: 'horizontal', azDeg: 120 }));
    // Same gain toward the bulletin (broadside to az 120 for the horizontal one; vertical is omnidirectional): compare through the polarisation alone
    const bulletinVert = vert[BULLETIN] as number;
    const bulletinHoriz = horiz[BULLETIN] as number;
    expect(bulletinVert - bulletinHoriz).toBeGreaterThan(19);
    expect(bulletinVert - bulletinHoriz).toBeLessThan(21);
    for (const s of SANDBOX_SCENE.filter((v) => v.id !== BULLETIN)) {
      const v = vert[s.id] as number;
      const hAz = dipoleBench({ orientation: 'horizontal', azDeg: s.bearing?.azDeg ?? 0 });
      const hz = terms(hAz, [geo(s.id)])[s.id] as number;
      // Same pattern gain toward the station (vertical dipole omni; horizontal is broadside to it), so the difference is the polarisation
      expect(Math.abs(v - hz), s.id).toBeLessThan(3.1);
    }
  });

  it('(d) a dipole cut off its frequency loses the mismatch loss', () => {
    const tuned = dipoleBench({ orientation: 'vertical', elementLengthsM: [0.49, 0.49] });
    const cut = dipoleBench({ orientation: 'vertical', elementLengthsM: [0.7, 0.7] });
    const f = 146_550_000;
    const a = tuned.m.device('sdr-ant')?.antenna;
    const b = cut.m.device('sdr-ant')?.antenna;
    expect(a && b).toBeTruthy();
    const dt = (terms(tuned, [geo(BULLETIN)])[BULLETIN] as number) - (terms(cut, [geo(BULLETIN)])[BULLETIN] as number);
    expect(f).toBe(146_550_000);
    expect(dt).toBeGreaterThan(1);
  });

  it('(e) with the antenna disconnected every station sits at the leakage level', () => {
    // The antenna not plugged into the feed line: the line ends open
    const h = harness(baseConfig({ connections: baseConnections().filter((c) => c.id !== 'sdr-feed') }));
    const t = terms(h);
    for (const s of SANDBOX_SCENE) expect(t[s.id], s.id).toBe(NO_ANTENNA_LEAKAGE_DB);
    expect(NO_ANTENNA_LEAKAGE_DB).toBe(-60);
  });

  it('(g) the real-sample term is never above 0 dB', () => {
    expect(realSampleTermDb(3, 0)).toBe(0);
    expect(realSampleTermDb(-4, 0)).toBe(-4);
    const ref = HamStationManager.createForTest(structuredClone(baseConfig()), { nowS: 0 });
    const better = antennaLevels(ref, 'sdr', [], 146_550_000, ref).realSamplesDb;
    expect(better).toBe(0);
    const h = harness(baseConfig({ devices: baseDevices().map((d) => (d.id === 'sdr-coax' ? { ...d, coax: { type: 'rg58' as const, length: 60, unit: 'm' as const } } : d)) }));
    const worse = antennaLevels(h.m, 'sdr', [], 146_550_000, ref).realSamplesDb;
    expect(worse).toBeLessThan(0);
    // Without a reference there is no term
    expect(antennaLevels(h.m, 'sdr', [], 146_550_000, null).realSamplesDb).toBe(0);
    expect(nonDirectionalTermDb({ elements: [], loadGamma: { re: 0, im: 0 }, totalLossDb: 0 } as never, undefined)).toBe(NO_ANTENNA_LEAKAGE_DB);
  });

  it('(h) the same seed and bench state give the same terms and the same rendered samples', () => {
    const run = (): number[] => {
      const r = new SceneRenderer(SANDBOX_SCENE, tracks, 5);
      r.setStationTerms(terms(dipoleBench({ azDeg: 40 })));
      const out = new Float32Array(2 * 4096);
      r.render(out, 4096, 0, CENTRE, RATE);

      return [terms(dipoleBench({ azDeg: 40 }))[FM_97] as number, ...Array.from(out.slice(0, 64))];
    };
    expect(run()).toEqual(run());
  }, 30_000); // renders real blocks; the 5 s default fails on a loaded machine
});

describe('the term applied at the single amplitude point', () => {
  const power = (term: number): number => {
    const r = new SceneRenderer(SANDBOX_SCENE, tracks, 5);
    r.setStationTerms({ [FM_97]: term });
    const out = new Float32Array(2 * 8192);
    r.render(out, 8192, 0, CENTRE, RATE);
    let p = 0;
    for (let i = 0; i < out.length; i++) p += (out[i] as number) ** 2;

    return p;
  };

  it('(f) a lower term lowers the station by the same dB, in the simulated radio and the hybrid renderer alike', () => {
    const d = 10 * Math.log10(power(0) / power(-10));
    expect(d).toBeGreaterThan(8);
    expect(d).toBeLessThan(10.5);
  }, 30_000); // renders real blocks; the 5 s default fails on a loaded machine

  it('ramps a change over about 50 ms and snaps the first table', () => {
    const r = new SceneRenderer(SANDBOX_SCENE, tracks, 5);
    const out = new Float32Array(2 * 1024);
    r.setStationTerms({ [FM_97]: -5 });
    r.render(out, 1024, 0, CENTRE, RATE);
    expect(r.termDbOf(FM_97)).toBe(-5);
    r.setStationTerms({ [FM_97]: -20 });
    r.render(out, 1024, 1024, CENTRE, RATE);
    expect(r.termDbOf(FM_97)).toBeLessThan(0);
    expect(r.termDbOf(FM_97)).toBeGreaterThan(-20);
    r.render(new Float32Array(2 * 12_000), 12_000, 2048, CENTRE, RATE);
    expect(r.termDbOf(FM_97)).toBeCloseTo(-20, 1);
  });
});

describe('the engine client', () => {
  it('(g) keeps the real-sample term at or below 0 dB and off until set', () => {
    const deps: EngineDeps = {
      createIoWorker: () => ({}) as never,
      createDspWorker: () => ({}) as never,
      wasmBaseUrl: 'http://x/sdr/',
      requestHackrf: async () => true,
      now: () => 0,
    };
    const e = new SdrEngine(deps);
    expect(e.antennaLevels).toBeNull();
    e.setAntennaLevels({ stationTermsDb: { a: -3 }, realSamplesDb: 5 });
    expect(e.antennaLevels?.realSamplesDb).toBeLessThanOrEqual(0);
  });
});
