/**
 * The raised-cosine power response a root-raised-cosine matched filter applies to interference
 * (phase 51 INTF-CI-01; Proakis, Digital Communications, sec. 9.2). Expected values are properties of the
 * raised cosine itself, not outputs of the implementation.
 */
import { raisedCosineIntegralHz } from '@app/equipment/receiver/modcod';
import { describe, expect, it } from 'vitest';

describe('raisedCosineIntegralHz', () => {
  const RS = 30e6;

  it('integrates to Rs over the whole response, the noise bandwidth of a raised cosine', () => {
    expect(raisedCosineIntegralHz(-1e9, 1e9, RS, 0.2)).toBeCloseTo(RS, 3);
    expect(raisedCosineIntegralHz(-0.6 * RS, 0.6 * RS, RS, 0.2)).toBeCloseTo(RS, 3);
  });

  it('is the plain width inside the flat region', () => {
    expect(raisedCosineIntegralHz(-1e6, 2e6, RS, 0.2)).toBeCloseTo(3e6, 3);
  });

  it('passes half the skirt width across the skirt, which is antisymmetric about the 6 dB point', () => {
    expect(raisedCosineIntegralHz(0.4 * RS, 0.6 * RS, RS, 0.2)).toBeCloseTo(0.1 * RS, 3);
  });

  it('is a brick wall at zero roll-off and zero for an inverted interval', () => {
    expect(raisedCosineIntegralHz(0, RS, RS, 0)).toBeCloseTo(RS / 2, 3);
    expect(raisedCosineIntegralHz(5e6, 1e6, RS, 0.2)).toBe(0);
  });
});
