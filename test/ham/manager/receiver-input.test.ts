import { describe, expect, it } from 'vitest';
import { noiseFloorDbm } from '../../../src/ham/radio/link-model';
import { baseConfig, baseConnections, harness } from './harness';

function sdr(connectionsOut: string[] = []) {
  const h = harness(baseConfig({ connections: baseConnections().filter((c) => !connectionsOut.includes(c.id)) }));
  h.advance(3);

  return h;
}

describe('SDR input with the antenna unplugged (meter and trace)', () => {
  it('reports the antenna as connected on the base bench', () => {
    const input = sdr().m.receiverInput('sdr');
    expect(input?.antennaConnected).toBe(true);
  });

  it('unplugged: antenna not connected, floor is the receiver-only floor in the filter', () => {
    const h = sdr(['sdr-feed']);
    const input = h.m.receiverInput('sdr');
    expect(input?.antennaConnected).toBe(false);
    expect(input?.floorDbm).toBeGreaterThan(-140);
    // receiver-only floor, no external rise on this bench
    expect(Math.abs((input?.floorDbm ?? 0) - noiseFloorDbm(15000, 6))).toBeLessThan(15);
  });

  it('unplugged: the spectrum trace is a flat noise floor and the meter floor matches it', () => {
    const h = sdr(['sdr-feed']);
    const row = h.m.spectrum('sdr');
    expect(row).toBeDefined();
    const mean = Array.from(row ?? []).reduce((a, b) => a + b, 0) / (row?.length ?? 1);
    const rbwDbm = (h.m.receiverInput('sdr')?.floorDbm ?? 0) - 10 * Math.log10(15000);
    // the trace has no signal peak: its strongest bin stays within 25 dB of its mean
    expect(Math.max(...(row ?? [0])) - mean).toBeLessThan(25);
    expect(mean).toBeGreaterThan(rbwDbm - 40);
    expect(mean).toBeLessThan(rbwDbm + 40);
  });

  it('unplugged: no emission result carries a signal reading', () => {
    const h = sdr(['sdr-feed']);
    for (const r of h.m.liveReception('sdr')) {
      expect(r.rssiDbm).toBeLessThanOrEqual(-150);
      expect(r.impairments).toContain('no-antenna');
    }
  });
});
