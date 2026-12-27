import { PictureQuality } from '@app/cctv/picture-quality';
import { displayPreferences } from '@app/game-menu/display-preferences';
import { hasBuiltInGraphics } from '@app/graphics/graphics-check';
import { firstQuality, QUALITY } from '@app/site3d/interaction/stage';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(import('@app/graphics/graphics-check'), async (original) => ({ ...(await original()), hasBuiltInGraphics: vi.fn(() => true) }));

beforeEach(() => {
  localStorage.clear();
  displayPreferences.set({ graphics: 'auto' });
  vi.mocked(hasBuiltInGraphics).mockReturnValue(true);
});

describe('the first picture on built-in graphics', () => {
  it('has no effects and simple light, in a room and in the field', () => {
    const room = new PictureQuality();
    const simple = { contactShading: false, glow: false, fullLight: false };
    expect(room.settings).toMatchObject(simple);
    expect(room.fit(1000, 500).width).toBe(1000);
    expect(QUALITY[firstQuality()].settings).toMatchObject(simple);
  });

  it('is the best one on a graphics card, and where the player asks for it', () => {
    vi.mocked(hasBuiltInGraphics).mockReturnValue(false);
    expect(new PictureQuality().isBest).toBe(true);
    expect(firstQuality()).toBe(0);
    vi.mocked(hasBuiltInGraphics).mockReturnValue(true);
    displayPreferences.set({ graphics: 'high' });
    expect(new PictureQuality().isBest).toBe(true);
  });
});
