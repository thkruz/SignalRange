import { describe, expect, it } from 'vitest';
import { makeBurst } from '../../../scripts/experiments/afsk/burst';

const fixes = Array.from({ length: 40 }, (_, i) => ({ satId: 10000 + i, az: 12.3, el: 45.6 }));

describe('experimental single-copy FSK link', () => {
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

  it.each([
    [1200, 9, 14],
    [1600, 4, 8],
    [1800, 4, 8],
    [2000, 4, 7],
    [2400, 3, 6],
    [3000, 3, 6],
    [3200, 2, 5],
    [3600, 2, 5],
    [4000, 1, 4],
    [4800, 1, 3],
    [6000, 1, 3],
  ])('preserves the payload and fractional symbol clock at %i baud', (baud, mark, space) => {
    const fast = makeBurst(fixes, baud, mark, space);
    const baseline = makeBurst(fixes);

    expect(fast.expected).toEqual(baseline.expected);
    expect(fast.training).toEqual(baseline.training);
    expect([...fast.receiverProfile]).toEqual([baud >> 8, baud & 255, mark, space, ...fast.training]);
    expect(fast.pcm.length).toBe(Math.ceil((4496 * 48000) / baud) + 480);
    expect(fast.pcm.some((v) => Math.abs(v) > 10000)).toBe(true);
  });

  it.each([
    [0, 3, 6],
    [2400.5, 3, 6],
    [2400, 3, 3],
    [2400, 0, 5],
    [3000, 2, 7],
    [6400, 1, 2],
  ])('rejects unsupported profile %i/%i/%i', (baud, mark, space) => {
    expect(() => makeBurst(fixes, baud, mark, space)).toThrow('Invalid FSK profile');
  });

  it('rejects an incomplete batch', () => {
    expect(() => makeBurst(fixes.slice(1))).toThrow('40 pointing fixes');
  });
});
