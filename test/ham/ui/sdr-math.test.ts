import {
  centreAfterTune,
  digitAt,
  filterFromEdgeDrag,
  gridStepHz,
  hitTest,
  hzToX,
  MIN_FILTER_HZ,
  parseTypedFrequency,
  realignRow,
  scaleBottomDbm,
  stepDigit,
  sUnits,
  WaterfallHistory,
  xToHz,
} from '../../../src/ham/ui/sdr/sdr-math';

const view = { centerHz: 146_550_000, spanHz: 100_000 };

describe('sdr-math frequency to pixel mapping', () => {
  it('maps the span edges and centre to the canvas edges and middle, and back', () => {
    expect(hzToX(146_500_000, view, 1000)).toBe(0);
    expect(hzToX(146_550_000, view, 1000)).toBe(500);
    expect(hzToX(146_600_000, view, 1000)).toBe(1000);
    expect(xToHz(250, view, 1000)).toBe(146_525_000);
    for (const hz of [146_512_345, 146_588_000]) expect(xToHz(hzToX(hz, view, 777), view, 777)).toBeCloseTo(hz, 3);
  });
});

describe('sdr-math digits', () => {
  it('steps one digit and carries into the next', () => {
    expect(stepDigit(146_550_000, 1000, 1)).toBe(146_551_000);
    expect(stepDigit(146_559_000, 1000, 1)).toBe(146_560_000);
    expect(stepDigit(146_550_000, 1e6, -1)).toBe(145_550_000);
    expect(stepDigit(500, 1000, -1)).toBe(0);
    expect(digitAt(146_550_000, 1e5)).toBe(5);
    expect(digitAt(146_550_000, 1e8)).toBe(1);
  });
});

describe('sdr-math typed frequency', () => {
  it.each([
    ['146.55', 146_550_000],
    [' 146,550 ', 146_550_000],
    ['146.550 MHz', 146_550_000],
    ['146550 kHz', 146_550_000],
    ['146550k', 146_550_000],
    ['146550', 146_550_000],
    ['146550000', 146_550_000],
    ['7.074', 7_074_000],
    ['146550000 Hz', 146_550_000],
  ])('parses %s', (text, hz) => {
    expect(parseTypedFrequency(text)).toBe(hz);
  });
  it.each(['', 'abc', '146.55.1', '-5', '0', '1e6'])('rejects %s', (text) => {
    expect(parseTypedFrequency(text)).toBeNull();
  });
});

describe('sdr-math filter edges', () => {
  it('keeps the filter centred: dragging either edge sets twice the distance to the VFO', () => {
    expect(filterFromEdgeDrag(146_550_000, 146_557_500, 100_000)).toBe(15_000);
    expect(filterFromEdgeDrag(146_550_000, 146_542_500, 100_000)).toBe(15_000);
    expect(filterFromEdgeDrag(146_550_000, 146_550_010, 100_000)).toBe(MIN_FILTER_HZ);
    expect(filterFromEdgeDrag(146_550_000, 146_700_000, 100_000)).toBe(100_000);
  });
  it('hit tests edges before the passband body, and nothing outside', () => {
    const w = 1000; // 100 Hz per px: 15 kHz filter spans x 425..575
    expect(hitTest(426, 146_550_000, 15_000, view, w)).toBe('low-edge');
    expect(hitTest(573, 146_550_000, 15_000, view, w)).toBe('high-edge');
    expect(hitTest(500, 146_550_000, 15_000, view, w)).toBe('vfo');
    expect(hitTest(300, 146_550_000, 15_000, view, w)).toBe('none');
    // A 500 Hz filter is 5 px wide: grabbing it moves the VFO
    expect(hitTest(502, 146_550_000, 500, view, w)).toBe('vfo');
  });
});

describe('sdr-math re-centre rule', () => {
  it('keeps the display centre while the VFO stays inside the span, re-centres outside it', () => {
    expect(centreAfterTune(view, 146_520_000)).toBe(146_550_000);
    expect(centreAfterTune(view, 146_597_000)).toBe(146_550_000);
    expect(centreAfterTune(view, 146_599_500)).toBe(146_599_500);
    expect(centreAfterTune(view, 147_000_000)).toBe(147_000_000);
    expect(centreAfterTune(view, 146_520_000, true)).toBe(146_520_000);
  });
});

describe('sdr-math waterfall history', () => {
  const row = (v: number, n = 8): Float32Array => new Float32Array(n).map((_, i) => v + i);

  it('keeps history across ticks at the same view and replaces the newest row within a second', () => {
    const h = new WaterfallHistory(10);
    h.push(row(0), view, 1, -150);
    h.push(row(10), view, 2, -150);
    expect(h.rows.length).toBe(2);
    expect(h.lastOp).toBe('push');
    h.push(row(20), view, 2, -150);
    expect(h.rows.length).toBe(2);
    expect(h.rows[0][0]).toBe(20);
    expect(h.lastOp).toBe('replace');
  });

  it('shifts rows on a whole-bin pan so features stay at their frequency, clears on a span change', () => {
    const h = new WaterfallHistory(10);
    const v8 = { centerHz: 1_000_000, spanHz: 8000 }; // 1 kHz per bin
    h.push(row(0), v8, 1, -150);
    h.push(row(0), { centerHz: 1_002_000, spanHz: 8000 }, 2, -150);
    expect(h.rows.length).toBe(2);
    // The old row moved two bins left: bin 0 now holds what was bin 2
    expect(Array.from(h.rows[1])).toEqual([2, 3, 4, 5, 6, 7, -150, -150]);
    h.push(row(0), { centerHz: 1_002_000, spanHz: 16_000 }, 3, -150);
    expect(h.rows.length).toBe(1);
    expect(h.lastOp).toBe('reset');
  });

  it('realignRow fills bins scrolling in from outside', () => {
    expect(Array.from(realignRow(new Float32Array([1, 2, 3, 4]), -2000, 4000, 0))).toEqual([0, 0, 1, 2]);
  });
});

describe('sdr-math scale helpers', () => {
  it('rounds the scale bottom 10 dB under the floor on a 5 dB grid', () => {
    expect(scaleBottomDbm(-145.3)).toBe(-160);
    expect(scaleBottomDbm(-136)).toBe(-150);
  });
  it('picks tidy grid steps', () => {
    expect(gridStepHz(100_000)).toBe(20_000);
    expect(gridStepHz(1_000_000)).toBe(200_000);
    expect(gridStepHz(25_000)).toBe(5000);
  });
  it('reads S-units at VHF', () => {
    expect(sUnits(-93)).toBe('S9');
    expect(sUnits(-73)).toBe('S9+20');
    expect(sUnits(-99)).toBe('S8');
    expect(sUnits(-160)).toBe('S0');
  });
});
