/**
 * @file vt-01-station.test - Release test: the KLGS connection check finds nothing new in the Vermont station as wired
 */
import type { Finding } from '@klgs/station-plan';
import { describe, expect, it } from 'vitest';
import { check, inWords, vt01 } from './check-station';

const SAMPLE_UNCAPPED = 'the amplifier output sample has no cap or load in the room data';
// The check takes the amplifier's saturation as the worst case. The station's protection is the drive limit, a setting
const UNDER_SATURATION = 'rated below what the amplifier could give at saturation; the ratings are assumed';

/** Warnings that are known and accepted, each by its code and the first port it names */
const APPROVED: Readonly<Record<string, string>> = {
  'port-open hpa.A:RF output sample (J10)': SAMPLE_UNCAPPED,
  'port-open hpa.B:RF output sample (J10)': SAMPLE_UNCAPPED,
  'rating-below-amplifier coupler:Main line, input': UNDER_SATURATION,
  'rating-below-amplifier hpa-waveguide:Joint with section A': UNDER_SATURATION,
  'rating-below-amplifier omt:Transmit port': UNDER_SATURATION,
  'rating-below-amplifier wg-section-a:Amplifier end': UNDER_SATURATION,
  'rating-below-amplifier wg-section-b:Amplifier end': UNDER_SATURATION,
};

/**
 * Faults of the station that are real and still open: the room has no bonding cable on these studs. The list only shrinks.
 * Drawing all of them needs the cable routes laid again, or they run through each other.
 */
const OPEN_FAULTS: readonly string[] = [
  ...['agc', 'link-encryptor.A', 'link-encryptor.B', 'lnb-plate', 'rx-modem.A', 'rx-modem.B'],
  ...['tx-modem.1', 'tx-modem.2', 'tx-modem.3', 'tx-modem.4'],
]
  .map((unit) => `required-port-open ${unit}:Ground stud`)
  .concat(['ups.A', 'ups.B'].map((unit) => `required-port-open ${unit}:Ground screw`));

const key = (f: Finding): string => `${f.code} ${f.ports[0]}`;
const words = (findings: Finding[]): string[] => findings.map((f) => inWords(f, vt01));

describe('the Vermont station, as wired', () => {
  const findings = check(vt01);

  it('has no error but the open faults', () => {
    expect(words(findings.filter((f) => f.severity === 'error' && !OPEN_FAULTS.includes(key(f))))).toEqual([]);
  });

  it('still has every fault that is listed as open', () => {
    const found = new Set(findings.map(key));

    expect(OPEN_FAULTS.filter((k) => !found.has(k))).toEqual([]);
  });

  it('has no warning that is not approved', () => {
    expect(words(findings.filter((f) => f.severity === 'warning' && !Object.hasOwn(APPROVED, key(f))))).toEqual([]);
  });

  it('has no approval left over for a warning that is gone', () => {
    const found = new Set(findings.filter((f) => f.severity === 'warning').map(key));

    expect(Object.keys(APPROVED).filter((k) => !found.has(k))).toEqual([]);
  });
});
