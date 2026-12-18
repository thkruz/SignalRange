import {
  describeResult,
  MAX_TONE_LEVEL_DBM,
  MIN_TONE_LEVEL_DBM,
  NO_TRANSMISSION_TEXT,
  runTwoToneExercise,
  type ToneOutcome,
} from '@app/ham/instruments/experiments/two-tone-filter';
import * as fx from '@app/ham/instruments/fixtures/synthetic-networks';
import { importNetworkFile } from '@app/ham/instruments/import-network-file';
import { fourTermSampleAt, gridHertz } from '@app/ham/instruments/network-measurement';
import { serializeNetworkTrace } from '@rftk/network';
import { describe, expect, it } from 'vitest';
import { ALL4, dbm, expected, FIXTURE_NAMES, FORWARD_ONLY, hz, IMPORTED_AT, loadFixture, prng } from './helpers';

const MHZ = 1e6;
const outputOf = (o: ToneOutcome): number => {
  if (o.kind !== 'level') {
    throw new Error('expected a level');
  }
  return o.output as number;
};
const lossOf = (o: ToneOutcome): number => {
  if (o.kind !== 'level') {
    throw new Error('expected a level');
  }
  return o.insertionLoss as number;
};
const rowAt = (name: string, fHz: number) => {
  const r = expected[name]?.find((x) => x.fHz === fHz);
  if (!r) {
    throw new Error(`no expected row ${name} ${fHz}`);
  }
  return r;
};

describe('the 30 dB example', () => {
  it('a -10 dBm tone through the 30 dB pad is -40 dBm to 1e-9 dB', () => {
    const m = loadFixture('SYNTHETIC_PAD_30DB_S2P');
    // Closed form: |S21| = 10^(-30/20), so gain = 20 log10 |S21| = -30 dB exactly; -10 + -30 = -40.
    const r = runTwoToneExercise(m, { frequency: hz(145 * MHZ), level: dbm(-10) }, { frequency: hz(100 * MHZ), level: dbm(-20) });
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect(Math.abs(outputOf(r.toneA) - -40)).toBeLessThan(1e-9);
      expect(Math.abs(lossOf(r.toneA) - 30)).toBeLessThan(1e-9);
      expect(Math.abs(outputOf(r.toneB) - -50)).toBeLessThan(1e-9);
    }
  });
});

describe('matched through', () => {
  it('leaves both levels unchanged at every grid point', () => {
    const m = loadFixture('SYNTHETIC_MATCHED_THROUGH_S2P');
    for (const f of gridHertz(m)) {
      const r = runTwoToneExercise(m, { frequency: f, level: dbm(-23.5) }, { frequency: f, level: dbm(4) });
      expect(r.ok).toBe(true);
      if (r.ok === true) {
        expect(Math.abs(outputOf(r.toneA) - -23.5)).toBeLessThan(1e-12);
        expect(Math.abs(outputOf(r.toneB) - 4)).toBeLessThan(1e-12);
        expect(Math.abs(lossOf(r.toneA))).toBeLessThan(1e-12);
      }
    }
  });
});

describe('asymmetric full network', () => {
  const m = loadFixture('SYNTHETIC_ASYMMETRIC_S2P');
  const f = 145 * MHZ;
  const tone = { frequency: hz(f), level: dbm(-10) };

  it('forward uses S21 and reverse uses S12, and they differ', () => {
    const row = rowAt('SYNTHETIC_ASYMMETRIC_S2P', f);
    const fwd = runTwoToneExercise(m, tone, tone, 'forward');
    const rev = runTwoToneExercise(m, tone, tone, 'reverse');
    expect(fwd.ok && rev.ok).toBe(true);
    if (fwd.ok === true && rev.ok === true) {
      expect(fwd.channel).toBe('s21');
      expect(rev.channel).toBe('s12');
      expect(Math.abs(outputOf(fwd.toneA) - (-10 + (row.s21Db as number)))).toBeLessThan(1e-9);
      expect(Math.abs(outputOf(rev.toneA) - (-10 + (row.s12Db as number)))).toBeLessThan(1e-9);
      // |S21| = 0.5 (-6.02 dB), |S12| = 0.1 (-20 dB): about 14 dB apart.
      expect(outputOf(fwd.toneA) - outputOf(rev.toneA)).toBeGreaterThan(13.9);
    }
  });

  it('the four-term sample keeps S12 apart from S21 and S22 apart from S11', () => {
    const r = fourTermSampleAt(m, hz(f));
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect(Math.hypot(r.sample.s21.re, r.sample.s21.im)).toBeCloseTo(0.5, 12);
      expect(Math.hypot(r.sample.s12.re, r.sample.s12.im)).toBeCloseTo(0.1, 12);
      expect(r.sample.s22).not.toEqual(r.sample.s11);
    }
  });
});

describe('missing channels', () => {
  it('one-path file: forward two-tone works, reverse and every four-term operation are refused with a typed reason', () => {
    const m = loadFixture('SYNTHETIC_ONE_PATH_S2P');
    expect(m.trace.presentChannels).toEqual(['s11', 's21']);
    const t = { frequency: hz(145 * MHZ), level: dbm(-10) };
    const fwd = runTwoToneExercise(m, t, t);
    expect(fwd.ok).toBe(true);
    if (fwd.ok === true) {
      expect(Math.abs(outputOf(fwd.toneA) - (-10 + (rowAt('SYNTHETIC_ONE_PATH_S2P', 145 * MHZ).s21Db as number)))).toBeLessThan(1e-9);
    }
    const rev = runTwoToneExercise(m, t, t, 'reverse');
    expect(rev.ok === false && rev.refusal.code).toBe('channel-absent');
    const four = fourTermSampleAt(m, hz(145 * MHZ));
    expect(four.ok).toBe(false);
    if (four.ok === false) {
      expect(four.code).toBe('channels-absent');
      expect(four.message.length).toBeGreaterThan(0);
    }
  });

  it('a file whose channels were not declared is marked undeclared and four-term is refused; forward still works', () => {
    const r = importNetworkFile({ text: fx.SYNTHETIC_BANDPASS_S2P, format: { kind: 'touchstone', portCount: 2 }, importedAtIso: IMPORTED_AT });
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect(r.channelsDeclared).toBe(false);
      expect(r.measurement.trace.channelsDeclared).toBe(false);
      const four = fourTermSampleAt(r.measurement, hz(145 * MHZ));
      expect(four.ok === false && four.code).toBe('channels-undeclared');
      expect(r.measurement.envelope.source).toBe('recorded');
    }
  });

  it('declaring all four channels allows the four-term sample', () => {
    const m = loadFixture('SYNTHETIC_BANDPASS_S2P');
    expect(m.trace.channelsDeclared).toBe(true);
    expect(fourTermSampleAt(m, hz(145 * MHZ)).ok).toBe(true);
  });

  it('declaring a channel the file lacks, and unparseable text, are refused as typed results', () => {
    const forwardOnly = importNetworkFile({
      text: fx.SYNTHETIC_ONE_PATH_S2P,
      format: { kind: 'touchstone', portCount: 2 },
      measuredChannels: FORWARD_ONLY,
      importedAtIso: IMPORTED_AT,
    });
    expect(forwardOnly.ok).toBe(true);
    if (forwardOnly.ok === true) {
      const json = serializeNetworkTrace(forwardOnly.measurement.trace);
      const bad = importNetworkFile({ text: json, format: { kind: 'native-json' }, measuredChannels: ['s11', 's12'], importedAtIso: IMPORTED_AT });
      expect(bad.ok === false && bad.code).toBe('channels-not-in-file');
    }
    const garbage = importNetworkFile({ text: 'not a touchstone file', format: { kind: 'touchstone', portCount: 2 }, importedAtIso: IMPORTED_AT });
    expect(garbage.ok === false && garbage.code).toBe('parse-failed');
  });

  it('native JSON import: undeclared stays undeclared, declared only when the caller says so', () => {
    const undeclared = importNetworkFile({ text: fx.SYNTHETIC_BANDPASS_S2P, format: { kind: 'touchstone', portCount: 2 }, importedAtIso: IMPORTED_AT });
    expect(undeclared.ok).toBe(true);
    if (undeclared.ok === true) {
      const json = serializeNetworkTrace(undeclared.measurement.trace);
      const again = importNetworkFile({ text: json, format: { kind: 'native-json' }, importedAtIso: IMPORTED_AT });
      expect(again.ok && again.channelsDeclared).toBe(false);
      const stated = importNetworkFile({ text: json, format: { kind: 'native-json' }, measuredChannels: ALL4, importedAtIso: IMPORTED_AT });
      expect(stated.ok && stated.channelsDeclared).toBe(true);
      expect(stated.ok && fourTermSampleAt(stated.measurement, hz(145 * MHZ)).ok).toBe(true);
    }
  });
});

describe('nulls', () => {
  const m = loadFixture('SYNTHETIC_NULL_S2P');
  const good = { frequency: hz(145 * MHZ), level: dbm(-10) };
  const atNull = { frequency: hz(150 * MHZ), level: dbm(-10) };

  it('reports "no measurable transmission" and no numeric level at an exact S21 null', () => {
    const r = runTwoToneExercise(m, good, atNull);
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect(r.toneB.kind).toBe('no-measurable-transmission');
      expect(Object.keys(r.toneB)).not.toContain('output');
      expect(JSON.stringify(r.toneB)).toContain(NO_TRANSMISSION_TEXT);
      expect(r.toneA.kind).toBe('level');
    }
  });

  it('a null in reverse is not a null: S12 is 0.8 there', () => {
    const r = runTwoToneExercise(m, atNull, atNull, 'reverse');
    expect(r.ok && r.toneA.kind).toBe('level');
  });

  it('the description says so and never prints -Infinity or a huge number', () => {
    const lines = describeResult(runTwoToneExercise(m, good, atNull));
    const text = lines.join('\n');
    expect(text).toContain(NO_TRANSMISSION_TEXT);
    expect(text).not.toMatch(/infinity|nan|e\+\d/iu);
    expect(text).toContain('Tone B was blocked completely.');
  });

  it('both tones at the null', () => {
    const r = runTwoToneExercise(m, atNull, atNull);
    expect(r.ok && r.toneA.kind === 'no-measurable-transmission' && r.toneB.kind === 'no-measurable-transmission').toBe(true);
    expect(describeResult(r).join('\n')).toContain('Both tones were blocked completely.');
  });
});

describe('blocked extrapolation', () => {
  const m = loadFixture('SYNTHETIC_BANDPASS_S2P');
  const ok = { frequency: hz(145 * MHZ), level: dbm(-10) };
  const code = (f: number): string | undefined => {
    const r = runTwoToneExercise(m, ok, { frequency: hz(f), level: dbm(-10) });
    return r.ok === false ? r.refusal.code : undefined;
  };

  it('below the first point, above the last, and between points are refused', () => {
    expect(code(99 * MHZ)).toBe('below-measured-grid');
    expect(code(100 * MHZ * (1 - 1e-9))).toBe('below-measured-grid');
    expect(code(201 * MHZ)).toBe('above-measured-grid');
    expect(code(200 * MHZ * (1 + 1e-9))).toBe('above-measured-grid');
    expect(code(147.5 * MHZ)).toBe('between-measured-points');
    expect(code(145.000145 * MHZ)).toBe('between-measured-points');
  });

  it('a point just off a grid point by more than the library tolerance (1e-9 relative) is refused, not snapped', () => {
    expect(code(145 * MHZ * (1 + 1e-9))).toBe('between-measured-points');
    expect(code(145 * MHZ * (1 - 1e-9))).toBe('between-measured-points');
  });

  it('one ulp off a grid point is the same point under the library tolerance (1e-12 relative) and gives that point exactly', () => {
    const f = 145 * MHZ;
    const ulp = f * 2 ** -52;
    for (const g of [f + ulp, f - ulp]) {
      const r = runTwoToneExercise(m, { frequency: hz(g), level: dbm(-10) }, ok);
      expect(r.ok).toBe(true);
      if (r.ok === true) {
        expect(Math.abs(outputOf(r.toneA) - (-10 + (rowAt('SYNTHETIC_BANDPASS_S2P', f).s21Db as number)))).toBeLessThan(1e-9);
      }
    }
  });

  it('refusals name the tone and give no numeric result', () => {
    const r = runTwoToneExercise(m, { frequency: hz(99 * MHZ), level: dbm(0) }, ok);
    expect(r.ok).toBe(false);
    if (r.ok === false) {
      expect(r.refusal.tone).toBe('A');
      expect(Object.keys(r)).not.toContain('toneA');
    }
    expect(describeResult(r)[0]).toContain('Not computed');
  });
});

describe('non-finite and out-of-range inputs', () => {
  const m = loadFixture('SYNTHETIC_BANDPASS_S2P');
  const good = { frequency: hz(145 * MHZ), level: dbm(-10) };
  it.each([
    ['NaN frequency', Number.NaN, -10, 'frequency-not-finite'],
    ['Infinity frequency', Number.POSITIVE_INFINITY, -10, 'frequency-not-finite'],
    ['-Infinity frequency', Number.NEGATIVE_INFINITY, -10, 'frequency-not-finite'],
    ['zero frequency', 0, -10, 'frequency-not-positive'],
    ['negative frequency', -145e6, -10, 'frequency-not-positive'],
    ['NaN level', 145e6, Number.NaN, 'level-not-finite'],
    ['Infinity level', 145e6, Number.POSITIVE_INFINITY, 'level-not-finite'],
    ['-Infinity level', 145e6, Number.NEGATIVE_INFINITY, 'level-not-finite'],
    ['level just above the maximum', 145e6, MAX_TONE_LEVEL_DBM + 0.001, 'level-out-of-range'],
    ['level just below the minimum', 145e6, MIN_TONE_LEVEL_DBM - 0.001, 'level-out-of-range'],
  ])('refuses %s on tone B', (_n, f, p, expectedCode) => {
    const r = runTwoToneExercise(m, good, { frequency: hz(f), level: dbm(p) });
    expect(r.ok).toBe(false);
    if (r.ok === false) {
      expect(r.refusal.code).toBe(expectedCode);
      expect(r.refusal.tone).toBe('B');
    }
  });
  it('accepts the exact limits', () => {
    expect(runTwoToneExercise(m, { frequency: hz(145e6), level: dbm(MAX_TONE_LEVEL_DBM) }, { frequency: hz(145e6), level: dbm(MIN_TONE_LEVEL_DBM) }).ok).toBe(true);
  });
});

describe('lesson step description', () => {
  it('says which tone was attenuated more and by how much, from the independent reference numbers', () => {
    const m = loadFixture('SYNTHETIC_BANDPASS_S2P');
    const a = rowAt('SYNTHETIC_BANDPASS_S2P', 145 * MHZ);
    const b = rowAt('SYNTHETIC_BANDPASS_S2P', 120 * MHZ);
    const more = (a.s21Db as number) - (b.s21Db as number);
    const lines = describeResult(runTwoToneExercise(m, { frequency: hz(145 * MHZ), level: dbm(-10) }, { frequency: hz(120 * MHZ), level: dbm(-10) }));
    expect(lines.join('\n')).toContain(`Tone B was attenuated ${more.toFixed(1)} dB more than tone A.`);
    expect(lines.join('\n')).toContain('does not model intermodulation');
    const swapped = describeResult(runTwoToneExercise(m, { frequency: hz(120 * MHZ), level: dbm(-10) }, { frequency: hz(145 * MHZ), level: dbm(-10) }));
    expect(swapped.join('\n')).toContain(`Tone A was attenuated ${more.toFixed(1)} dB more than tone B.`);
  });
  it('says both tones were attenuated equally when they are', () => {
    const m = loadFixture('SYNTHETIC_PAD_30DB_S2P');
    const t = { frequency: hz(145 * MHZ), level: dbm(-10) };
    expect(describeResult(runTwoToneExercise(m, t, { frequency: hz(100 * MHZ), level: dbm(-10) })).join('\n')).toContain('same amount');
  });
});

describe('property tests (seeded table tests; fast-check is not a dependency)', () => {
  const rand = prng(20261218);
  const names = FIXTURE_NAMES;

  it('every fixture, random grid points and levels: output = input + reference gain, or null where the reference is null', () => {
    for (let i = 0; i < 400; i++) {
      const name = names[Math.floor(rand() * names.length)] as string;
      const m = loadFixture(name);
      const rows = expected[name] as (typeof expected)[string];
      const ra = rows[Math.floor(rand() * rows.length)] as (typeof rows)[number];
      const rb = rows[Math.floor(rand() * rows.length)] as (typeof rows)[number];
      const pa = MIN_TONE_LEVEL_DBM + rand() * (MAX_TONE_LEVEL_DBM - MIN_TONE_LEVEL_DBM);
      const pb = MIN_TONE_LEVEL_DBM + rand() * (MAX_TONE_LEVEL_DBM - MIN_TONE_LEVEL_DBM);
      const r = runTwoToneExercise(m, { frequency: hz(ra.fHz), level: dbm(pa) }, { frequency: hz(rb.fHz), level: dbm(pb) });
      expect(r.ok).toBe(true);
      if (r.ok === true) {
        for (const [o, row, p] of [
          [r.toneA, ra, pa],
          [r.toneB, rb, pb],
        ] as const) {
          if (row.s21Db === null) {
            expect(o.kind).toBe('no-measurable-transmission');
          } else {
            expect(o.kind).toBe('level');
            expect(Math.abs(outputOf(o) - (p + row.s21Db))).toBeLessThan(1e-9);
            expect(Math.abs(lossOf(o) + row.s21Db)).toBeLessThan(1e-9);
          }
        }
      }
    }
  });

  it('tones are independent: swapping the tone order swaps the outcomes, and tone B never changes tone A', () => {
    const m = loadFixture('SYNTHETIC_BANDPASS_S2P');
    const rows = expected.SYNTHETIC_BANDPASS_S2P as (typeof expected)[string];
    for (let i = 0; i < 200; i++) {
      const fa = (rows[Math.floor(rand() * rows.length)] as (typeof rows)[number]).fHz;
      const fb = (rows[Math.floor(rand() * rows.length)] as (typeof rows)[number]).fHz;
      const pa = -80 + rand() * 80;
      const pb = -80 + rand() * 80;
      const a = { frequency: hz(fa), level: dbm(pa) };
      const b = { frequency: hz(fb), level: dbm(pb) };
      const ab = runTwoToneExercise(m, a, b);
      const ba = runTwoToneExercise(m, b, a);
      const alone = runTwoToneExercise(m, a, a);
      if (ab.ok === true && ba.ok === true && alone.ok === true) {
        expect(ab.toneA).toEqual(ba.toneB);
        expect(ab.toneB).toEqual(ba.toneA);
        expect(ab.toneA).toEqual(alone.toneA);
      } else {
        throw new Error('unexpected refusal');
      }
    }
  });

  it('raising an input level by x dB raises the output by x dB (linear small-signal), and a level is never NaN', () => {
    const m = loadFixture('SYNTHETIC_BANDPASS_S2P');
    for (let i = 0; i < 200; i++) {
      const p = -100 + rand() * 100;
      const x = rand() * 20;
      const t = (q: number) => ({ frequency: hz(140 * MHZ), level: dbm(q) });
      const lo = runTwoToneExercise(m, t(p), t(p));
      const hi = runTwoToneExercise(m, t(p + x), t(p + x));
      if (lo.ok === true && hi.ok === true) {
        expect(Number.isNaN(outputOf(lo.toneA))).toBe(false);
        expect(Math.abs(outputOf(hi.toneA) - outputOf(lo.toneA) - x)).toBeLessThan(1e-9);
        expect(lossOf(hi.toneA)).toBe(lossOf(lo.toneA));
      } else {
        throw new Error('unexpected refusal');
      }
    }
  });

  it('random off-grid frequencies are always refused with a grid code, never given a level', () => {
    const m = loadFixture('SYNTHETIC_BANDPASS_S2P');
    const grid = m.trace.frequenciesHz;
    for (let i = 0; i < 400; i++) {
      const f = 50e6 + rand() * 200e6;
      if (grid.some((g) => Math.abs(g - f) / g < 1e-9)) {
        continue;
      }
      const r = runTwoToneExercise(m, { frequency: hz(145 * MHZ), level: dbm(-10) }, { frequency: hz(f), level: dbm(-10) });
      expect(r.ok).toBe(false);
      if (r.ok === false) {
        const exp = f < 100e6 ? 'below-measured-grid' : f > 200e6 ? 'above-measured-grid' : 'between-measured-points';
        expect(r.refusal.code).toBe(exp);
      }
    }
  });
});

describe('reference data sanity', () => {
  it('has all six fixtures and four declared channels except the one-path file', () => {
    expect(FIXTURE_NAMES.length).toBe(6);
    for (const n of FIXTURE_NAMES) {
      expect(loadFixture(n).trace.channelsDeclared).toBe(true);
    }
    expect(ALL4.length).toBe(4);
    expect(loadFixture('SYNTHETIC_BANDPASS_S2P').envelope.instrument.model).toBe('synthetic');
    expect(fx.SYNTHETIC_BANDPASS_S2P).toContain('SYNTHETIC');
  });
});
