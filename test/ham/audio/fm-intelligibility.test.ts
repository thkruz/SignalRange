import { cn0FromSnr, estimateFmIntelligibility, intelligibilityFromSinad } from '@app/ham/audio/fm-intelligibility';
import { describe, expect, it } from 'vitest';

const est = (filterWidthHz: number, tuningOffsetHz = 0, cn0DbHz = 67) => estimateFmIntelligibility({ filterWidthHz, tuningOffsetHz, cn0DbHz });

describe('estimateFmIntelligibility', () => {
  it('matches measured SINAD of the reference bulletin within 3 dB', () => {
    // Measured with FmReceiverCore on the 15 s bulletin at C/N0 67 dB-Hz (spike grid).
    const measured: [number, number, number][] = [
      [25000, 0, 28.4],
      [15000, 0, 28.4],
      [9000, 0, 27.3],
      [6000, 0, 9.1],
      [3000, 0, 2.9],
      [15000, 2000, 28.3],
      [15000, 5000, 14.0],
      [15000, 7000, 2.0],
    ];
    for (const [w, off, sinad] of measured) {
      expect(Math.abs(est(w, off).sinadDb - sinad)).toBeLessThan(3);
    }
  });

  it('orders filter widths and offsets the way the audio does', () => {
    expect(est(15000).intelligibility).toBeGreaterThan(0.95);
    expect(est(6000).intelligibility).toBeLessThan(est(15000).intelligibility);
    expect(est(3000).intelligibility).toBeLessThan(est(6000).intelligibility);
    expect(est(15000, 5000).intelligibility).toBeLessThan(est(15000, 0).intelligibility);
    expect(est(15000, -5000).intelligibility).toBeCloseTo(est(15000, 5000).intelligibility, 6);
    expect(est(15000, 9000).intelligibility).toBeLessThan(0.1);
  });

  it('a wide filter loses first near the FM threshold', () => {
    expect(est(25000, 0, 48).sinadDb).toBeLessThan(est(15000, 0, 48).sinadDb);
    expect(est(15000, 0, 44).intelligibility).toBeLessThan(0.2);
  });

  it('noiseless input depends only on geometry', () => {
    const r = estimateFmIntelligibility({ filterWidthHz: 15000, tuningOffsetHz: 0 });
    expect(r.intelligibility).toBeGreaterThan(0.99);
    expect(r.cnrInFilterDb).toBe(Number.POSITIVE_INFINITY);
  });

  it('helpers', () => {
    expect(cn0FromSnr(25, 15000)).toBeCloseTo(66.76, 1);
    expect(intelligibilityFromSinad(4)).toBe(0);
    expect(intelligibilityFromSinad(-30)).toBe(0);
    expect(intelligibilityFromSinad(12)).toBeCloseTo(0.72, 2);
    expect(intelligibilityFromSinad(20)).toBe(1);
    expect(intelligibilityFromSinad(40)).toBe(1);
  });
});
