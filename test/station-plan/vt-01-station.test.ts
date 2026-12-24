/**
 * @file vt-01-station.test - Release test: the KLGS connection check finds nothing new in the Vermont station as wired
 */
import type { Finding } from '@klgs/station-plan';
import { describe, expect, it } from 'vitest';
import { check, inWords, vt01 } from './check-station';

// The check takes the amplifier's saturation as the worst case. The station's protection is the drive limit, a setting
const UNDER_SATURATION = 'rated below what the amplifier could give at saturation; the ratings are assumed';

/** Warnings that are known and accepted, each by its code and the first port it names */
const APPROVED: Readonly<Record<string, string>> = {
  'rating-below-amplifier coupler:Main line, input': UNDER_SATURATION,
  'rating-below-amplifier hpa-waveguide:Joint with section A': UNDER_SATURATION,
  'rating-below-amplifier omt:Transmit port': UNDER_SATURATION,
  'rating-below-amplifier wg-section-a:Amplifier end': UNDER_SATURATION,
  'rating-below-amplifier wg-section-b:Amplifier end': UNDER_SATURATION,
};

const key = (f: Finding): string => `${f.code} ${f.ports[0]}`;
const words = (findings: Finding[]): string[] => findings.map((f) => inWords(f, vt01));

describe('the Vermont station, as wired', () => {
  const findings = check(vt01);

  it('has no error', () => {
    expect(words(findings.filter((f) => f.severity === 'error'))).toEqual([]);
  });

  it('has no warning that is not approved', () => {
    expect(words(findings.filter((f) => f.severity === 'warning' && !Object.hasOwn(APPROVED, key(f))))).toEqual([]);
  });

  it('has no approval left over for a warning that is gone', () => {
    const found = new Set(findings.filter((f) => f.severity === 'warning').map(key));

    expect(Object.keys(APPROVED).filter((k) => !found.has(k))).toEqual([]);
  });
});
