import { describe, expect, it } from 'vitest';
import { HintClock, type HintContext, hintsFor, MOST_HINTS, spreadTags } from '../../src/campaigns/frontline/site3d/hints';

const none: HintContext = { canLook: true, isLooking: false, isHeld: false, isMenu: false, isCloseup: false, isShowingAll: false, main: null };

describe('field key hints', () => {
  it('names at most four keys, whatever is going on', () => {
    for (let i = 0; i < 128; i++) {
      const on = (bit: number): boolean => (i & (1 << bit)) !== 0;
      const c = { canLook: on(0), isLooking: on(1), isHeld: on(2), isMenu: on(3), isCloseup: on(4), isShowingAll: on(5), main: on(6) ? 'Look closer' : null };
      expect(hintsFor(c).length).toBeLessThanOrEqual(MOST_HINTS);
    }
  });

  it('names only what is possible now', () => {
    expect(hintsFor({ ...none, isMenu: true })).toEqual([]);
    expect(hintsFor({ ...none, canLook: false }).some((h) => h.key === 'Click')).toBe(false);
    expect(hintsFor({ ...none, isLooking: true })[0]).toEqual({ key: 'Esc', text: 'Free the cursor' });
    expect(hintsFor({ ...none, main: 'Go outside' })[0]).toEqual({ key: 'Click', text: 'Go outside' });
    expect(hintsFor({ ...none, isHeld: true })).toHaveLength(0);
  });

  it('fades after 6 s and comes back when asked or after 20 s of nothing', () => {
    const clock = new HintClock(0);
    clock.see('standing', 0);
    expect(clock.isShown(5900)).toBe(true);
    expect(clock.isShown(6100)).toBe(false);
    clock.see('standing', 7000);
    expect(clock.isShown(7000)).toBe(false);
    clock.need(8000);
    expect(clock.isShown(8000)).toBe(true);
    expect(clock.isShown(20_000)).toBe(true);
    clock.progress(20_000);
    expect(clock.isShown(20_100)).toBe(false);
  });

  it('keeps names apart and on the picture', () => {
    const tag = { w: 100, h: 20 };
    const out = spreadTags(
      [
        { x: 50, y: 60, ...tag },
        { x: 70, y: 62, ...tag },
        { x: 990, y: 5, ...tag },
      ],
      1000,
      500
    );
    expect(Math.abs(out[0][1] - out[1][1])).toBeGreaterThanOrEqual(20);
    expect(out[2][0]).toBeLessThanOrEqual(950);
    expect(out[2][1]).toBeGreaterThanOrEqual(20);
  });
});
