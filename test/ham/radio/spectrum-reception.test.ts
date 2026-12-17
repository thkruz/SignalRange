import { FM_VOICE_REFERENCE, fmVoiceIntelligibility } from '@app/ham/radio/fm-voice';
import { noiseFloorDbm } from '@app/ham/radio/link-model';
import { evaluateReception } from '@app/ham/radio/reception-model';
import { emissionPowerFraction, generateSpectrumRow, type SpectrumRowInput, spectrumFloorDbm, spectrumRbwHz } from '@app/ham/radio/spectrum-bins';
import { authoredEmission } from '@app/ham/station/station-rx';
import { carsonBandwidthHz } from '@rftk';
import { describe, expect, it } from 'vitest';
import { emission, receiver, SDR_PROFILE } from './fixtures';

const FM = { vfoMHz: 146.52, mode: 'FM' as const, squelch: 0, volume: 5 };
const rx = (filterHz: number, patch = {}, view = {}) => receiver(SDR_PROFILE, { ...FM, filterHz, ...patch }, view);
const one = (filterHz: number, patch = {}, env = {}, view = {}) => evaluateReception(rx(filterHz, patch, view), [emission()], env)[0];
const linMean = (row: Float32Array, from = 0, to = row.length): number => {
  let s = 0;
  for (let i = from; i < to; i++) {
    s += 10 ** (row[i] / 10);
  }

  return 10 * Math.log10(s / (to - from));
};
const thermalDensity = (nf: number) => noiseFloorDbm(1, nf);

describe('reference FM voice emission', () => {
  it('is authored at 5 kHz deviation, 3 kHz audio, Carson 16 kHz', () => {
    expect(carsonBandwidthHz({ peakDeviationHz: FM_VOICE_REFERENCE.peakDeviationHz, maxModulatingFrequencyHz: FM_VOICE_REFERENCE.audioHighHz })).toBe(16000);
    const e = authoredEmission(
      { id: 'training', freqMHz: 146.55, mode: 'FM', erpDbm: 0, polarization: 'V', position: { xKm: 1, yKm: 0, heightM: 10 }, payload: { kind: 'voice', text: 'x' } } as never,
      1
    );
    expect(e?.bandwidthHz).toBe(16000);
    expect(e?.fmDeviationHz).toBe(5000);
    expect(e?.audioHighHz).toBe(3000);
  });

  it('spectrum shape integrates to the emission power (about 98 percent inside the Carson width)', () => {
    const e = emission();
    expect(emissionPowerFraction(e, e.freqHz - 1e6, e.freqHz + 1e6)).toBeCloseTo(1, 6);
    expect(emissionPowerFraction(e, e.freqHz - 8000, e.freqHz + 8000)).toBeCloseTo(0.98, 2);
    const ssb = { freqHz: 14_200_000, bandwidthHz: 2400, mode: 'USB' as const };
    expect(emissionPowerFraction(ssb, 14_100_000, 14_300_000)).toBeCloseTo(1, 9);
  });

  it('FM voice is not drawn as a rectangle: the centre is above the edge of the occupied band', () => {
    const row = generateSpectrumRow({
      centerHz: 146_520_000,
      spanHz: 100_000,
      bins: 512,
      emissions: [{ freqHz: 146_520_000, bandwidthHz: 16000, mode: 'FM', rssiDbm: -80 }],
      noiseDensityDbmHz: -200,
      seed: 1,
    });
    const centre = row[256];
    const edge = row[256 + Math.round(7000 / (100_000 / 512))];
    expect(centre - edge).toBeGreaterThan(8);
  });
});

describe('spectrum measurement', () => {
  const base: SpectrumRowInput = { centerHz: 146_550_000, spanHz: 100_000, bins: 512, emissions: [], noiseDensityDbmHz: thermalDensity(6), seed: 7 };

  it('floor is noise density times RBW, so bins and RBW move it by 10 log10 of the ratio', () => {
    expect(spectrumRbwHz(base)).toBeCloseTo(100_000 / 512, 6);
    const f512 = spectrumFloorDbm(base);
    const f256 = spectrumFloorDbm({ ...base, bins: 256 });
    expect(f256 - f512).toBeCloseTo(10 * Math.log10(2), 6);
    expect(spectrumFloorDbm({ ...base, rbwHz: 1000 }) - spectrumFloorDbm({ ...base, rbwHz: 100 })).toBeCloseTo(10, 6);
    // and the drawn row follows it (pseudo-noise averages out)
    const r512 = linMean(generateSpectrumRow(base));
    const r256 = linMean(generateSpectrumRow({ ...base, bins: 256 }));
    expect(r256 - r512).toBeCloseTo(10 * Math.log10(2), 0);
    expect(r512).toBeCloseTo(f512, 0);
  });

  it('defaults to 512 bins and honours a display centre away from the tuned frequency', () => {
    const { bins: _drop, ...noBins } = base;
    expect(generateSpectrumRow(noBins).length).toBe(512);
    const sig = [{ freqHz: 146_550_000, bandwidthHz: 16000, mode: 'FM' as const, rssiDbm: -90 }];
    const centred = generateSpectrumRow({ ...base, emissions: sig });
    const shifted = generateSpectrumRow({ ...base, emissions: sig, centerHz: 146_570_000 });
    const peak = (row: Float32Array) => row.indexOf(Math.max(...row));
    expect(Math.abs(peak(centred) - 256)).toBeLessThanOrEqual(3);
    expect(Math.abs(peak(shifted) - (256 - Math.round(20_000 / (100_000 / 512))))).toBeLessThanOrEqual(3);
  });

  it('external noise is counted once: the floor rise equals the receiver noise rise', () => {
    const nf = 6;
    const filterHz = 15000;
    const quietDensity = one(filterHz, {}, {}, { noiseFigureDb: nf }).noiseDensityDbmHz ?? 0;
    const rxNoiseDbm = quietDensity + 10 * Math.log10(filterHz); // receiver noise in the filter at the NF in use
    const rfiDbm = rxNoiseDbm + 10; // RFI 10 dB above it
    const r = one(filterHz, {}, { rfiNoiseDbm: rfiDbm }, { noiseFigureDb: nf });
    const riseDb = 10 * Math.log10(1 + 10 ** (10 / 10));
    const withRfi = spectrumFloorDbm({ ...base, noiseDensityDbmHz: r.noiseDensityDbmHz });
    const quiet = spectrumFloorDbm({ ...base, noiseDensityDbmHz: quietDensity });
    expect(withRfi - quiet).toBeCloseTo(riseDb, 6);
    expect(withRfi - quiet).toBeLessThan(2 * riseDb - 1);
  });

  it('the measured noise density does not depend on the receive filter', () => {
    const a = one(15000).noiseDensityDbmHz ?? 0;
    const b = one(500).noiseDensityDbmHz ?? 0;
    expect(a).toBeCloseTo(b, 9);
  });
});

describe('reception through the receive filter', () => {
  it('receiver bandwidth changes the received noise by 10 log10 of the ratio', () => {
    const n = (f: number) => {
      const r = one(f);

      return (r.inFilterDbm ?? 0) - r.snrDb;
    };
    expect(n(25000) - n(12500)).toBeCloseTo(10 * Math.log10(2), 6);
    expect(n(15000) - n(500)).toBeCloseTo(10 * Math.log10(30), 6);
  });

  it('a narrow filter loses signal power too, so the SNR does not jump by the noise ratio', () => {
    const wide = one(15000);
    const narrow = one(500);
    expect((narrow.inFilterDbm ?? 0) - wide.rssiDbm).toBeLessThan(-10);
    // Noise falls 14.8 dB but the signal falls about 12 dB: the SNR moves only a few dB
    expect(narrow.snrDb - wide.snrDb).toBeLessThan(5);
  });

  it('an excessively narrow filter reduces intelligibility continuously', () => {
    const q = [25000, 15000, 12500, 10000, 6000, 2400, 500].map((f) => one(f).intelligibility);
    for (let i = 1; i < q.length; i++) {
      expect(q[i]).toBeLessThanOrEqual(q[i - 1] + 1e-9);
    }
    expect(q[1]).toBeGreaterThan(0.95);
    expect(q[4]).toBeLessThan(0.8);
    expect(q[5]).toBeLessThan(0.1);
    expect(q[6]).toBeLessThan(0.05);
    for (const f of [500, 2400, 6000]) {
      expect(one(f).impairments).toContain('filter-too-narrow');
    }
    for (const f of [12500, 15000, 25000]) {
      expect(one(f).impairments).not.toContain('filter-too-narrow');
    }
  });

  it('Carson width is not the minimum usable filter: 12.5 kHz passes a 16 kHz-wide FM voice cleanly', () => {
    expect(one(12500).intelligibility).toBeGreaterThan(0.95);
  });

  it('mistuning degrades continuously and is flagged', () => {
    const q = [0, 2000, 4000, 5000, 6000, 7000].map((off) => one(15000, { vfoMHz: 146.52 + off / 1e6 }).intelligibility);
    for (let i = 1; i < q.length; i++) {
      expect(q[i]).toBeLessThanOrEqual(q[i - 1] + 1e-9);
    }
    expect(q[0]).toBeGreaterThan(0.95);
    expect(q[4]).toBeLessThan(q[2]);
    expect(q[5]).toBeLessThan(0.5);
    expect(one(15000, { vfoMHz: 146.526 }).impairments).toContain('off-frequency');
    expect(one(15000, { vfoMHz: 146.6 }).audible).toBe(false);
  });

  it('weak signals fall off through the in-filter CNR', () => {
    const strong = one(15000);
    const weak = one(15000, {}, { pathLossDb: { e1: 170 } });
    expect(weak.intelligibility).toBeLessThan(strong.intelligibility);
    expect(fmVoiceIntelligibility({ filterWidthHz: 15000, tuningOffsetHz: 0, cn0DbHz: 40 }).intelligibility).toBe(0);
    expect(fmVoiceIntelligibility({ filterWidthHz: 15000, tuningOffsetHz: 0, cn0DbHz: 60 }).intelligibility).toBeGreaterThan(0.95);
  });

  it('receiver power, USB and antenna connection gate reception', () => {
    expect(one(15000, {}, {}, { powered: false })).toMatchObject({ audible: false, intelligibility: 0, impairments: ['no-power'] });
    expect(one(15000, {}, {}, { usbConnected: false })).toMatchObject({ audible: false, impairments: ['usb-disconnected'] });
    expect(one(15000, {}, {}, { antennaPresent: false })).toMatchObject({ audible: false, impairments: ['no-antenna'] });
  });
});
