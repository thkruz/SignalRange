import { freeSpacePathLossDb, rainAttenuationP618 } from '@rftk';
import { describe, expect, it } from 'vitest';

// Wiring check only: rftk validates its own math (lib/rftk, docs/reports/accuracy-report.md).
describe('rftk submodule wiring', () => {
  it('resolves @rftk and returns the FSPL benchmark', () => {
    expect(freeSpacePathLossDb({ distanceM: 35_786_000, frequencyHz: 4e9 })).toBeCloseTo(195.5632462, 7);
    expect(typeof rainAttenuationP618).toBe('function');
  });
});
