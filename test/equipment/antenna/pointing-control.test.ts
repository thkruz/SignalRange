import { ANTENNA_CONFIG_KEYS } from '../../../src/equipment/antenna/antenna-config-keys';
import { ANTENNA_CONFIGS } from '../../../src/equipment/antenna/antenna-configs';
import { azControlRangeDeg, azControlValueDeg, elControlRangeDeg } from '../../../src/equipment/antenna/pointing-control';

const limited = ANTENNA_CONFIGS[ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK];
const continuous = { ...limited, azContinuous: true };

describe('pointing control', () => {
  it('ends where the travel ends', () => {
    expect(azControlRangeDeg(limited)).toEqual(limited.azRange_deg ?? [-180, 540]);
    expect(elControlRangeDeg(limited)).toEqual([5, 90]);
    expect(azControlRangeDeg(continuous)).toEqual([-270, 270]);
  });

  it('shows the command as it is on a mount with an azimuth limit', () => {
    expect(azControlValueDeg(limited, 400, 30)).toBe(400);
  });

  it('shows the turn nearest the control, inside its range, on a continuous mount', () => {
    expect(azControlValueDeg(continuous, 370, 10)).toBe(10);
    expect(azControlValueDeg(continuous, -170, 190)).toBe(190);
    expect(azControlValueDeg(continuous, 280, 265)).toBe(-80);
  });
});
