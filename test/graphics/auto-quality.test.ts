import { displayPreferences } from '@app/game-menu/display-preferences';
import { AutoQuality } from '@app/graphics/auto-quality';
import { beforeEach, describe, expect, it } from 'vitest';

const make = (start = 0): AutoQuality => new AutoQuality('here', [20, 40], () => start);
const run = (quality: AutoQuality, paceMs: number, seconds: number): void => {
  for (let ms = 0; ms < seconds * 1000; ms += paceMs) quality.watch(paceMs);
};

beforeEach(() => {
  localStorage.clear();
  displayPreferences.set({ quality3d: 'auto' });
});

describe('AutoQuality', () => {
  it('gives up looks within seconds where 50 pictures a second are missed, but no more than the pace asks for', () => {
    const quality = make();
    run(quality, 21.3, 5);
    expect(quality.step).toBe(1);
    run(quality, 21.3, 60);
    expect(quality.step).toBe(1);
    run(quality, 45, 10);
    expect(quality.step).toBe(2);
  });

  it('needs no longer on a computer that draws only four pictures a second', () => {
    const quality = make();
    run(quality, 250, 4);
    expect(quality.step).toBe(1);
  });

  it('is not put off by a few long waits', () => {
    const quality = make();
    for (let i = 0; i < 6; i++) {
      quality.watch(900);
      run(quality, 16.7, 0.4);
    }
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

  it('does not take a middling pace for proof that better looks are possible', () => {
    const quality = make(1);
    run(quality, 19, 200);
    expect(quality.step).toBe(1);
  });

  it('remembers each kind of place by itself, and starts anew when what it remembers makes no sense', () => {
    run(make(), 70, 30);
    expect(new AutoQuality('there', [20, 40], () => 1).step).toBe(1);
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
