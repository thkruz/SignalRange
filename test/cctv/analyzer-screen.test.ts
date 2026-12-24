import { BEHAVIORS } from '@app/cctv/indoor/behaviors';
import type { Pen } from '@app/cctv/indoor/draw';
import { readSpectrum } from '@app/cctv/indoor/station-board';
import type { GroundStation } from '@app/equipment/ground-station/ground-station';
import { describe, expect, it, vi } from 'vitest';

const analyzer = BEHAVIORS['spectrum-analyzer'];

/** A pen that keeps what was written and the color of every line that was stroked */
const pen = () => {
  const words: string[] = [];
  const lines: string[] = [];
  const target: Record<string, unknown> = {
    fillText: (s: string) => words.push(s),
    stroke: () => lines.push(String(target.strokeStyle)),
    measureText: () => ({ width: 10 }),
  };
  const c = new Proxy(target, { get: (t, key: string) => (key in t ? t[key] : vi.fn()) }) as unknown as Pen;

  return { c, words, lines };
};
const draw = (state: object) => {
  const out = pen();
  analyzer.draw?.(out.c, 1600, 1500, { ...analyzer.defaults, ...state }, '', 1);

  return out;
};
const station = (data: Float32Array, state: object = {}): GroundStation =>
  ({
    spectrumAnalyzers: [
      {
        state: { centerFrequency: 1500e6, span: 100e6, maxAmplitude: -20, minAmplitude: -120, isPaused: false, isMarkerOn: true, topMarkers: [], markerIndex: 0, ...state },
        effectiveRbwHz: 1000,
        visibleSpectralPlot: null,
        spectrumDataProcessor: { combinedData: data },
      },
    ],
  }) as unknown as GroundStation;

const TRACE = '#ffe24a';

describe('the analyzer in the room', () => {
  it('shows the selected marker, not the strongest point of the trace', () => {
    const data = new Float32Array(100).fill(-100);
    data[25] = -30;
    data[75] = -60;
    const topMarkers = [
      { x: 25, y: 0, signal: -30 },
      { x: 75, y: 0, signal: -60 },
    ];
    const spectrum = readSpectrum(station(data, { topMarkers, markerIndex: 1 }))!;
    expect(spectrum.marker).toEqual({ at: 0.755, level: -60 });
    expect(draw({ ...spectrum }).words).toContain('Mkr1  1.52550 GHz   −60.0 dBm');
  });

  it('has an empty screen before the analyzer holds a trace', () => {
    const spectrum = readSpectrum(station(new Float32Array(100).fill(-Infinity)))!;
    expect(spectrum).toMatchObject({ trace: [], marker: null });
    for (const state of [{ ...spectrum }, {}]) {
      const { words, lines } = draw(state);
      expect(lines).not.toContain(TRACE);
      expect(words.join(' ')).not.toContain('Mkr');
    }
  });
});

describe('what the game does not simulate', () => {
  const screen = (unit: string, state: object): string => {
    const { c, words } = pen();
    BEHAVIORS[unit].draw?.(c, 2600, 200, { ...BEHAVIORS[unit].defaults, ...state }, '', 0);

    return words.join(' | ');
  };

  it('is "No data" on amplifier B, never a transmit picture', () => {
    expect(screen('hpa', { isKnown: false })).toBe('No data');
  });

  it('shows no LNB as on the air when the LNB switch is unknown', () => {
    const words = screen('redundancy-controller', { isSecondUnitKnown: false, isLnbKnown: false, isModeKnown: false });
    expect(words).toContain('LNB 1 | No data');
    expect(words.match(/Online/gu)).toHaveLength(1);
  });
});
