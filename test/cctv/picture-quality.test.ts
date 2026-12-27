import { PictureQuality, shortestWait } from '@app/cctv/picture-quality';
import { displayPreferences } from '@app/game-menu/display-preferences';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  displayPreferences.set({ quality3d: 'auto' });
});
afterEach(() => vi.restoreAllMocks());

describe('PictureQuality', () => {
  const run = (quality: PictureQuality, paceMs: number, seconds: number, fps = 60): void => {
    for (let ms = 0; ms < seconds * 1000; ms += paceMs) quality.watch(paceMs, fps);
  };

  it('turns every effect off before it makes the picture smaller, and never draws less often', () => {
    const quality = new PictureQuality();
    const seen: string[] = [];
    for (let i = 0; i < 2000; i++) {
      quality.watch(50, 60);
      const { hasContactShading, isPlain, isSimple, fps } = quality;
      const at = `${hasContactShading ? 'shading' : '-'} ${isPlain ? '-' : 'glow'} ${isSimple ? '-' : 'shine'} ${quality.fit(1000, 500).width} ${fps}`;
      if (seen.at(-1) !== at) seen.push(at);
    }
    expect(seen).toEqual(['shading glow shine 1000 60', '- glow shine 1000 60', '- - shine 1000 60', '- - - 1000 60', '- - - 800 60', '- - - 600 60']);
  });

  it('keeps the full size, for text on screens, where only effects cost 60 pictures a second', () => {
    // As recorded on a tablet with built-in graphics in the equipment room, where a smaller picture gained nothing
    const quality = new PictureQuality();
    run(quality, 21.6, 120);
    expect(quality.isPlain).toBe(true);
    expect(quality.fit(1440, 707).width).toBe(1440);
  });

  it('gets its quality back when the computer is quick again', () => {
    const quality = new PictureQuality();
    run(quality, 70, 10);
    expect(quality.isBest).toBe(false);
    run(quality, 16.7, 400);
    expect(quality.isBest).toBe(true);
  });

  it('tries again less often each time the better picture proves too much', () => {
    const quality = new PictureQuality();
    let tries = 0;
    for (let ms = 0; ms < 600_000; ) {
      const paceMs = quality.isBest ? 33 : 16.7;
      const wasBest = quality.isBest;
      quality.watch(paceMs, 60);
      if (quality.isBest && !wasBest) tries++;
      ms += paceMs;
    }
    expect(tries).toBeGreaterThan(1);
    expect(tries).toBeLessThan(7);
  });

  it('judges a view that draws seldom by its own pace', () => {
    const quality = new PictureQuality();
    run(quality, 83.3, 60, 12);
    expect(quality.isBest).toBe(true);
    run(quality, 125, 60, 12);
    expect(quality.isBest).toBe(false);
  });

  it('leaves a computer without a graphics card at its slow step, whatever the setting', () => {
    vi.spyOn(document, 'cookie', 'get').mockReturnValue('sr-graphics=software');
    displayPreferences.set({ quality3d: 'high' });
    const quality = new PictureQuality();
    run(quality, 10, 60);
    expect(quality.fps).toBe(8);
  });
});

describe('shortestWait', () => {
  it('gives at least 60 pictures a second on every common screen, and few more on the fast ones', () => {
    for (const hz of [60, 75, 90, 100, 120, 144, 165, 240]) {
      const frame = 1000 / hz;
      const pace = 1000 / (Math.ceil(shortestWait(60) / frame) * frame);
      expect(pace, `${hz} Hz`).toBeGreaterThanOrEqual(59.9);
      expect(pace, `${hz} Hz`).toBeLessThanOrEqual(100.1);
    }
  });
});
