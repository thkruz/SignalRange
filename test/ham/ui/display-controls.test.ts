import { describe, expect, it } from 'vitest';
import { buildLut, COLOUR_MAPS, clamp, DEFAULT_DISPLAY, manualFromAuto, rowDebtAfter, TraceModes, traceScale, waterfallWindow } from '../../../src/ham/ui/sdr/display-controls';
import { scaleBottomDbm } from '../../../src/ham/ui/sdr/sdr-math';

const base = { ...DEFAULT_DISPLAY };

describe('display scale', () => {
  it('auto range follows the floor like before', () => {
    const t = traceScale(-100, base);
    expect(t).toEqual({ bottom: scaleBottomDbm(-100), range: 70 });
    expect(waterfallWindow(-100, base)).toEqual({ lo: -109, hi: -44 });
  });

  it('manual range puts the reference level at the top', () => {
    const t = traceScale(-100, { ...base, autoRange: false, refDb: -30, rangeDb: 50 });
    expect(t).toEqual({ bottom: -80, range: 50 });
  });

  it('manual values are clamped', () => {
    const t = traceScale(-100, { ...base, autoRange: false, refDb: 500, rangeDb: 5 });
    expect(t.range).toBe(20);
    expect(t.bottom).toBe(0);
  });

  it('contrast narrows the colour window around its middle', () => {
    const w1 = waterfallWindow(-100, base);
    const w2 = waterfallWindow(-100, { ...base, contrast: 2 });
    expect(w2.hi - w2.lo).toBeCloseTo((w1.hi - w1.lo) / 2, 9);
    expect((w2.hi + w2.lo) / 2).toBeCloseTo((w1.hi + w1.lo) / 2, 9);
  });

  it('manualFromAuto reproduces the auto trace scale', () => {
    const m = manualFromAuto(-100);
    const t = traceScale(-100, { ...base, autoRange: false, ...m });
    expect(t).toEqual(traceScale(-100, base));
  });

  it('clamp refuses NaN', () => {
    expect(clamp(Number.NaN, 1, 2)).toBe(1);
  });
});

describe('row debt', () => {
  it('scales with speed and is capped', () => {
    expect(rowDebtAfter(0, 0.1, 20, 1)).toBeCloseTo(2, 9);
    expect(rowDebtAfter(0, 0.1, 20, 0.5)).toBeCloseTo(1, 9);
    expect(rowDebtAfter(2.5, 1, 20, 4)).toBe(3);
  });
});

describe('colour maps', () => {
  it('has at least three maps with 256 distinct-ended entries', () => {
    expect(COLOUR_MAPS.length).toBeGreaterThanOrEqual(3);
    for (const m of COLOUR_MAPS) {
      const lut = buildLut(m.id);
      expect(lut.length).toBe(256);
      expect(lut[0]).not.toBe(lut[255]);
    }
  });

  it('maps differ from each other at mid scale', () => {
    const mids = new Set(COLOUR_MAPS.map((m) => buildLut(m.id)[128]));
    expect(mids.size).toBe(COLOUR_MAPS.length);
  });
});

describe('TraceModes', () => {
  const frame = (v: number): Float32Array => new Float32Array([v, v + 10]);

  it('live passes the input through', () => {
    const t = new TraceModes(2);
    t.update(frame(-80), 'live', 8);
    expect(Array.from(t.out)).toEqual([-80, -70]);
  });

  it('average mixes in the power domain over the last N frames', () => {
    const t = new TraceModes(2);
    t.update(new Float32Array([-60, -60]), 'average', 2);
    t.update(new Float32Array([-60, -90]), 'average', 2);
    expect(t.out[0]).toBeCloseTo(-60, 4);
    // (1e-6 + 1e-9) / 2 -> about -63.0 dB
    expect(t.out[1]).toBeCloseTo(10 * Math.log10((1e-6 + 1e-9) / 2), 3);
    // third frame pushes the first out of the window
    t.update(new Float32Array([-90, -90]), 'average', 2);
    expect(t.out[0]).toBeCloseTo(10 * Math.log10((1e-6 + 1e-9) / 2), 3);
  });

  it('average of a constant is the constant at any count', () => {
    const t = new TraceModes(1);
    for (let i = 0; i < 20; i++) {
      t.update(new Float32Array([-75]), 'average', 8);
    }
    expect(t.out[0]).toBeCloseTo(-75, 3);
  });

  it('max and min hold keep extremes and clear restarts them', () => {
    const t = new TraceModes(2);
    t.update(new Float32Array([-80, -50]), 'max', 8);
    t.update(new Float32Array([-70, -60]), 'max', 8);
    expect(Array.from(t.out)).toEqual([-70, -50]);
    t.clear();
    expect(t.empty).toBe(true);
    t.update(new Float32Array([-90, -90]), 'max', 8);
    expect(Array.from(t.out)).toEqual([-90, -90]);
    const m = new TraceModes(2);
    m.update(new Float32Array([-80, -50]), 'min', 8);
    m.update(new Float32Array([-70, -60]), 'min', 8);
    expect(Array.from(m.out)).toEqual([-80, -60]);
  });

  it('switching modes starts the hold afresh', () => {
    const t = new TraceModes(1);
    t.update(new Float32Array([-40]), 'max', 8);
    t.update(new Float32Array([-90]), 'min', 8);
    expect(t.out[0]).toBe(-90);
  });
});
