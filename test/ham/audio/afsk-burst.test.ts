import { describe, expect, it } from 'vitest';
import { makeBurst } from '../../../scripts/experiments/afsk/burst';

const fixes = Array.from({ length: 40 }, (_, i) => ({ satId: 10000 + i, az: 12.3, el: 45.6 }));

describe('experimental 1200-baud link', () => {
  it('transmits one body for each distinct fix', () => {
    const { training, expected, pcm } = makeBurst(fixes);

    expect(training.length).toBe(40);
    expect(expected.length).toBe(40 * 9);
    for (let i = 0; i < fixes.length; i++) {
      expect([...expected.slice(i * 9, i * 9 + 7)]).toEqual([i, 39, 16 + i, 0, 123, 1, 200]);
    }
    // 40 samples per symbol. One marker and one nine-byte body per fix.
    expect(pcm.length).toBe((40 + 40 * (4 + 9) + 2) * 8 * 40 + 480);
    expect(pcm.some((sample) => Math.abs(sample) > 10000)).toBe(true);
  });

  it('rejects an incomplete batch', () => {
    expect(() => makeBurst(fixes.slice(1))).toThrow('40 pointing fixes');
  });
});
