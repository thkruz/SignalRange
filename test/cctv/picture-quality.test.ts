import { PictureQuality } from '@app/cctv/picture-quality';
import { displayPreferences } from '@app/game-menu/display-preferences';
import { PRESETS } from '@app/graphics/graphics-settings';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  displayPreferences.set({ graphics: 'auto' });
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
      const { contactShading, glow, fullLight } = quality.settings;
      const at = `${contactShading ? 'shading' : '-'} ${glow ? 'glow' : '-'} ${fullLight ? 'shine' : '-'} ${quality.fit(1000, 500).width}`;
      if (seen.at(-1) !== at) seen.push(at);
    }
    expect(seen).toEqual(['shading glow shine 1000', '- glow shine 1000', '- - shine 1000', '- - - 1000', '- - - 900', '- - - 800', '- - - 600']);
  });

  it('gives up a tenth of the size where simple light alone just misses 60, and no more', () => {
    // As recorded on a tablet with built-in graphics facing two racks: 57 on average, 52 for some seconds, 60 at nine tenths
    const quality = new PictureQuality();
    run(quality, 21.6, 20);
    run(quality, 17.5, 20);
    run(quality, 19.2, 5);
    for (let i = 0; i < 20; i++) {
      run(quality, 16.7, 2);
      run(quality, 19.2, 1);
    }
    expect(quality.fit(1440, 707).width).toBe(1296);
  });

  it('keeps small text on screens readable where a smaller picture gains nothing', () => {
    const quality = new PictureQuality();
    run(quality, 21.6, 120);
    expect(quality.settings.glow).toBe(false);
    expect(quality.fit(1440, 707).width).toBe(1296);
  });

  it('gets its quality back when the computer is quick again', () => {
    const quality = new PictureQuality();
    run(quality, 70, 10);
    expect(quality.isBest).toBe(false);
    // From the smallest picture, each step up waits twice as long as the one before
    run(quality, 16.7, 700);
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
    displayPreferences.set({ graphics: 'high' });
    const quality = new PictureQuality();
    run(quality, 10, 60);
    expect(quality.fps).toBe(8);
  });

  it('draws Ultra on a dense screen in up to 4K, and Potato in half the size', () => {
    vi.stubGlobal('devicePixelRatio', 3);
    displayPreferences.set({ graphics: 'ultra' });
    expect(new PictureQuality().fit(1920, 1080)).toEqual({ width: 3840, height: 2160 });
    displayPreferences.set({ graphics: 'high' });
    expect(new PictureQuality().fit(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    displayPreferences.set({ graphics: 'potato' });
    expect(new PictureQuality().fit(1920, 1080)).toEqual({ width: 960, height: 540 });
    vi.unstubAllGlobals();
  });

  it('makes the picture smaller by the share that the player chose, on every screen', () => {
    const half = { ...PRESETS.high, scale: 0.5 };
    displayPreferences.set({ graphics: 'custom', customGraphics: half });
    for (const ratio of [1, 1.5, 3]) {
      vi.stubGlobal('devicePixelRatio', ratio);
      displayPreferences.set({ graphics: 'high' });
      const full = new PictureQuality().fit(1280, 720).width;
      displayPreferences.set({ graphics: 'custom' });
      expect(new PictureQuality().fit(1280, 720).width, `${ratio}`).toBe(full / 2);
    }
    vi.unstubAllGlobals();
  });
});
