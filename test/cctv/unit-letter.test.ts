import { addUnitLetter } from '@app/cctv/indoor/unit-letter';
import { Group } from 'three';
import { describe, expect, it, vi } from 'vitest';

const unit = (key: string) => Object.assign(new Group(), { key });

describe('addUnitLetter', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  it('letters the two of a pair', () => {
    for (const key of ['gpsdo.A', 'hpa.B']) {
      const u = unit(key);
      expect(addUnitLetter(u)?.name).toBe(`Letter_${key.slice(-1)}`);
      expect(u.children).toHaveLength(1);
    }
  });

  it('leaves other units alone', () => {
    for (const key of ['acu', 'tx-modem.1', 'room']) expect(addUnitLetter(unit(key))).toBeNull();
  });
});
