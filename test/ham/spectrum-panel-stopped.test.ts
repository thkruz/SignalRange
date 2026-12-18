/**
 * @file spectrum-panel-stopped - the spectrum panel while no radio runs in a program that offers the simulated radio
 * and its stopped state: no modelled picture, the last measured frame frozen, restart clears it.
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
  follow(): void {}
  spectrumRow(_view: unknown, out: Float32Array): number | null {
    for (let i = 0; i < out.length; i++) out[i] = 1e-9 * (1 + ((i * 7 + this.spectrumSeq * 13) % 17));

    return -90;
  }
}

let panel: SpectrumPanel;
let host: HTMLElement;
let pushed: Float32Array[];
let now = 1000;

function mount(source: MeasuredSource | null, stopped: { title: string; hint: string } | null = null): Internals {
  document.body.innerHTML = '<div id="host"></div>';
  host = document.getElementById('host')!;
  const { m } = harness(baseConfig());
  panel = new SpectrumPanel('sdr');
  panel.measured = source;
  panel.stopped = stopped;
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

describe('stopped display', () => {
  const MSG = { title: 'Radio stopped', hint: 'Press Start.' };

  it('with no radio and the simulated radio offered draws no modelled picture', () => {
    const p = mount(null, MSG);
    for (let i = 0; i < 90; i++) tick(p, 33);
    expect(pushed.length).toBe(0);
    expect(p.display_?.synth.primed).toBe(false);
    expect(dataset().stopped).toBe('empty');
  });

  it('with the simulated radio not offered draws the modelled picture as before', () => {
    const p = mount(null, null);
    for (let i = 0; i < 90; i++) tick(p, 33);
    expect(pushed.length).toBeGreaterThan(20);
    expect(p.display_?.synth.primed).toBe(true);
    expect(dataset().stopped).toBeUndefined();
  });

  it('freezes the last measured frame after a stop, and a restart clears the stopped state and the old picture', () => {
    const src = new FakeSource();
    const p = mount(src);
    for (let i = 0; i < 5; i++) {
      src.spectrumSeq++;
      tick(p, 66);
    }
    const rowsBefore = p.display_!.raster.rows;
    expect(rowsBefore).toBeGreaterThanOrEqual(5);
    // Stop
    src.radio = null;
    panel.stopped = MSG;
    for (let i = 0; i < 30; i++) tick(p, 33);
    expect(p.display_!.raster.rows).toBe(rowsBefore);
    expect(p.display_!.synth.primed).toBe(true);
    expect(dataset().stopped).toBe('frozen');
    const n = pushed.length;
    // Start again
    src.radio = {};
    panel.stopped = null;
    src.spectrumSeq++;
    tick(p, 66);
    expect(dataset().stopped).toBeUndefined();
    expect(pushed.length).toBe(n + 1);
    expect(p.display_!.raster.rows).toBe(1);
  });
});
