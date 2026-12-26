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

  it('keeps the sharp picture where the pace holds, however long the card lets a picture wait', () => {
    // As recorded on a tablet with built-in graphics: 30 pictures a second, each finished after some 100 ms
    const drawn = (quality: PictureQuality, seconds: number, cardMs: number): void => {
      for (let ms = 0; ms < seconds * 1000; ms += 33.4) {
        if (quality.fps < 60) quality.rest(16.7);
        quality.watch(16.7, cardMs);
      }
    };
    localStorage.setItem('__SR_3D_STEP__', '{"rooms":2}');
    const quality = new PictureQuality();
    const full = quality.fit(1440, 831);
    drawn(quality, 50, 100);
    expect(quality.fit(1440, 831)).toEqual(full);
    // And it comes back from the small picture, which waits just as long
    localStorage.setItem('__SR_3D_STEP__', '{"rooms":3}');
    const small = new PictureQuality();
    expect(small.fit(1440, 831).width).toBeLessThan(full.width);
    drawn(small, 65, 100);
    expect(small.fit(1440, 831)).toEqual(full);
  });

  it('makes the picture smaller where even 17 pictures a second are too many', () => {
    localStorage.setItem('__SR_3D_STEP__', '{"rooms":2}');
    const quality = new PictureQuality();
    const full = quality.fit(1440, 831);
    for (let i = 0; i < 200; i++) {
      quality.rest(16.7);
      quality.watch(33.4, 100);
    }
    expect(quality.fit(1440, 831)).toEqual(full);
    for (let i = 0; i < 200; i++) {
      quality.rest(16.7);
      quality.watch(66.8, 100);
    }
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
