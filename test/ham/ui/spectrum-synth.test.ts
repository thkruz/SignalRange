import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import { generateSpectrumRow, spectrumFloorDbm } from '../../../src/ham/radio/spectrum-bins';
import {
  buildDisplayMean,
  cueSpeaking,
  DISPLAY_OVERSAMPLE,
  dbmToMw,
  genericSpeaking,
  panShiftBins,
  Rng,
  SpectrumSynth,
  shiftResample,
  simSignalFromRow,
  speechEnvelope,
  voiceRegion,
} from '../../../src/ham/ui/sdr/spectrum-synth';
import { waterfallRgb } from '../../../src/ham/ui/sdr/waterfall-raster';
import { HamSdrConsoleTab } from '../../../src/pages/mission-control/tabs/ham-sdr-console-tab';
import { baseConfig, harness } from '../manager/harness';

const db = (mw: number): number => 10 * Math.log10(mw);

/** Mean and linear coefficient of variation of the averaged trace per bin over many frames */
function stats(mean: Float32Array, averaging: number, frames: number, seed = 7): { meanMw: Float64Array; cv: number; sdDb: number } {
  const s = new SpectrumSynth(mean.length, seed);
  const sum = new Float64Array(mean.length);
  let cvAcc = 0;
  let dbAcc = 0;
  let dbSq = 0;
  let n = 0;
  for (let f = 0; f < frames; f++) {
    s.frame(mean, averaging);
    if (f < 50) {
      continue;
    }
    for (let b = 0; b < mean.length; b++) {
      sum[b] += s.avgMw[b];
      const r = s.avgMw[b] / mean[b];
      cvAcc += (r - 1) ** 2;
      dbAcc += s.traceDb[b] - db(mean[b]);
      dbSq += (s.traceDb[b] - db(mean[b])) ** 2;
      n++;
    }
  }
  for (let b = 0; b < mean.length; b++) {
    sum[b] /= frames - 50;
  }
  const mDb = dbAcc / n;

  return { meanMw: sum, cv: Math.sqrt(cvAcc / n), sdDb: Math.sqrt(dbSq / n - mDb * mDb) };
}

describe('SDR display synthesiser', () => {
  const flat = (bins: number, dbm: number): Float32Array => new Float32Array(bins).fill(dbmToMw(dbm));

  it('frame mean converges to the simulated mean within 0.5 dB in every bin', () => {
    const mean = flat(64, -145);
    for (let b = 20; b < 30; b++) {
      mean[b] = dbmToMw(-100 + b);
    }
    const { meanMw } = stats(mean, 5, 6000);
    for (let b = 0; b < 64; b++) {
      expect(Math.abs(db(meanMw[b]) - db(mean[b]))).toBeLessThan(0.5);
    }
  });

  it('per-bin spread follows the averaging setting (1/sqrt(N) in power; 5.6 dB for one frame)', () => {
    const mean = flat(64, -140);
    const one = stats(mean, 1, 3000);
    expect(one.cv).toBeGreaterThan(0.9);
    expect(one.cv).toBeLessThan(1.1);
    expect(one.sdDb).toBeGreaterThan(5.2);
    expect(one.sdDb).toBeLessThan(6.0);
    for (const n of [4, 8]) {
      const s = stats(mean, n, 4000);
      expect(s.cv).toBeGreaterThan(0.88 / Math.sqrt(n));
      expect(s.cv).toBeLessThan(1.12 / Math.sqrt(n));
    }
  });

  it('every frame is a fresh noise realisation', () => {
    const s = new SpectrumSynth(128, 3);
    const mean = flat(128, -140);
    s.frame(mean);
    s.frame(mean);
    const a = Float32Array.from(s.traceDb);
    const rowA = Float32Array.from(s.takeRow());
    s.frame(mean);
    let diff = 0;
    for (let b = 0; b < 128; b++) {
      diff += Math.abs(a[b] - s.traceDb[b]);
    }
    expect(diff / 128).toBeGreaterThan(0.3);
    s.frame(mean);
    const rowB = s.takeRow();
    let rowDiff = 0;
    for (let b = 0; b < 128; b++) {
      rowDiff += Math.abs(rowA[b] - rowB[b]);
    }
    expect(rowDiff / 128).toBeGreaterThan(1);
  });

  it('a row owed with no new frame (stalled tab) repeats the last row instead of a blank one', () => {
    const s = new SpectrumSynth(64, 5);
    s.frame(flat(64, -140));
    const first = Float32Array.from(s.takeRow());
    const again = s.takeRow();
    expect(Array.from(again)).toEqual(Array.from(first));
    expect(Math.min(...again)).toBeGreaterThan(-170);
  });

  it('recovers the mean signal from a station row: floor bins are floor, emission power within 0.5 dB', () => {
    const input = { centerHz: 146.55e6, spanHz: 100_000, bins: 512, noiseDensityDbmHz: -168, seed: 42 } as const;
    const floor = spectrumFloorDbm(input);
    const row = generateSpectrumRow({ ...input, emissions: [{ freqHz: 146.55e6, bandwidthHz: 16_000, mode: 'FM', rssiDbm: -95 }] });
    const sig = new Float64Array(512);
    const floorMw = simSignalFromRow(row, floor, sig);
    expect(floorMw).toBeCloseTo(dbmToMw(floor), 20);
    let p = 0;
    for (const v of sig) {
      p += v;
    }
    expect(Math.abs(db(p) - -95)).toBeLessThan(0.5);
    // Far from the signal every bin is pure floor
    for (let b = 0; b < 100; b++) {
      expect(sig[b]).toBe(0);
    }
  });

  it('a receive-filter change leaves the station row, and so the display statistics, unchanged', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const before = Float32Array.from(m.spectrum('sdr') ?? []);
    m.act({ type: 'radio.set', deviceId: 'sdr', patch: { filterHz: 3000 } });
    const after = Float32Array.from(m.spectrum('sdr') ?? []);
    expect(before.length).toBeGreaterThan(0);
    expect(Array.from(after)).toEqual(Array.from(before));
    const run = (row: Float32Array): Float32Array => {
      const sig = new Float64Array(row.length);
      const floorMw = simSignalFromRow(row, -145, sig);
      const mean = new Float32Array(row.length * DISPLAY_OVERSAMPLE);
      buildDisplayMean(sig, floorMw, [], new Rng(1), mean, new Float32Array(mean.length));
      const s = new SpectrumSynth(mean.length, 9);
      for (let i = 0; i < 20; i++) {
        s.frame(mean);
      }

      return Float32Array.from(s.traceDb);
    };
    expect(Array.from(run(after))).toEqual(Array.from(run(before)));
    tab.dispose();
    document.body.innerHTML = '';
  });

  it('a pan shifts history by the frequency change in display bins, fractional shifts resampled', () => {
    expect(panShiftBins(1000, 100_000, 1024)).toBeCloseTo(-10.24, 6);
    expect(panShiftBins(-5000, 100_000, 1024)).toBeCloseTo(51.2, 6);
    const a = new Float32Array(32);
    a[10] = 1;
    shiftResample(a, -4, 0, new Float32Array(32));
    expect(a[6]).toBe(1);
    expect(a[10]).toBe(0);
    const b = new Float32Array(32);
    b[10] = 1;
    shiftResample(b, 2.5, 0, new Float32Array(32));
    expect(b[12]).toBeCloseTo(0.5, 6);
    expect(b[13]).toBeCloseTo(0.5, 6);
    // Columns scrolling in take the fill value
    const c = new Float32Array(8).fill(1);
    shiftResample(c, 3, 9, new Float32Array(8));
    expect(Array.from(c.slice(0, 3))).toEqual([9, 9, 9]);
  });

  it('the synthesiser state moves with a pan', () => {
    const s = new SpectrumSynth(64, 5);
    const mean = flat(64, -140);
    mean[40] = dbmToMw(-80);
    s.frame(mean);
    s.shift(-8, dbmToMw(-140));
    expect(s.traceDb[32]).toBeGreaterThan(-90);
    expect(s.traceDb[40]).toBeLessThan(-100);
  });

  describe('voice FM', () => {
    const bins = 512;
    const input = { centerHz: 146.55e6, spanHz: 100_000, bins, noiseDensityDbmHz: -168, seed: 1 } as const;
    const row = generateSpectrumRow({ ...input, emissions: [{ freqHz: 146.55e6, bandwidthHz: 16_000, mode: 'FM', rssiDbm: -90 }] });
    const sig = new Float64Array(bins);
    const floorMw = simSignalFromRow(row, spectrumFloorDbm(input), sig);
    const carrierBin = (146.55e6 - (146.55e6 - 50_000)) / (100_000 / bins) - 0.5;
    const reg = voiceRegion(sig, carrierBin)!;
    const over = DISPLAY_OVERSAMPLE;
    const mean = new Float32Array(bins * over);
    const scratch = new Float32Array(bins * over);
    const excess = (): { p: number; rms: number } => {
      let p = 0;
      let m2 = 0;
      const cx = (carrierBin + 0.5) * over - 0.5;
      for (let i = 0; i < mean.length; i++) {
        const v = (mean[i] - floorMw) / over;
        p += v;
        m2 += v * (i - cx) ** 2;
      }

      return { p, rms: Math.sqrt(m2 / p) / over };
    };

    it('each frame and the time average carry the emission power; width breathes with speech', () => {
      const rng = new Rng(11);
      let sumP = 0;
      let sumVar = 0;
      let frames = 0;
      let pauseRms = 0;
      let speechRms = 0;
      let speechN = 0;
      for (let t = 0; t < 60; t += 1 / 30) {
        const speaking = genericSpeaking(t);
        const env = speechEnvelope(t, speaking);
        buildDisplayMean(sig, floorMw, [{ carrierBin, envelope: env }], rng, mean, scratch);
        const { p, rms } = excess();
        expect(Math.abs(db(p) - db(reg.powerMw))).toBeLessThan(0.05);
        sumP += p;
        sumVar += rms * rms;
        frames++;
        if (!speaking) {
          pauseRms = Math.max(pauseRms, rms);
        } else if (env > 0.7) {
          speechRms += rms;
          speechN++;
        }
      }
      expect(Math.abs(db(sumP / frames) - -90)).toBeLessThan(0.5);
      // In a pause: a carrier a couple of bins wide (window leakage only); in speech: kilohertz wide
      expect(pauseRms).toBeLessThan(2);
      expect(speechRms / speechN).toBeGreaterThan(reg.rmsBins * 0.6);
      // The time-averaged width stays close to the simulated emission's width
      const avgRms = Math.sqrt(sumVar / frames);
      expect(avgRms).toBeGreaterThan(reg.rmsBins * 0.6);
      expect(avgRms).toBeLessThan(reg.rmsBins * 1.4);
    });

    it('caption cues decide speech and pause; the envelope is zero in pauses', () => {
      const cues = [
        { startS: 0.2, endS: 3 },
        { startS: 3.4, endS: 6 },
      ];
      expect(cueSpeaking(1, cues)).toBe(true);
      expect(cueSpeaking(3.2, cues)).toBe(false);
      expect(cueSpeaking(7, cues)).toBe(false);
      expect(speechEnvelope(3.2, false)).toBe(0);
      let lo = 1;
      let hi = 0;
      for (let t = 0; t < 3; t += 0.01) {
        const e = speechEnvelope(t, true);
        lo = Math.min(lo, e);
        hi = Math.max(hi, e);
      }
      expect(hi - lo).toBeGreaterThan(0.5);
    });
  });

  it('waterfall colours run from dark blue at the floor to red and white for strong signals', () => {
    const [r0, g0, b0] = waterfallRgb(-150, -150, -85);
    expect(r0 + g0 + b0).toBeLessThan(30);
    const [, , bLow] = waterfallRgb(-140, -150, -85);
    expect(bLow).toBeGreaterThan(80);
    const [rHi] = waterfallRgb(-90, -150, -85);
    expect(rHi).toBeGreaterThan(200);
    const [r1, g1, b1] = waterfallRgb(-80, -150, -85);
    expect(Math.min(r1, g1, b1)).toBeGreaterThan(200);
  });

  it('the panel renders on Events.DRAW and stops listening when the view is disposed', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const bus = EventBus.getInstance();
    const on = vi.spyOn(bus, 'on');
    const off = vi.spyOn(bus, 'off');
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const drawSubs = on.mock.calls.filter((c) => c[0] === Events.DRAW).length;
    expect(drawSubs).toBeGreaterThan(0);
    expect(() => bus.emit(Events.DRAW, 16 as never)).not.toThrow();
    tab.dispose();
    expect(off.mock.calls.filter((c) => c[0] === Events.DRAW).length).toBeGreaterThanOrEqual(drawSubs);
    on.mockRestore();
    off.mockRestore();
    document.body.innerHTML = '';
  });
});
