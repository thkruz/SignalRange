/**
 * @file sdr-band-ribbon - the row of bands under the receiver's waterfall
 */
import { createBandRibbon, RIBBON_BANDS, ribbonBandAt } from '@app/ham/ui/bench/sdr-band-ribbon';
import { describe, expect, it, vi } from 'vitest';

const REACH = { minHz: 24e6, maxHz: 1766e6 };
const named = (el: HTMLElement, name: string): HTMLButtonElement => [...el.querySelectorAll('button')].find((b) => b.textContent === name)!;

describe('band row', () => {
  it('lists bands in order, without overlaps, each first visit inside its band', () => {
    for (const [i, b] of RIBBON_BANDS.entries()) {
      expect(b.firstHz, b.name).toBeGreaterThanOrEqual(b.fromHz);
      expect(b.firstHz, b.name).toBeLessThanOrEqual(b.toHz);
      if (i > 0) expect(b.fromHz, b.name).toBeGreaterThanOrEqual(RIBBON_BANDS[i - 1].toHz);
    }
    expect(RIBBON_BANDS[ribbonBandAt(108e6)].name).toBe('Airband');
    expect(ribbonBandAt(142e6)).toBe(-1);
  });

  it('marks the tuned band, turns off bands out of reach, and goes back to where a band was left', () => {
    const tune = vi.fn();
    const row = createBandRibbon('bands', tune);
    row.show({ frequencyHz: 146.55e6, mode: 'FM' }, REACH);
    expect(row.el.querySelector('[aria-current]')?.textContent).toBe('Ham 2 m');
    expect(named(row.el, 'Ham 40 m').disabled).toBe(true);
    named(row.el, 'FM radio').click();
    expect(tune).toHaveBeenLastCalledWith({ frequencyHz: 98.5e6, mode: 'FM' });
    row.show({ frequencyHz: 98.5e6, mode: 'FM' }, REACH);
    expect(row.el.querySelectorAll('[aria-current]')).toHaveLength(1);
    named(row.el, 'Ham 2 m').click();
    expect(tune).toHaveBeenLastCalledWith({ frequencyHz: 146.55e6, mode: 'FM' });
  });
});
