import { DataTexture, Mesh, MeshStandardMaterial, Scene, UniformsLib, type WebGLRenderer } from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { describe, expect, it } from 'vitest';
import { sharedTextures } from '../../src/graphics/shared-textures';

describe('sharedTextures', () => {
  it('finds the tables of three that would keep a finished scene in memory', () => {
    RectAreaLightUniformsLib.init();
    const table = new DataTexture();
    const material = new MeshStandardMaterial();
    const scene = new Scene().add(new Mesh(undefined, material), new Mesh(undefined, [new MeshStandardMaterial()]));
    const renderer = { properties: { get: (m: unknown) => (m === material ? { uniforms: { dfgLUT: { value: table } } } : {}) } } as unknown as WebGLRenderer;
    const found = sharedTextures(renderer, [scene]);
    const { LTC_FLOAT_1, LTC_HALF_2 } = UniformsLib as unknown as Record<string, DataTexture>;

    expect(found.has(table)).toBe(true);
    // A new three that names them differently shows here, not as a slow page after ten missions
    expect(LTC_FLOAT_1).toBeInstanceOf(DataTexture);
    expect([...found]).toEqual(expect.arrayContaining([LTC_FLOAT_1, LTC_HALF_2]));
    expect(found.size).toBe(5);
  });
});
