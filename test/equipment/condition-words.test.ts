/**
 * @file condition-words.test - Every condition that KLGS can report has words for the player
 * @description The type of each list wants every code, so a new one in KLGS stops the type check here until it has a case.
 */
import { alarmText as agcText } from '@app/equipment/rf-front-end/agc-module/agc-module-core';
import { alarmText as bucText } from '@app/equipment/rf-front-end/buc-module/buc-module-core';
import { alarmText as gpsdoText } from '@app/equipment/rf-front-end/gpsdo-module/gpsdo-module-core';
import { alarmText as hpaText } from '@app/equipment/rf-front-end/hpa-module/hpa-module-core';
import type { AgcCondition, BucCondition, GpsdoCondition, HpaCondition } from '@klgs/equipment';

type Numbers<C extends { code: string }> = { [K in C['code']]: Omit<Extract<C, { code: K }>, 'code'> | Record<string, never> };

const AGC: Numbers<AgcCondition> = { 'agc.no-supply': {}, 'agc.noise-only': {}, 'agc.max-gain': { gainDb: 20 }, 'agc.min-gain': { gainDb: -20 } };
const BUC: Numbers<BucCondition> = {
  'buc.no-supply': {},
  'buc.acquiring-reference': {},
  'buc.not-locked': {},
  'buc.loopback': {},
  'buc.frequency-error': { errorHz: 1000 },
  'buc.near-saturation': { outputPowerDbm: 10 },
  'buc.over-temperature': { temperatureC: 80 },
  'buc.cooling-fault': { thermalOffsetC: 10, coolingFactor: 0.5 },
  'buc.high-current': { currentA: 3 },
  'buc.phase-noise-degraded': { phaseNoiseDbcHz: -60 },
};
const GPSDO: Numbers<GpsdoCondition> = {
  'gpsdo.no-supply': {},
  'gpsdo.not-locked': {},
  'gpsdo.gnss-lost': {},
  'gpsdo.self-test-failed': {},
  'gpsdo.holdover': { errorUs: 1 },
  'gpsdo.holdover-near-limit': { errorUs: 31 },
  'gpsdo.oven-temperature': { temperatureC: 90 },
};
/** These come to the player as an event or as the trip alarm, with words of their own */
const NOT_AN_ALARM = ['hpa.amplifying-noise', 'hpa.output-limited', 'hpa.high-power-trip'];
const HPA: Numbers<HpaCondition> = {
  'hpa.no-supply': {},
  'hpa.overdrive': { imdDbc: 20 },
  'hpa.alc-at-max-gain': {},
  'hpa.alc-at-min-gain': {},
  'hpa.no-buc-power': {},
  'hpa.over-temperature': { temperatureC: 90 },
  'hpa.amplifying-noise': {},
  'hpa.output-limited': {},
  'hpa.high-power-trip': {},
};

const row = (text: (condition: never) => string | null, conditions: object): [string, string | null][] =>
  Object.entries(conditions).map(([code, numbers]) => [code, text({ code, ...numbers } as never)]);

describe('the words of a condition', () => {
  const all = [...row(agcText, AGC), ...row(bucText, BUC), ...row(gpsdoText, GPSDO), ...row(hpaText, HPA)];

  it.each(all.filter(([code]) => !NOT_AN_ALARM.includes(code)))('%s has words', (code, words) => {
    expect(words).toMatch(/^[A-Z].{5,}$/u);
    expect(words).not.toContain(code);
    expect(words).not.toMatch(/undefined|NaN/u);
  });

  it('says that a unit gets no power', () => {
    expect(all.filter(([code]) => code.endsWith('.no-supply')).map(([, words]) => words)).toEqual([
      'AGC has no power',
      'BUC has no power',
      'GPSDO has no power',
      'HPA has no power',
    ]);
  });
});
