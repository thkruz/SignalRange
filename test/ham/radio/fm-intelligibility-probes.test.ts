/**
 * One FM intelligibility model for the simulation and the receiver audio, checked against the DSP
 * reference measurements (package A, spike/metrics.md: SINAD and correlation of FmReceiverCore output
 * at C/N0 67 dB-Hz) and against the six cases that broke when the fitted curve was first swapped in.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { hamTechS01Data } from '../../../src/campaigns/ham-sdr/tech/s01-first-signal';
import { s11Station } from '../../../src/campaigns/ham-sdr/tech/s11-station';
import { estimateFmIntelligibility, intelligibilityFromSinad } from '../../../src/ham/audio/fm-intelligibility';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { SatGeometry } from '../../../src/ham/ops/satellite-link';
import { fmVoiceIntelligibility } from '../../../src/ham/radio/fm-voice';
import { harness } from '../manager/harness';

afterEach(() => HamStationManager.destroy());

const USB = { type: 'connect', a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb1' } } as const;

function s01(filterHz: number) {
  const h = harness(structuredClone(hamTechS01Data.settings.hamStation) as NonNullable<typeof hamTechS01Data.settings.hamStation>);
  h.actOk(USB);
  h.actOk({ type: 'disconnect', connectionId: 'sdr.usb~laptop.usb1' });
  h.actOk({ type: 'seat', connectionId: 'sdr-sma' });
  h.actOk(USB);
  h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 146.55, mode: 'FM', filterHz, squelch: 0, volume: 9 } });
  h.advance(3);
  const r = h.m.liveReception('sdr').find((x) => x.emitterId === 'training');
  if (!r) {
    throw new Error('no live reception of the training signal');
  }

  return r;
}

const at67 = (w: number, off = 0) => fmVoiceIntelligibility({ filterWidthHz: w, tuningOffsetHz: off, cn0DbHz: 67 });

/** [filter Hz, offset Hz, measured SINAD dB, correlation with the 25 kHz render] from spike/metrics.md */
const MEASURED: [number, number, number, number][] = [
  [25000, 0, 28.2, 1.0],
  [15000, 0, 28.2, 1.0],
  [12500, 0, 28.2, 1.0],
  [9000, 0, 27.3, 1.0],
  [6000, 0, 8.6, 0.939],
  [3000, 0, 3.0, 0.816],
  [15000, 2000, 28.2, 0.998],
  [15000, 5000, 14.2, 0.981],
  [15000, 8000, -44, -0.04],
];

describe('FM intelligibility against the DSP reference', () => {
  it('sim SINAD and intelligibility match the measured audio within tolerance', () => {
    for (const [w, off, sinad] of MEASURED) {
      const e = at67(w, off);
      if (sinad > 0) {
        // Fitted SINAD within 1.6 dB where the audio carries a voice at all
        expect(Math.abs(e.sinadDb - sinad), `${w}/${off}`).toBeLessThan(1.6);
      }
      // Same mapping applied to the measured SINAD: within 0.15
      expect(Math.abs(e.intelligibility - intelligibilityFromSinad(sinad)), `${w}/${off}`).toBeLessThanOrEqual(0.15);
    }
  });

  it('target behaviour per filter width', () => {
    for (const w of [25000, 15000, 12500, 9000]) {
      expect(at67(w).intelligibility, `${w}`).toBe(1);
      expect(at67(w).filterTooNarrow, `${w}`).toBe(false);
    }
    expect(at67(6000).intelligibility).toBeLessThan(0.6);
    expect(at67(6000).intelligibility).toBeGreaterThan(0.15);
    expect(at67(6000).filterTooNarrow).toBe(true);
    expect(at67(3000).intelligibility).toBe(0);
    expect(at67(2400).filterTooNarrow).toBe(true);
    expect(at67(500).filterTooNarrow).toBe(true);
  });

  it('intelligibility is monotone in measured SINAD and in filter width, and falls with offset', () => {
    const byWidth = [3000, 6000, 9000, 12500, 15000, 25000].map((w) => at67(w).intelligibility);
    for (let i = 1; i < byWidth.length; i += 1) {
      expect(byWidth[i]).toBeGreaterThanOrEqual(byWidth[i - 1]);
    }
    const byOffset = [0, 2000, 5000, 8000].map((o) => at67(15000, o).intelligibility);
    for (let i = 1; i < byOffset.length; i += 1) {
      expect(byOffset[i]).toBeLessThanOrEqual(byOffset[i - 1]);
    }
    expect(at67(15000, 5000).intelligibility).toBeLessThan(1);
    expect(at67(15000, 5000).intelligibility).toBeGreaterThan(0.7);
    expect(at67(15000, 5000).mistuned).toBe(true);
    expect(at67(15000, 2000).mistuned).toBe(false);
    expect(at67(15000, 8000).intelligibility).toBe(0);
    // Continuous in offset: no step larger than 0.4 per 250 Hz
    let prev = at67(15000, 0).intelligibility;
    for (let o = 250; o <= 8000; o += 250) {
      const q = at67(15000, o).intelligibility;
      expect(Math.abs(q - prev), `${o}`).toBeLessThan(0.4);
      prev = q;
    }
    let last = -1;
    for (let s = -10; s <= 30; s += 0.5) {
      const q = intelligibilityFromSinad(s);
      expect(q).toBeGreaterThanOrEqual(last);
      last = q;
    }
  });
});

describe('probes for the six cases that broke on the first swap', () => {
  it('call site: C/N0 handed to the model is RSSI over noise density, independent of filter width', () => {
    const cn0s = [25000, 15000, 6000, 3000].map((w) => {
      const r = s01(w);

      return r.rssiDbm - (r.noiseDensityDbmHz ?? Number.NaN);
    });
    for (const c of cn0s) {
      expect(c).toBeCloseTo(cn0s[0], 6);
      expect(c).toBeGreaterThan(59);
    }
  });

  it('S01 6 kHz: clearly degraded (was 0.898 with the generous curve) and flagged too narrow', () => {
    const r = s01(6000);
    expect(r.intelligibility).toBeLessThan(0.6);
    expect(r.impairments).toContain('filter-too-narrow');
  });

  it('S01 15 kHz: exactly 1 (was 0.998: the logistic never reached 1)', () => {
    expect(s01(15000).intelligibility).toBe(1);
  });

  it('weak signal at C/N0 40 dB-Hz: exactly 0 (was 0.012: no floor below the FM threshold)', () => {
    expect(estimateFmIntelligibility({ filterWidthHz: 15000, tuningOffsetHz: 0, cn0DbHz: 40 }).intelligibility).toBe(0);
    expect(estimateFmIntelligibility({ filterWidthHz: 15000, tuningOffsetHz: 0, cn0DbHz: 47 }).intelligibility).toBe(0);
  });

  it('S11 beacon with the Yagi pointed away: C/N0 50 dB-Hz (SINAD about 10 dB) stays under the 0.6 heard line (was 0.831)', () => {
    const pass = (_id: number, _t: number): SatGeometry => ({ az: 90, el: 40, rangeKm: 900, dopplerFactor: 1, isAboveHorizon: true });
    const h = harness(structuredClone(s11Station), { geometry: pass });
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 145.9, mode: 'FM' } });
    let best = 0;
    for (let i = 0; i < 45; i += 1) {
      h.advance(1, 1);
      for (const r of h.m.liveReception('sdr')) {
        if (r.emissionId.startsWith('sat-beacon')) {
          best = Math.max(best, r.intelligibility);
        }
      }
    }
    expect(best).toBeGreaterThan(0.2);
    expect(best).toBeLessThan(0.6);
    expect(h.m.satelliteState()?.beaconHeard).toBe(false);
  });
});
