import { displayPreferences } from '@app/game-menu/display-preferences';
import { frameLimit, inPace, shortestWait } from '@app/graphics/frame-limit';
import { type GraphicsSettings, isChoice, offered, PRESETS, SETTING_ROWS } from '@app/graphics/graphics-settings';
import { pixelRatio } from '@app/graphics/picture-size';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('the graphics presets', () => {
  it('never look worse from one preset to the next, and each one differs', () => {
    const presets = Object.values(PRESETS);
    expect(presets).toHaveLength(5);
    for (let i = 1; i < presets.length; i++) {
      for (const { key } of SETTING_ROWS) expect(Number(presets[i][key]), `${key} ${i}`).toBeGreaterThanOrEqual(Number(presets[i - 1][key]));
      expect(presets[i]).not.toEqual(presets[i - 1]);
    }
  });

  it('use only values that the settings screen offers', () => {
    for (const preset of Object.values(PRESETS)) expect(offered(preset)).toEqual(preset);
  });

  it('turn whatever was saved into values that work', () => {
    for (const saved of [undefined, null, 'x', 4, {}, { scale: '1', glow: 1, density: Number.NaN }]) expect(offered(saved)).toEqual(PRESETS.medium);
    expect(offered({ ...PRESETS.high, scale: 0.64, edges: 900, more: 1 })).toEqual({ ...PRESETS.high, scale: 0.6, edges: 8 } satisfies GraphicsSettings);
    expect(['auto', 'custom', 'potato', 'ultra'].every(isChoice)).toBe(true);
    expect(['toString', '', null, 3].some(isChoice)).toBe(false);
  });
});

describe('picture size', () => {
  it('goes beyond 1440p only where the full sharpness is asked for', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const pixels = (density: number): number => 1920 * 1080 * pixelRatio(1920, 1080, density) ** 2;
    expect(pixels(1)).toBeCloseTo(1920 * 1080);
    expect(pixels(2)).toBeCloseTo(3_700_000);
    expect(pixels(3)).toBeGreaterThan(8_200_000);
  });
});

describe('the frame limit', () => {
  it('is no sign of a slow computer', () => {
    displayPreferences.set({ frameLimit: 30 });
    expect(frameLimit()).toBe(30);
    expect(inPace(34)).toBe(17);
    expect(inPace(50)).toBe(25);
    displayPreferences.set({ frameLimit: 'screen' });
    expect(shortestWait(frameLimit())).toBe(0);
    expect(inPace(21)).toBe(21);
  });

  it('gives at least 60 pictures a second on every common screen, and few more on the fast ones', () => {
    for (const hz of [60, 75, 90, 100, 120, 144, 165, 240]) {
      const frame = 1000 / hz;
      const pace = 1000 / (Math.ceil(shortestWait(60) / frame) * frame);
      expect(pace, `${hz} Hz`).toBeGreaterThanOrEqual(59.9);
      expect(pace, `${hz} Hz`).toBeLessThanOrEqual(100.1);
    }
  });
});
