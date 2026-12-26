import { ScreenTexture } from '@app/graphics/screen-texture';
import { LinearSRGBColorSpace, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { describe, expect, it } from 'vitest';

describe('ScreenTexture', () => {
  it('is stored as three.js stores video: plain colors on the card, sRGB for the shader', () => {
    const map = new ScreenTexture(document.createElement('canvas'), 8);
    expect(map).toMatchObject({ isVideoTexture: true, colorSpace: SRGBColorSpace, flipY: false, anisotropy: 8 });
    expect(map.colorSpace).not.toBe(LinearSRGBColorSpace);
    expect(() => map.update()).not.toThrow();
    const before = map.version;
    map.needsUpdate = true;
    expect(map.version).toBe(before + 1);
    expect(new MeshStandardMaterial({ emissiveMap: map }).emissiveMap).toBe(map);
  });
});
