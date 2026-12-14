import { amplifierFromDatasheet, outputPowerDbm, p1dbDbm } from '@app/equipment/rf-front-end/amplifier-models';
import { describe, expect, it } from 'vitest';

describe('amplifier-models (rftk-backed)', () => {
  it('a Saleh datasheet model has its P1dB where the datasheet says (exact gap 4.115145 dB, not a rounded 4.12)', () => {
    // Independent derivation: 1 dB compression of A(r) = a r / (1 + b r^2) gives x = b r^2 = 10^0.05 - 1,
    // and Pout / Psat = 4x / (1 + x)^2, so the gap is -10 log10(4x / (1 + x)^2).
    const x = 10 ** 0.05 - 1;
    const gap = -10 * Math.log10((4 * x) / (1 + x) ** 2);
    const model = amplifierFromDatasheet('saleh', 50, 40);

    expect(model.psatDbm - 40).toBeCloseTo(gap, 9);
    expect(p1dbDbm(model)).toBeCloseTo(40, 9);
  });

  it('a Rapp curve with strong overdrive and sharp smoothness hard-limits to Psat (no q^(2s) overflow)', () => {
    // s = 200 and a drive 7.5x the saturation amplitude: (7.5)^400 = 1e350 overflows a double. The limit of
    // Rapp as s grows is min(linear, Asat), so the output is Psat to within (1 + q^-2s)^(-1/2s) = 1.
    const model = { kind: 'rapp', gainDb: 0, psatDbm: 10, smoothness: 200 } as const;
    const inputDbm = 10 + 20 * Math.log10(7.5);

    expect(outputPowerDbm(model, inputDbm)).toBeCloseTo(10, 6);
  });
});
