/**
 * @file Ground map
 * @description Real ground for the spacecraft's camera: NASA Blue Marble Next Generation
 * (public domain, credit NASA Earth Observatory), cut from the tiles of KeepTrack's
 * Earth. Each picture covers a rectangle of latitude and longitude.
 */

type Rgb = [number, number, number];

export interface GroundMap {
  /** Of the left and top edges, degrees. */
  west: number;
  north: number;
  pxPerDeg: number;
  width: number;
  height: number;
  /** RGBA, row by row from the north. */
  pixels: Uint8ClampedArray;
}

/** Forest, for ground outside every map. */
const ELSEWHERE: Rgb = [28, 38, 20];

/** Finest first: 306 m for each pixel around the reach, then 1.2 km for what a turned camera sees. */
const ALDER_NARROWS_FILES = [
  { url: '/images/ground/alder-narrows.jpg', west: -80.15625, north: 53.4375, pxPerDeg: 512 / 1.40625 },
  { url: '/images/ground/alder-narrows-wide.jpg', west: -95.625, north: 61.875 + 5.625, pxPerDeg: 512 / 5.625 },
];

/** Needs a browser. */
export function loadGroundMaps(): Promise<GroundMap[]> {
  return Promise.all(
    ALDER_NARROWS_FILES.map(async ({ url, ...place }) => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`No ground picture ${url}: ${response.status}`);
      }
      const bitmap = await createImageBitmap(await response.blob());
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext('2d');
      if (!context) {
        throw new Error('No canvas to read the ground on');
      }
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return { ...place, width, height, pixels: context.getImageData(0, 0, width, height).data };
    })
  );
}

/** Color of the ground, blended between the four pixels around the point. */
export function groundAt(maps: readonly GroundMap[], latDeg: number, lonDeg: number): Rgb {
  for (const { west, north, pxPerDeg, width, height, pixels } of maps) {
    const x = (lonDeg - west) * pxPerDeg - 0.5;
    const y = (north - latDeg) * pxPerDeg - 0.5;
    if (x >= 0 && y >= 0 && x < width - 1 && y < height - 1) {
      const column = Math.floor(x);
      const row = Math.floor(y);
      const fx = x - column;
      const fy = y - row;
      const at = (row * width + column) * 4;
      const below = at + width * 4;
      const channel = (c: number): number => (pixels[at + c] * (1 - fx) + pixels[at + 4 + c] * fx) * (1 - fy) + (pixels[below + c] * (1 - fx) + pixels[below + 4 + c] * fx) * fy;
      return [channel(0), channel(1), channel(2)];
    }
  }
  return ELSEWHERE;
}
