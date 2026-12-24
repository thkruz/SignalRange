import { PictureQuality } from '@app/cctv/picture-quality';
import { describe, expect, it } from 'vitest';

describe('PictureQuality', () => {
  const run = (quality: PictureQuality, holdMs: number, seconds: number): void => {
    for (let ms = 0; ms < seconds * 1000; ms += holdMs) quality.watch(holdMs);
  };

  it('is not put off by a few long waits', () => {
    const quality = new PictureQuality(0);
    for (let i = 0; i < 6; i++) {
      quality.watch(900);
      run(quality, 16.7, 0.4);
    }
    expect(quality.isBest).toBe(true);
  });

  it('gives up detail on a slow computer, but never the pace a graphics card can keep', () => {
    const quality = new PictureQuality(0);
    run(quality, 70, 30);
    expect(quality.isBest).toBe(false);
    expect(quality.hasContactShading).toBe(false);
    expect(quality.fps).toBe(30);
  });

  it('gets its quality back when the computer is quick again', () => {
    const quality = new PictureQuality(0);
    run(quality, 70, 10);
    expect(quality.isBest).toBe(false);
    run(quality, 16.7, 45);
    expect(quality.isBest).toBe(true);
  });

  it('tries again less often each time the better picture proves too much', () => {
    const quality = new PictureQuality(0);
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

  it('leaves a computer without a graphics card at its slow step', () => {
    const quality = new PictureQuality(3);
    run(quality, 10, 60);
    expect(quality.fps).toBe(8);
  });
});
