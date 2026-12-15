import type { AuthoredEmitter } from '@app/ham/ham-station-config';
import { authoredEmission, fmDeviationOf } from '@app/ham/station/station-rx';
import { describe, expect, it } from 'vitest';

const fmEmitter = (extra: Partial<AuthoredEmitter> = {}): AuthoredEmitter => ({
  id: 'e1',
  label: 'Test FM',
  freqMHz: 146.55,
  mode: 'FM',
  erpDbm: -13,
  position: { xKm: 5, yKm: 0, heightM: 10 },
  polarization: 'V',
  payload: { kind: 'voice' },
  ...extra,
});

describe('FM deviation of an authored emitter', () => {
  it('uses the 5 kHz reference with no bandwidth or field (existing scenarios unchanged)', () => {
    expect(fmDeviationOf({})).toBe(5000);
    expect(authoredEmission(fmEmitter(), 1)?.fmDeviationHz).toBe(5000);
  });

  it('the 16 kHz Carson reference width still gives 5 kHz', () => {
    expect(fmDeviationOf({ bandwidthHz: 16000 })).toBe(5000);
  });

  it('a narrow 11 kHz emitter derives 2.5 kHz by Carson with 3 kHz audio', () => {
    expect(fmDeviationOf({ bandwidthHz: 11000 })).toBe(2500);
    expect(authoredEmission(fmEmitter({ bandwidthHz: 11000 }), 1)?.fmDeviationHz).toBe(2500);
  });

  it('an explicit field wins over the width', () => {
    expect(fmDeviationOf({ bandwidthHz: 11000, fmDeviationHz: 4000 })).toBe(4000);
  });

  it('a width too small for Carson with 3 kHz audio falls back to 5 kHz', () => {
    expect(fmDeviationOf({ bandwidthHz: 6000 })).toBe(5000);
  });
});
