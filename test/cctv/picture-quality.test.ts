import { PictureQuality } from '@app/cctv/picture-quality';
import { displayPreferences } from '@app/game-menu/display-preferences';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  displayPreferences.set({ quality3d: 'auto' });
});
afterEach(() => vi.restoreAllMocks());

describe('PictureQuality', () => {
  const run = (quality: PictureQuality, holdMs: number, seconds: number): void => {
    for (let ms = 0; ms < seconds * 1000; ms += holdMs) quality.watch(holdMs);
  };

  it('gives up detail on a slow computer, but never the pace a graphics card can keep', () => {
    const quality = new PictureQuality();
    expect(quality.isBest).toBe(true);
    run(quality, 70, 30);
    expect(quality.isBest).toBe(false);
    expect(quality.hasContactShading).toBe(false);
    expect(quality.fps).toBe(30);
  });

  it('draws less often before it makes the picture smaller, so text on screens stays sharp', () => {
    localStorage.setItem('__SR_3D_STEP__', '{"rooms":1}');
    const quality = new PictureQuality();
    const full = quality.fit(1440, 831);
    expect(quality.fps).toBe(60);
    while (quality.fps === 60) quality.watch(70);
    expect(quality.fps).toBe(30);
    expect(quality.fit(1440, 831)).toEqual(full);
    run(quality, 70, 10);
    expect(quality.fps).toBe(30);
    expect(quality.fit(1440, 831).width).toBeLessThan(full.width);
  });

  it('gets its quality back when the computer is quick again', () => {
    const quality = new PictureQuality();
    run(quality, 70, 10);
    expect(quality.isBest).toBe(false);
    run(quality, 16.7, 75);
    expect(quality.isBest).toBe(true);
  });

  it('tries again less often each time the better picture proves too much', () => {
    const quality = new PictureQuality();
    let tries = 0;
    for (let ms = 0; ms < 300_000; ) {
      const holdMs = quality.isBest ? 70 : 20;
      const wasBest = quality.isBest;
      quality.watch(holdMs);
      if (quality.isBest && !wasBest) tries++;
      ms += holdMs;
    }
    expect(tries).toBeGreaterThan(1);
    expect(tries).toBeLessThan(6);
  });

  it('leaves a computer without a graphics card at its slow step, whatever the setting', () => {
    vi.spyOn(document, 'cookie', 'get').mockReturnValue('sr-graphics=software');
    displayPreferences.set({ quality3d: 'high' });
    const quality = new PictureQuality();
    run(quality, 10, 60);
    expect(quality.fps).toBe(8);
  });
});
