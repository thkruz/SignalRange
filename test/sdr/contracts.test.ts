import type { RfEnvironment } from '@klgs/rf-environment';
import { describe, expect, it } from 'vitest';
import { gradingApproach, type RadioProfile, type TrainingScenario, validateRadioProfile, validateTrainingScenario } from '../../src/sdr/contracts';

const profile = (): RadioProfile => ({
  schema: 'signalrange-radio-profile/1',
  id: 'p1',
  name: 'Bench HackRF',
  device: { kind: 'hackrf', serialHint: '21581247', sampleRateHz: 8e6, gains: { lna: 32, vga: 36 }, frequencyCorrectionPpm: 0, converterOffsetHz: 0 },
  receiver: { centerFrequencyHz: 98e6, vfos: [{ id: 'a', frequencyHz: 98.6e6, mode: 'wfm', filterHz: 200_000, squelchDb: null, volumeDb: -12, muted: false }] },
  calibrationProfileIds: [],
  memories: [{ name: 'Local FM', frequencyHz: 98.6e6, mode: 'wfm', filterHz: 200_000 }],
  display: { fftSize: 4096, averaging: 8, spanHz: 2e6, referenceLevelDb: 0, rangeDb: 100, waterfallRowsPerSecond: 20, palette: 'classic', outlineSynthetic: false },
});
const environment = (withReservation: boolean): RfEnvironment => ({
  schema: 'rftk-rf-environment/1',
  id: 'fm-986',
  name: 'Local FM with one replaced channel',
  timeline: { seed: 7, originS: 0 },
  physicalSources: [{ id: 'radio', kind: 'any', enabled: true }],
  recordedSources: [],
  assets: [],
  transmitters: [
    {
      id: 'sim',
      label: 'Training station',
      enabled: true,
      purpose: 'station',
      centerFrequencyHz: 98.6e6,
      occupiedBandwidthHz: 180_000,
      propagation: { type: 'received', powerDbm: -60 },
      modulation: { type: 'wfm', deviationHz: 75_000, preEmphasisUs: 75 },
      content: { type: 'tone', frequencyHz: 1000, level: 0.5 },
    },
  ],
  reservations: withReservation
    ? [
        {
          id: 'r986',
          label: '98.6 MHz',
          mode: 'replacement',
          enabled: true,
          centerFrequencyHz: 98.6e6,
          bandwidthHz: 240_000,
          transitionHz: 20_000,
          suppressionDb: 60,
          noise: { type: 'match-surrounding' },
          transmitterIds: ['sim'],
        },
      ]
    : [],
  composition: { outsideReservations: 'additive', overlap: 'merge', limiter: false },
});
const scenario = (over: Partial<TrainingScenario['grading']> = {}): TrainingScenario => ({
  schema: 'signalrange-training-scenario/1',
  id: 's1',
  title: 'Copy the training station',
  environment: { ref: 'fm-986' },
  instructions: ['Tune to 98.6 MHz.'],
  objectives: [{ id: 'tune', text: 'Tune within 5 kHz', check: { type: 'tuned-within', params: { hz: 5000 } } }],
  grading: {
    approach: 'default',
    conditions: { r986: { maxResidualDbc: -30, snrDb: { target: 25, toleranceDb: 5 } } },
    suspendedMessage: 'Grading is paused: the channel is not clean enough.',
    ...over,
  },
  assistance: { hints: [], panels: ['captions'] },
});

describe('radio profile', () => {
  it('validates and survives a JSON round trip on its own', () => {
    expect(validateRadioProfile(profile())).toEqual([]);
    expect(JSON.parse(JSON.stringify(profile()))).toEqual(profile());
  });
  it('refuses to carry a setting for a locked-off stage', () => {
    const p = profile();
    p.device.gains.amp = 14;
    expect(validateRadioProfile(p).map((i) => i.path)).toEqual(['device.gains.amp']);
  });
  it('needs a VFO and keeps only a short serial hint', () => {
    const p = profile();
    p.receiver.vfos = [];
    p.device.serialHint = '000000000000000046d067dc21581247';
    expect(validateRadioProfile(p).map((i) => i.path)).toEqual(['receiver.vfos', 'device.serialHint']);
  });
});

describe('training scenario', () => {
  it('refers to an environment without containing one, and round-trips', () => {
    expect(validateTrainingScenario(scenario(), environment(true))).toEqual([]);
    expect(JSON.parse(JSON.stringify(scenario()))).toEqual(scenario());
  });
  it('takes its grading approach from how the environment is composed', () => {
    expect(gradingApproach(scenario(), environment(true))).toBe('controlled-with-validation');
    expect(gradingApproach(scenario(), environment(false))).toBe('adaptive-or-ungraded');
  });
  it('may be stricter than the default but never looser', () => {
    expect(gradingApproach(scenario({ approach: 'ungraded' }), environment(true))).toBe('ungraded');
    const s = scenario({ approach: 'analytical', conditions: {} });
    expect(gradingApproach(s, environment(false))).toBe('adaptive-or-ungraded');
    expect(validateTrainingScenario(s, environment(false))).toEqual([expect.objectContaining({ level: 'warning', path: 'grading.approach' })]);
  });
  it('refuses a graded hybrid exercise that states no conditions to verify, and conditions for a missing reservation', () => {
    expect(validateTrainingScenario(scenario({ conditions: {} }), environment(true)).map((i) => i.path)).toEqual(['grading.conditions']);
    expect(validateTrainingScenario(scenario({ conditions: { nope: {} } }), environment(false)).map((i) => i.path)).toEqual(['grading.conditions.nope']);
  });
});
