import { CELLS, campCell, noiseGlsl, noisePicture, yardCell } from '@app/graphics/noise-picture';
import { DataUtils } from 'three';
import { describe, expect, it } from 'vitest';

const cellAt = (x: number, y: number, layer: number): number => {
  const wrap = (v: number): number => ((v % CELLS) + CELLS) % CELLS;

  return DataUtils.fromHalfFloat((noisePicture().image.data as unknown as Uint16Array)[(wrap(y) * CELLS + wrap(x)) * 2 + layer]);
};

describe('noise as a picture', () => {
  it('holds the number of each cell, also of those below zero', () => {
    for (const [x, y] of [
      [0, 0],
      [3, 7],
      [-1, -1],
      [-128, 127],
      [90, -40],
    ]) {
      expect(cellAt(x, y, 0)).toBeCloseTo(campCell(x, y), 2);
      expect(cellAt(x, y, 1)).toBeCloseTo(yardCell(x, y), 2);
    }
  });

  it('is spread evenly between 0 and 1 in both layers', () => {
    for (const layer of [0, 1]) {
      const tenths = Array.from({ length: 10 }, () => 0);
      for (let y = 0; y < CELLS; y++) for (let x = 0; x < CELLS; x++) tenths[Math.min(9, Math.floor(cellAt(x, y, layer) * 10))]++;
      for (const n of tenths) expect(n / CELLS ** 2).toBeCloseTo(0.1, 1);
    }
  });

  it('is made once and read by both places', () => {
    expect(noisePicture()).toBe(noisePicture());
    expect(noiseGlsl('camp')).toContain(',0.).r;');
    expect(noiseGlsl('yard')).toContain(',0.).g;');
  });
});
