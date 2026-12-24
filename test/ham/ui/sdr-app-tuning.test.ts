import { defaultStepHz, effectiveStepHz, formatStep, parseFrequencyEntry, readEngineMeter, stepTune, TUNING_STEPS_HZ } from '../../../src/ham/ui/bench/sdr-app-tuning';

const hzOf = (text: string, range?: { min: number; max: number }): number | string => {
  const r = parseFrequencyEntry(text, range);

  return 'hz' in r ? r.hz : r.message;
};

describe('parseFrequencyEntry', () => {
  it.each([
    ['98.3 MHz', 98_300_000],
    ['98,3 MHz', 98_300_000],
    ['98.3M', 98_300_000],
    ['7074 kHz', 7_074_000],
    ['7074k', 7_074_000],
    ['7.074,5 kHz', null],
    ['1.296 GHz', 1_296_000_000],
    ['1,296g', 1_296_000_000],
    ['146520000 Hz', 146_520_000],
    ['990 khz', 990_000],
  ])('reads %s', (text, hz) => {
    if (hz === null) expect(typeof hzOf(text)).toBe('string');
    else expect(hzOf(text)).toBe(hz);
  });

  it('keeps the game rule for a bare number: under 3000 MHz, under 3 000 000 kHz, else Hz', () => {
    expect(hzOf('146.52')).toBe(146_520_000);
    expect(hzOf('990')).toBe(990_000_000);
    expect(hzOf('146520')).toBe(146_520_000);
    expect(hzOf('146520000')).toBe(146_520_000);
  });

  it('rejects text and zero with a message', () => {
    for (const t of ['', 'abc', '0 MHz', '98.3 parsecs', '-5']) expect(typeof hzOf(t)).toBe('string');
  });

  it('rejects an out-of-range entry and names the limits', () => {
    const range = { min: 1, max: 1766 };
    const msg = hzOf('990 kHz', range);
    expect(msg).toContain('outside');
    expect(msg).toContain('1 to 1766 MHz');
    expect(hzOf('2.4 GHz', range)).toContain('2.4 GHz');
    expect(hzOf('98.3 MHz', range)).toBe(98_300_000);
  });
});

describe('tuning step', () => {
  it('offers the specified steps', () => {
    expect([...TUNING_STEPS_HZ]).toEqual([1, 10, 100, 1000, 5000, 6250, 25_000 / 3, 9000, 10_000, 12_500, 25_000, 100_000, 200_000, 1_000_000]);
    expect(formatStep(6250)).toBe('6.25 kHz');
    expect(formatStep(25_000 / 3)).toBe('8.33 kHz');
    expect(formatStep(1_000_000)).toBe('1 MHz');
    expect(formatStep(10)).toBe('10 Hz');
  });

  it('defaults by band and mode', () => {
    expect(defaultStepHz(98.3e6, 'FM')).toBe(100_000);
    expect(defaultStepHz(121.5e6, 'AM')).toBe(25_000);
    expect(defaultStepHz(146.52e6, 'FM')).toBe(12_500);
    expect(defaultStepHz(446e6, 'FM')).toBe(12_500);
    expect(defaultStepHz(7.074e6, 'USB')).toBe(100);
    expect(defaultStepHz(7.074e6, 'LSB')).toBe(100);
    expect(defaultStepHz(7.03e6, 'CW')).toBe(10);
    expect(defaultStepHz(9.5e6, 'AM')).toBe(5000);
    expect(defaultStepHz(14.074e6, 'FT8')).toBe(1000);
  });

  it('uses the operator choice over the default', () => {
    expect(effectiveStepHz(null, 98.3e6, 'FM')).toBe(100_000);
    expect(effectiveStepHz(25_000, 98.3e6, 'FM')).toBe(25_000);
  });

  it('steps from where the radio is, or to the grid first when snapping', () => {
    expect(stepTune(98_310_000, 100_000, 1, false)).toBe(98_410_000);
    expect(stepTune(98_310_000, 100_000, 1, true)).toBe(98_400_000);
    expect(stepTune(98_310_000, 100_000, -1, true)).toBe(98_300_000);
    expect(stepTune(98_300_000, 100_000, 1, true)).toBe(98_400_000);
    expect(stepTune(98_300_000, 100_000, -1, true)).toBe(98_200_000);
    expect(stepTune(50, 100, -1, false)).toBe(0);
  });

  it('snaps to the airband 25 kHz / 3 grid in whole Hz, and 118.000, 118.008333 and 118.025 MHz are fixed points', () => {
    const step = 25_000 / 3;
    // Fixed points: snapping a channel centre leaves it where it is (stepping from it moves a whole channel)
    for (const hz of [118_000_000, 118_008_333, 118_025_000]) {
      expect(Number.isInteger(hz)).toBe(true);
      expect(Math.round(Math.round(hz / step) * step)).toBe(hz);
    }
    expect(stepTune(118_000_000, step, 1, true)).toBe(118_008_333);
    expect(stepTune(118_008_333, step, 1, true)).toBe(118_016_667);
    expect(stepTune(118_016_667, step, 1, true)).toBe(118_025_000);
    expect(stepTune(118_025_000, step, -1, true)).toBe(118_016_667);
    expect(stepTune(118_008_333, step, -1, true)).toBe(118_000_000);
    // Off the grid it goes to the nearest channel in the direction of travel first
    expect(stepTune(118_003_000, step, 1, true)).toBe(118_008_333);
    expect(stepTune(118_003_000, step, -1, true)).toBe(118_000_000);
  });
});

describe('readEngineMeter', () => {
  const diag = (receiver: Record<string, unknown> | null) => ({ dsp: receiver ? { receiver } : null }) as never;

  it('reads power and the engine noise figure', () => {
    expect(readEngineMeter(diag({ active: true, powerDbfs: -42, noiseDbfs: -90, noiseMeasured: true }))).toEqual({ powerDbfs: -42, noiseDbfs: -90, noiseMeasured: true });
    // The engine's default floor is reported with the flag down
    expect(readEngineMeter(diag({ active: true, powerDbfs: -42, noiseDbfs: -62, noiseMeasured: false }))).toEqual({ powerDbfs: -42, noiseDbfs: -62, noiseMeasured: false });
    expect(readEngineMeter(diag({ active: true, powerDbfs: -42, noiseDbfs: null })).noiseDbfs).toBeNull();
    expect(readEngineMeter(diag(null)).powerDbfs).toBeNull();
    expect(readEngineMeter(diag({ active: false, powerDbfs: -42 })).powerDbfs).toBeNull();
  });
});
