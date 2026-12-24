import type { PayloadCameraView } from '@app/payload-checkout/payload-session-api';
import { drawRiverScene, groundPosition, inPicture, isInPicture } from '@app/payload-checkout/river-scene';
import { describe, expect, it } from 'vitest';

const narrows = { latDeg: 51.1, lonDeg: -76.6 };

/** 500 km above the narrows, looking down with north up, then turned eastward. */
function view(turnDeg = 0): PayloadCameraView {
  const ground = groundPosition(narrows);
  const lat = (narrows.latDeg * Math.PI) / 180;
  const lon = (narrows.lonDeg * Math.PI) / 180;
  const upward = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const east = [-Math.sin(lon), Math.cos(lon), 0];
  const turn = (turnDeg * Math.PI) / 180;
  const at = (f: (i: number) => number): [number, number, number] => [f(0), f(1), f(2)];
  return {
    utcMs: 0,
    positionKm: at((i) => ground[i] + 500 * upward[i]),
    look: at((i) => -upward[i] * Math.cos(turn) + east[i] * Math.sin(turn)),
    up: at((i) => [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)][i]),
    fovDeg: 37,
    widthPx: 320,
    heightPx: 180,
  };
}

const colorAt = (pixels: Uint8ClampedArray, x: number, y: number) => [...pixels.slice((y * 320 + x) * 4, (y * 320 + x) * 4 + 3)];
/** Brown, silty water: red well above blue, and bright. */
const muddy = (pixels: Uint8ClampedArray): number => {
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    count += pixels[i] > 110 && pixels[i] - pixels[i + 2] > 25 && pixels[i] - pixels[i + 1] < 30 ? 1 : 0;
  }
  return count;
};

describe('river scene', () => {
  it('places the narrows in the middle when the camera looks straight down on it', () => {
    const at = inPicture(view(), narrows);
    expect(at?.x).toBeCloseTo(0, 2);
    expect(at?.y).toBeCloseTo(0, 2);
  });

  it('puts what is east on the right and north at the top', () => {
    expect(inPicture(view(), { latDeg: 51.1, lonDeg: -76 })?.x).toBeGreaterThan(0.1);
    expect(inPicture(view(), { latDeg: 51.5, lonDeg: -76.6 })?.y).toBeGreaterThan(0.1);
  });

  it('loses the narrows when the camera is turned away, and behind the Earth', () => {
    expect(isInPicture(view(5), narrows)).toBe(true);
    expect(isInPicture(view(24), narrows)).toBe(false);
    expect(inPicture(view(), { latDeg: -51.1, lonDeg: 103.4 })).toBeNull();
    expect(inPicture(view(170), narrows)).toBeNull();
  });

  it('draws the same picture again', () => {
    const options = { narrows, flood: 1 };
    expect(drawRiverScene(view(), options)).toEqual(drawRiverScene(view(), options));
  });

  it('shows the water held back in a flood', () => {
    expect(muddy(drawRiverScene(view(), { narrows, flood: 1 }))).toBeGreaterThan(1.5 * muddy(drawRiverScene(view(), { narrows, flood: 0 })));
  });

  it('shows black sky past the edge of the Earth', () => {
    const [r, g, b] = colorAt(drawRiverScene(view(110), { narrows, flood: 1 }), 300, 90);
    expect(Math.max(r, g, b)).toBeLessThan(12);
  });
});
