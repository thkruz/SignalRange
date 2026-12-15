import { evaluateReception } from '@app/ham/radio/reception-model';
import { describe, expect, it } from 'vitest';
import { emission, receiver, SDR_PROFILE } from './fixtures';

/**
 * An FM neighbour 12.5 kHz away has a 16 kHz occupied width, so the part of its spectrum inside a 15 kHz
 * receive filter (about 9 percent of its power, -10 dB) still reaches the discriminator. A real wideband
 * receiver on a 12.5 kHz channel grid hears the same thing: adjacent-channel rejection comes from a filter
 * narrower than the neighbour's occupied width, and a neighbour stronger than the capture margin
 * (in-filter power) takes over. The model counts it by in-filter power, which is the physical behaviour.
 */
function wantedAt(spacingHz: number, neighbourExtraDb: number, filterHz: number) {
  const wanted = emission({ id: 'w', freqHz: 146_550_000 });
  const neighbour = emission({ id: 'n', sourceId: 'n', freqHz: 146_550_000 + spacingHz, erpDbm: 37 + neighbourExtraDb });
  const rx = receiver(SDR_PROFILE, { vfoMHz: 146.55, mode: 'FM', filterHz, squelch: 0 });

  return evaluateReception(rx, [wanted, neighbour], {}).find((r) => r.emissionId === 'w');
}

describe('adjacent FM channel in the receive passband', () => {
  it('an equal-strength neighbour 12.5 kHz away does not disturb a 15 kHz filter (its in-filter share is about 10 dB down)', () => {
    expect(wantedAt(12_500, 0, 15_000)?.intelligibility).toBeCloseTo(1, 2);
  });

  it('a neighbour 4 dB stronger partly degrades the wanted voice and 10 dB stronger takes over', () => {
    const four = wantedAt(12_500, 4, 15_000);
    expect(four?.impairments).toContain('collision');
    expect(four?.intelligibility).toBeCloseTo(0.6, 2);
    expect(wantedAt(12_500, 10, 15_000)?.intelligibility).toBeLessThan(0.15);
  });

  it('opening the filter to 25 kHz lets the same neighbour in at equal strength', () => {
    expect(wantedAt(12_500, 0, 25_000)?.intelligibility).toBeLessThan(0.15);
  });

  it('a neighbour 25 kHz away is outside a 15 kHz filter whatever its strength', () => {
    expect(wantedAt(25_000, 20, 15_000)?.intelligibility).toBeCloseTo(1, 2);
  });
});
