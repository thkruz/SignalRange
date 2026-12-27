import { EARTH_TILE_MAX_LEVEL, EarthTiles, earthTileLevel, earthTilesInView } from '@app/components/geo-map/earth-tiles';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WORLD = { west: -180, east: 180, north: 90, south: -90 };
/** Two degrees around 22 N, 117.5 W */
const NEAR = { west: -118.5, east: -116.5, north: 22.5, south: 21.5 };

class FakeImage {
  static all: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = '';
  constructor() {
    FakeImage.all.push(this);
  }
}

describe('which tiles a view needs', () => {
  it('asks for the level that matches the screen, and never past the finest', () => {
    expect(earthTileLevel(360 / 1024)).toBe(0);
    expect(earthTileLevel(360 / 1025)).toBe(1);
    expect(earthTileLevel(360 / 65536)).toBe(6);
    expect(earthTileLevel(0.0001)).toBe(EARTH_TILE_MAX_LEVEL);
  });

  it('covers the world with two tiles at level 0', () => {
    expect(earthTilesInView(WORLD, 0)).toHaveLength(2);
    expect(earthTilesInView(WORLD, 2)).toHaveLength(32);
  });

  it('finds the tile over a known place', () => {
    // Level 6 tiles are 2.8125 degrees wide: 22 N, 117.5 W is column 22 and row 24
    expect(earthTilesInView(NEAR, 6)[0]).toEqual({ level: 6, x: 22, y: 24 });
  });
});

describe('drawing and loading', () => {
  const drawImage = vi.fn();
  const ctx = { drawImage } as unknown as CanvasRenderingContext2D;
  const sources = (): string[] => FakeImage.all.map((i) => i.src);

  beforeEach(() => {
    FakeImage.all = [];
    drawImage.mockClear();
    vi.stubGlobal('Image', FakeImage);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks for nothing without an address', () => {
    expect(new EarthTiles('', 'day', vi.fn()).draw(ctx, WORLD, 1000, 1)).toBe(false);
    expect(FakeImage.all).toHaveLength(0);
  });

  it('loads the tiles of the view, then draws them edge to edge', () => {
    const onLoad = vi.fn();
    const tiles = new EarthTiles('https://tiles.example/', 'day', onLoad);
    expect(tiles.draw(ctx, WORLD, 1000, 1)).toBe(false);
    expect(sources().sort()).toEqual(['https://tiles.example/day/0/0/0.jpg', 'https://tiles.example/day/0/1/0.jpg']);
    for (const image of [...FakeImage.all]) image.onload?.();
    expect(onLoad).toHaveBeenCalledTimes(2);
    expect(tiles.draw(ctx, WORLD, 1000, 1)).toBe(true);
    const boxes = drawImage.mock.calls.map((c) => c.slice(5)).sort((a, b) => a[0] - b[0]);
    expect(boxes).toEqual([
      [0, 0, 500, 500],
      [500, 0, 500, 500],
    ]);
  });

  it('shows the matching part of a coarser tile while the sharp one loads', () => {
    const tiles = new EarthTiles('https://tiles.example', 'day', vi.fn());
    tiles.draw(ctx, WORLD, 1000, 1);
    for (const image of [...FakeImage.all]) image.onload?.();
    drawImage.mockClear();
    tiles.draw(ctx, { west: -180, east: -90, north: 90, south: 45 }, 1000, 1);
    const [, sx, sy, sw] = drawImage.mock.calls[0];
    expect(sw).toBeLessThan(512);
    expect(sx + sw).toBeLessThanOrEqual(256);
    expect(sy + sw).toBeLessThanOrEqual(128);
  });

  it('stops asking when the server is not there', () => {
    const tiles = new EarthTiles('https://tiles.example', 'day', vi.fn());
    tiles.draw(ctx, WORLD, 4000, 1);
    for (let i = 0; i < 20; i++) for (const image of [...FakeImage.all]) image.onerror?.();
    const asked = FakeImage.all.length;
    expect(asked).toBeLessThanOrEqual(12);
    expect(tiles.draw(ctx, NEAR, 1000, 1)).toBe(false);
    expect(FakeImage.all).toHaveLength(asked);
  });
});
