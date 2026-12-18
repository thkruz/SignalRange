/**
 * @file spectrum-panel-rows - the spectrum panel's waterfall rows (one per measured spectrum, none repeated)
 *.
 * No canvas is drawn in jsdom; the panel's row pushes and its published state are what is read.
 */

import { SpectrumPanel } from '@app/ham/ui/panels/spectrum-panel';
import { WaterfallRaster } from '@app/ham/ui/sdr/waterfall-raster';
import type { MeasuredSource } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

interface Internals {
  paint_(advance: boolean, dtS: number): void;
  onDraw_(): void;
  display_: { synth: { primed: boolean }; raster: WaterfallRaster } | null;
}

/** A pretend engine: a spectrum counter and a row that is different for every spectrum */
class FakeSource implements MeasuredSource {
  radio: unknown | null = {};
  spectrumSeq = 0;
  follow(): void {
    // nothing to follow
  }
  spectrumRow(_view: unknown, out: Float32Array): number | null {
    for (let i = 0; i < out.length; i++) out[i] = 1e-9 * (1 + ((i * 7 + this.spectrumSeq * 13) % 17));

    return -90;
  }
}

let panel: SpectrumPanel;
let host: HTMLElement;
let pushed: Float32Array[];
let now = 1000;

function mount(source: MeasuredSource | null): Internals {
  document.body.innerHTML = '<div id="host"></div>';
  host = document.getElementById('host')!;
  const { m } = harness(baseConfig());
  panel = new SpectrumPanel('sdr');
  panel.measured = source;
  panel.mount(host, { manager: m, act: () => ({ ok: true }) as never, feedback: () => undefined, journal: [] });

  return panel as unknown as Internals;
}

const dataset = (): DOMStringMap => host.querySelector('canvas')!.dataset;

beforeEach(() => {
  pushed = [];
  now = 1000;
  const real = WaterfallRaster.prototype.push;
  vi.spyOn(WaterfallRaster.prototype, 'push').mockImplementation(function (this: WaterfallRaster, row: Float32Array, lo: number, hi: number) {
    pushed.push(Float32Array.from(row));
    real.call(this, row, lo, hi);
  });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  // A drawn size, so the render loop paints
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500);
});
afterEach(() => {
  panel?.dispose();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/** One render-loop tick `ms` after the last */
function tick(p: Internals, ms: number): void {
  now += ms;
  p.onDraw_();
}

const same = (a: Float32Array, b: Float32Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

describe('waterfall rows of a measured picture', () => {
  it('pushes one row per new spectrum, with more draw ticks than spectra, and never repeats a row', () => {
    const src = new FakeSource();
    const p = mount(src);
    const before = pushed.length;
    // Spectra arrive at an uneven cadence; the loop ticks every 33 ms, often with no new spectrum
    const gaps = [40, 110, 65, 33, 150, 70, 66, 90, 33, 120, 60, 80];
    let ticks = 0;
    for (const gap of gaps) {
      src.spectrumSeq++;
      for (let t = 0; t < gap; t += 33) {
        tick(p, 33);
        ticks++;
      }
    }
    expect(ticks).toBeGreaterThan(gaps.length * 1.5);
    const rows = pushed.slice(before);
    expect(rows.length).toBe(gaps.length);
    for (let i = 1; i < rows.length; i++) expect(same(rows[i], rows[i - 1])).toBe(false);
  });

  it('holds the waterfall while no new spectrum has arrived', () => {
    const src = new FakeSource();
    const p = mount(src);
    src.spectrumSeq++;
    tick(p, 33);
    const n = pushed.length;
    for (let i = 0; i < 20; i++) tick(p, 33);
    expect(pushed.length).toBe(n);
  });

  it('a speed below 100 % skips spectra rather than repeating one', () => {
    const src = new FakeSource();
    const p = mount(src);
    panel.setDisplay({ speed: 0.5 });
    const before = pushed.length;
    for (let i = 0; i < 20; i++) {
      src.spectrumSeq++;
      tick(p, 66);
    }
    const rows = pushed.slice(before);
    expect(rows.length).toBe(10);
    for (let i = 1; i < rows.length; i++) expect(same(rows[i], rows[i - 1])).toBe(false);
  });

  it('keeps the modelled picture at its own 20 rows a second', () => {
    const p = mount(null);
    const before = pushed.length;
    // Three seconds of 60 Hz frames
    for (let i = 0; i < 180; i++) tick(p, 1000 / 60);
    const rows = pushed.length - before;
    expect(rows).toBeGreaterThanOrEqual(56);
    expect(rows).toBeLessThanOrEqual(62);
  });
});
