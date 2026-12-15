import { afterEach, describe, expect, it } from 'vitest';
import { hamTechS01Data } from '../../../src/campaigns/ham-sdr/tech/s01-first-signal';
import { evaluateWith } from '../../../src/ham/ham-conditions';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { noiseFloorDbm } from '../../../src/ham/radio/link-model';
import { harness } from '../../ham/manager/harness';
import { practical } from './solve-utils-a';

afterEach(() => HamStationManager.destroy());

const USB = { type: 'connect', a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb1' } } as const;
const NARROW = 'rx:sdr:filter-too-narrow';

/** S01 bench with the plug seated, tuned to the training signal at 15 kHz, squelch open */
function tuned(filterHz = 15000) {
  const h = harness(structuredClone(hamTechS01Data.settings.hamStation) as NonNullable<typeof hamTechS01Data.settings.hamStation>);
  h.actOk(USB);
  h.actOk({ type: 'disconnect', connectionId: 'sdr.usb~laptop.usb1' });
  h.actOk({ type: 'seat', connectionId: 'sdr-sma' });
  h.actOk(USB);
  h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 146.55, mode: 'FM', filterHz, squelch: 0, volume: 9 } });
  h.advance(3);

  return h;
}
const live = (h: ReturnType<typeof tuned>) => {
  const r = h.m.liveReception('sdr').find((x) => x.emitterId === 'training');
  if (!r) {
    throw new Error('no live reception of the training signal');
  }

  return r;
};
const compareDone = (h: ReturnType<typeof tuned>) => practical(hamTechS01Data, 'compare-filter-settings').every((c) => evaluateWith(c, h.m));
const setFilter = (h: ReturnType<typeof tuned>, filterHz: number) => {
  h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { filterHz } });
  h.advance(3);
};

describe('S1 filter comparison', () => {
  it.each([500, 2400, 6000])('a %i Hz filter is too narrow for the FM voice and garbles it', (hz) => {
    const h = tuned();
    expect(live(h).intelligibility).toBeGreaterThan(0.95);
    setFilter(h, hz);
    expect(h.m.events(NARROW).length).toBe(1);
    expect(live(h).impairments).toContain('filter-too-narrow');
    expect(live(h).intelligibility).toBeLessThan(0.8);
  });

  it.each([12500, 15000, 25000])('a %i Hz filter suits the FM voice', (hz) => {
    const h = tuned(hz);
    expect(h.m.events(NARROW).length).toBe(0);
    expect(live(h).intelligibility).toBeGreaterThan(0.95);
  });

  it('500 Hz then back to 12.5 kHz completes the objective', () => {
    const h = tuned();
    setFilter(h, 500);
    expect(compareDone(h)).toBe(false);
    setFilter(h, 12500);
    expect(compareDone(h)).toBe(true);
  });

  it('playtest regression: at 500 Hz the live audio is garbled, the SNR does not jump, and the old 100% transcript does not count as clear', () => {
    const h = tuned();
    const wide = live(h);
    expect(h.m.transcripts().training?.intelligibility).toBe(1);
    setFilter(h, 500);
    const narrow = live(h);
    // The tester saw SNR rise from about 19 to 33 dB and 100% readable: the SNR ignored the signal power the filter removed
    expect(narrow.snrDb - wide.snrDb).toBeLessThan(5);
    expect(narrow.intelligibility).toBeLessThan(0.05);
    expect(narrow.liveText ?? '').not.toBe(wide.liveText);
    // The best-ever transcript stays (historical), but the objective needs clear audio now
    expect(h.m.transcripts().training?.intelligibility).toBe(1);
    expect(compareDone(h)).toBe(false);
    h.advance(20);
    expect(compareDone(h)).toBe(false);
    setFilter(h, 15000);
    expect(live(h).liveText).toBe(wide.liveText);
    expect(compareDone(h)).toBe(true);
  });

  it('restoring a usable filter while the antenna is off is not "clear again"', () => {
    const h = tuned();
    setFilter(h, 500);
    h.actOk({ type: 'disconnect', connectionId: 'sdr.usb~laptop.usb1' });
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { filterHz: 15000 } });
    h.advance(3);
    const c = practical(hamTechS01Data, 'compare-filter-settings');
    expect(c.slice(0, 3).every((x) => evaluateWith(x, h.m))).toBe(false);
  });

  it('the spectrum row does not change with the receive filter (same measurement settings, same seed)', () => {
    const a = tuned(15000);
    const rowA = Array.from(a.m.spectrum('sdr') ?? []);
    HamStationManager.destroy();
    const b = tuned(500);
    const rowB = Array.from(b.m.spectrum('sdr') ?? []);
    expect(rowA.length).toBe(512);
    expect(rowB).toEqual(rowA);
  });

  it('the displayed floor is the noise density times the RBW, not the noise in the receive filter', () => {
    const h = tuned();
    const row = h.m.spectrum('sdr') ?? new Float32Array();
    const span = h.m.radio('sdr')?.spanHz ?? 0;
    const rbw = span / row.length;
    const sorted = Array.from(row).sort((x, y) => x - y);
    const median = sorted[Math.floor(sorted.length / 2)];
    const density = live(h).noiseDensityDbmHz ?? 0;
    expect(median).toBeCloseTo(density + 10 * Math.log10(rbw), 0);
    // well below the old floor, which used the 15 kHz filter width (and added the rise twice)
    expect(median).toBeLessThan(noiseFloorDbm(15000, 6) - 10 * Math.log10(15000 / rbw) + 2);
  });
});
