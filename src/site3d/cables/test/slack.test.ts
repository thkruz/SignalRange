import { describe, expect, it } from 'vitest';
import type { RoutedRun } from '../route-cables';
import { hang } from '../slack';
import type { Body } from '../space';

const desk: Body = { key: 'sit-stand-desk.1', low: [0, 710, 0], high: [1600, 737, 800] };

const cable = (id: string, points: [number, number, number][]): RoutedRun => ({ id, kind: 'usb', radiusM: 0.0025, points, runs: [{ points, ends: [] }] }) as unknown as RoutedRun;

const drawnOf = (runs: RoutedRun[]): number[] => hang(runs, [desk], new Map())[0].points.map((p) => Math.round(p[1] * 1000));

describe('slack in desk cables', () => {
  it('hangs a free span onto the desk and keeps its ends', () => {
    const heights = drawnOf([
      cable('a', [
        [0.2, 0.8, 0.4],
        [0.8, 0.8, 0.4],
      ]),
    ]);
    expect(heights[0]).toBe(800);
    expect(heights.at(-1)).toBe(800);
    expect(Math.min(...heights)).toBeLessThan(750);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(739);
  });

  it('leaves cables away from the desk as they were', () => {
    const run = cable('a', [
      [5, 1.8, 0],
      [5.6, 1.8, 0],
    ]);
    expect(drawnOf([run])).toEqual([1800, 1800]);
  });

  it('keeps the same object for a cable that is drawn as before', () => {
    const run = cable('a', [
      [0.2, 0.8, 0.4],
      [0.8, 0.8, 0.4],
    ]);
    const drawn = new Map();
    expect(hang([run], [desk], drawn)[0]).toBe(hang([run], [desk], drawn)[0]);
  });
});
