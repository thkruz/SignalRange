import { BEHAVIORS } from '@app/cctv/indoor/behaviors';
import type { Pen } from '@app/cctv/indoor/draw';
import { describe, expect, it } from 'vitest';

/** What the amplifier writes on its screen in a given state */
const written = (state: Record<string, unknown>): string[] => {
  const words: string[] = [];
  const pen = { fillText: (s: string) => words.push(s), fillRect: () => undefined, beginPath: () => undefined, arc: () => undefined, fill: () => undefined } as unknown as Pen;
  const hpa = BEHAVIORS.hpa;
  hpa.draw?.(pen, 2620, 1560, { ...hpa.defaults, ...state }, 'main', 0);

  return words;
};
const ON = { operatingState: 'transmit', isHpaEnabled: true, isRadiating: true, outputPower: 50 };

describe('the amplifier screen', () => {
  it('is dark when off', () => {
    expect(written({ isPowered: false, operatingState: 'off' })).toEqual([]);
  });

  it('counts down while warming and says what comes after', () => {
    const state = { operatingState: 'warming', isHpaEnabled: false, warmupRemaining: 187, warmupTotal: 300 };
    expect(written(state)).toEqual(expect.arrayContaining(['WARM-UP', '3:07', 'Then it waits in standby.']));
    expect(written({ ...state, isEnableRequested: true })).toContain('Then it transmits by itself.');
  });

  it('stands by with no output', () => {
    expect(written({ operatingState: 'standby', isHpaEnabled: false })).toEqual(expect.arrayContaining(['STANDBY', 'No output', 'No faults     Tube 45 °C']));
  });

  it('shows the power it sends', () => {
    expect(written(ON)).toEqual(expect.arrayContaining(['TRANSMIT', '50.0', '100 W']));
  });

  it('says that the station limit holds the output', () => {
    expect(written({ ...ON, isLimiting: true, outputPower: 59 })).toEqual(expect.arrayContaining(['LIMITING', '59.0', '794 W']));
  });

  it('shows a latched trip, also with the output off', () => {
    expect(written({ operatingState: 'standby', isHpaEnabled: false, isTripped: true })).toEqual(
      expect.arrayContaining(['TRIPPED', 'High power trip     Tube 45 °C', 'No output'])
    );
  });

  it('stands by for a state that only says what the rooms were packed with', () => {
    expect(written({ isHpaEnabled: false, outputPower: -90 })).toContain('STANDBY');
  });
});
