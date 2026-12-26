import { displayPreferences } from '@app/game-menu/display-preferences';
import { AutoQuality } from '@app/graphics/auto-quality';
import { beforeEach, describe, expect, it } from 'vitest';

const make = (start = 0): AutoQuality => new AutoQuality('here', 2, () => start);
const run = (quality: AutoQuality, holdMs: number, seconds: number, cardMs = 0): void => {
  for (let ms = 0; ms < seconds * 1000; ms += holdMs) quality.watch(holdMs, cardMs);
};

beforeEach(() => {
  localStorage.clear();
  displayPreferences.set({ quality3d: 'auto' });
});

describe('AutoQuality', () => {
  it('is not put off by a few long waits', () => {
    const quality = make();
    for (let i = 0; i < 6; i++) {
      quality.watch(900);
      run(quality, 16.7, 0.4);
    }
    expect(quality.step).toBe(0);
  });

  it('goes down when the graphics card falls behind though the page is held up little', () => {
    // As measured in the Vermont room with an overloaded card: 34 ms between frames, 166 ms until a picture is finished
    const quality = make();
    run(quality, 34, 4, 166);
    expect(quality.step).toBeGreaterThan(0);
  });

  it('leaves a card alone that keeps up', () => {
    const quality = make();
    run(quality, 20, 30, 69);
    expect(quality.step).toBe(0);
  });

  it('starts where the last visit ended, and goes up again only after a longer proof', () => {
    run(make(), 70, 30);
    const next = make();
    expect(next.step).toBe(2);
    run(next, 16.7, 45);
    expect(next.step).toBe(2);
    run(next, 16.7, 30);
    expect(next.step).toBe(1);
    // Not proven yet
    expect(make().step).toBe(2);
    run(next, 16.7, 35);
    expect(make().step).toBe(1);
  });

  it('counts the time between two pictures too, but not a long stretch without any', () => {
    // 30 pictures a second on a 60 Hz screen: every second frame draws
    const quality = make(2);
    for (let ms = 0; ms < 11_000; ms += 33.4) {
      quality.watch(16.7);
      quality.rest(16.7);
    }
    expect(quality.step).toBe(1);
    const still = make(2);
    for (let i = 0; i < 20; i++) {
      still.watch(16.7);
      for (let ms = 0; ms < 30_000; ms += 16.7) still.rest(16.7);
    }
    expect(still.step).toBe(2);
  });

  it('remembers each kind of place by itself, and starts anew when what it remembers makes no sense', () => {
    run(make(), 70, 30);
    expect(new AutoQuality('there', 2, () => 1).step).toBe(1);
    for (const text of ['{broken', 'null', '{"here":9}', '{"here":"1"}']) {
      localStorage.setItem('__SR_3D_STEP__', text);
      expect(make().step).toBe(0);
    }
  });

  it('follows the setting at once and does not touch what automatic remembers', () => {
    const quality = make();
    displayPreferences.set({ quality3d: 'low' });
    expect(quality.sync()).toBe(true);
    expect(quality.step).toBe(2);
    run(quality, 16.7, 100);
    expect(quality.step).toBe(2);
    displayPreferences.set({ quality3d: 'high' });
    expect(quality.watch(70)).toBe(true);
    run(quality, 70, 30);
    expect(quality.step).toBe(0);
    displayPreferences.set({ quality3d: 'auto' });
    expect(quality.sync()).toBe(false);
    expect(quality.step).toBe(0);
  });
});
