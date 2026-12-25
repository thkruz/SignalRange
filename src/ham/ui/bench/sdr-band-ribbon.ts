/**
 * @file sdr-band-ribbon - The row of bands under the waterfall
 * @description The same list and behavior as in the SignalBench app (bands.js there): who is where in the United States, in order
 * and without overlaps. A band goes back to where it was last left.
 */
import { h } from '../ui-kit';

/** Name, from MHz, to MHz, where a first visit tunes to in MHz, mode. Only the usual use; a band can have others. */
type Row = readonly [name: string, from: number, to: number, first: number, mode: string];

const LIST: readonly Row[] = [
  ['AM radio', 1, 1.7, 1.03, 'AM'],
  ['Ham 160 m', 1.8, 2, 1.9, 'LSB'],
  ['Ham 80 m', 3.5, 4, 3.85, 'LSB'],
  ['Shortwave 49 m', 5.9, 6.2, 6, 'AM'],
  ['Ham 40 m', 7, 7.3, 7.2, 'LSB'],
  ['Shortwave 31 m', 9.4, 9.9, 9.6, 'AM'],
  ['Ham 30 m', 10.1, 10.15, 10.12, 'CW'],
  ['Shortwave 25 m', 11.6, 12.1, 11.8, 'AM'],
  ['Ham 20 m', 14, 14.35, 14.25, 'USB'],
  ['Shortwave 19 m', 15.1, 15.8, 15.4, 'AM'],
  ['Ham 17 m', 18.068, 18.168, 18.13, 'USB'],
  ['Ham 15 m', 21, 21.45, 21.3, 'USB'],
  ['Ham 12 m', 24.89, 24.99, 24.95, 'USB'],
  ['CB', 26.965, 27.405, 27.185, 'AM'],
  ['Ham 10 m', 28, 29.7, 28.4, 'USB'],
  ['Ham 6 m', 50, 54, 50.125, 'USB'],
  ['TV 2 to 6', 54, 88, 57, 'FM'],
  ['FM radio', 88, 108, 98.5, 'FM'],
  ['Airband', 108, 137, 121.5, 'AM'],
  ['Satellites', 137, 138, 137.9, 'FM'],
  ['Ham 2 m', 144, 148, 146.52, 'FM'],
  ['Services', 150, 156, 154.6, 'FM'],
  ['Marine', 156, 157.45, 156.8, 'FM'],
  ['Railroads', 160.215, 161.565, 160.8, 'FM'],
  ['Weather radio', 162.4, 162.55, 162.475, 'FM'],
  ['TV 7 to 13', 174, 216, 177, 'FM'],
  ['Ham 1.25 m', 222, 225, 223.5, 'FM'],
  ['Military air', 225, 400, 243, 'AM'],
  ['Balloons', 400.15, 406, 403, 'FM'],
  ['Ham 70 cm', 420, 450, 446, 'FM'],
  ['Business', 450, 462.5, 453, 'FM'],
  ['FRS and GMRS', 462.55, 467.725, 462.5625, 'FM'],
  ['TV 14 to 36', 470, 608, 473, 'FM'],
  ['Cellular', 617, 894, 751, 'FM'],
  ['ISM 900', 902, 928, 915, 'FM'],
  ['Air navigation', 960, 1215, 1090, 'AM'],
  ['GPS', 1559, 1610, 1575.42, 'FM'],
  ['Weather satellites', 1670, 1710, 1694.1, 'FM'],
  ['Cellular PCS', 1850, 1995, 1960, 'FM'],
  ['Wi-Fi 2.4 GHz', 2400, 2483.5, 2437, 'FM'],
  ['Wi-Fi 5 GHz', 5150, 5850, 5500, 'FM'],
];
const hz = (mhz: number): number => Math.round(mhz * 1e6);

export interface RibbonBand {
  name: string;
  fromHz: number;
  toHz: number;
  firstHz: number;
  mode: string;
}

export const RIBBON_BANDS: readonly RibbonBand[] = LIST.map(([name, from, to, first, mode]) => ({ name, fromHz: hz(from), toHz: hz(to), firstHz: hz(first), mode }));

/** The band a frequency is in, or -1. The end belongs to the next band. */
export const ribbonBandAt = (frequencyHz: number): number =>
  RIBBON_BANDS.findIndex((b, i) => frequencyHz >= b.fromHz && (frequencyHz < b.toHz || (frequencyHz === b.toHz && RIBBON_BANDS[i + 1]?.fromHz !== b.toHz)));

const edges = (b: RibbonBand): string => {
  const [unit, size] = b.toHz >= 1e9 ? ['GHz', 1e9] : ['MHz', 1e6];
  const n = (v: number): number => Number((v / Number(size)).toFixed(3));

  return `${n(b.fromHz)} to ${n(b.toHz)} ${unit}`;
};

export interface BandRibbon {
  el: HTMLElement;
  /** Marks the band of this frequency; bands outside `reach` are off */
  show: (now: { frequencyHz: number; mode: string }, reach: { minHz: number; maxHz: number }) => void;
}

export function createBandRibbon(testId: string, tune: (to: { frequencyHz: number; mode: string }) => void): BandRibbon {
  const left = new Map<string, { frequencyHz: number; mode: string }>();
  const mark = h('i');
  const buttons = RIBBON_BANDS.map((b) => {
    const el = h('button', { type: 'button', title: edges(b), text: b.name });
    el.addEventListener('click', () => tune(left.get(b.name) ?? { frequencyHz: b.firstHz, mode: b.mode }));

    return el;
  });
  const el = h('div', { class: 'sdr-ribbon', role: 'group', 'aria-label': 'Bands', 'data-testid': testId }, ...buttons);
  let limits = '';
  let shown = '';
  let near = 0;
  const center = (): void => {
    el.scrollLeft = buttons[near].offsetLeft - (el.clientWidth - buttons[near].offsetWidth) / 2;
  };
  // The window gets its size after the first reading, and again whenever it is opened or resized
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(center).observe(el);

  return {
    el,
    show: (now, reach) => {
      const reachText = `${reach.minHz}:${reach.maxHz}`;
      if (limits !== reachText) {
        limits = reachText;
        for (const [i, button] of buttons.entries()) {
          const b = RIBBON_BANDS[i];
          button.disabled = b.firstHz < reach.minHz || b.firstHz > reach.maxHz;
          button.title = edges(b) + (button.disabled ? ', which this receiver does not cover' : '');
        }
      }
      const at = ribbonBandAt(now.frequencyHz);
      if (at >= 0) {
        const b = RIBBON_BANDS[at];
        const place = `${(((now.frequencyHz - b.fromHz) / (b.toHz - b.fromHz)) * 100).toFixed(2)}%`;
        if (mark.style.left !== place) mark.style.left = place;
        if (mark.parentNode !== buttons[at]) buttons[at].append(mark);
        left.set(b.name, { ...now });
      } else mark.remove();
      // Between two bands the row stands at the next one up
      near =
        at >= 0
          ? at
          : Math.max(
              0,
              RIBBON_BANDS.findIndex((b) => b.fromHz > now.frequencyHz)
            );
      const key = `${at}:${near}`;
      if (shown === key) return;
      shown = key;
      for (const [i, button] of buttons.entries()) {
        if (i === at) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      }
      center();
    },
  };
}
