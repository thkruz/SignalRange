import { BOUNCE_SIZE, lookUniforms, useBounce } from '@app/cctv/indoor/bounce-light';
import { roomMaterial, roomUniforms } from '@app/cctv/indoor/materials';
import { MeshStandardMaterial, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';

const HALF = BOUNCE_SIZE.x * BOUNCE_SIZE.y * BOUNCE_SIZE.z * 4;

describe('light that the rooms throw back', () => {
  it('keeps the even fill until a file is there', () => {
    expect(roomUniforms().bounce.value).toBe(0);
  });

  it('reads the light of the lamps first and that of the day after it', () => {
    const file = new Uint16Array(HALF * 2).fill(1, 0, HALF).fill(2, HALF);
    const uniforms = lookUniforms();
    useBounce(uniforms, file);
    expect(uniforms.bounce.value).toBe(1);
    expect((uniforms.bounceLamps.value!.image as { data: Uint16Array }).data.every((v) => v === 1)).toBe(true);
    expect((uniforms.bounceDay.value!.image as { data: Uint16Array }).data.every((v) => v === 2)).toBe(true);
  });

  it('refuses a file of another size', () => {
    expect(() => useBounce(lookUniforms(), new Uint16Array(8))).toThrow(/measured light/u);
  });

  it('finds every place in the shaders of three that it changes', () => {
    const material = roomMaterial(new MeshStandardMaterial(), roomUniforms());
    const shader = { ...ShaderLib.standard, uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, null as unknown as WebGLRenderer);
    expect(shader.fragmentShader).toContain('envMapRotation * mirrored(reflectVec)');
    expect(shader.fragmentShader).toContain('iblIrradiance = bounceLight(');
    expect(shader.fragmentShader).toContain('reflectedLight.indirectDiffuse *= shade');
  });
});
