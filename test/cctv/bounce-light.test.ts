import { BOUNCE_SIZE, lookUniforms, useBounce } from '@app/cctv/indoor/bounce-light';
import { roomMaterial, roomUniforms } from '@app/cctv/indoor/materials';
import { MeshStandardMaterial, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';

const VALUES = BOUNCE_SIZE.x * BOUNCE_SIZE.y * BOUNCE_SIZE.z * 2 * 4;

const shaderOf = (uniforms: ReturnType<typeof roomUniforms>): string => {
  const shader = { ...ShaderLib.standard, uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
  roomMaterial(new MeshStandardMaterial(), uniforms).onBeforeCompile(shader, null as unknown as WebGLRenderer);

  return shader.fragmentShader;
};

describe('light that the rooms throw back', () => {
  it('puts the file in one texture, for the lamps and for the day', () => {
    const uniforms = lookUniforms();
    useBounce(uniforms, new Uint16Array(VALUES));
    expect(uniforms.bounce.value).toBe(1);
    expect(uniforms.bounceMap.value!.image).toMatchObject({ width: BOUNCE_SIZE.x, height: BOUNCE_SIZE.y, depth: BOUNCE_SIZE.z * 2 });
  });

  it('refuses a file of another size', () => {
    expect(() => useBounce(lookUniforms(), new Uint16Array(8))).toThrow(/measured light/u);
  });

  it('finds every place in the shaders of three that it changes', () => {
    const uniforms = roomUniforms();
    useBounce(uniforms, new Uint16Array(VALUES));
    const shader = shaderOf(uniforms);
    expect(shader).toContain('#define ROOM_BOUNCE');
    expect(shader).toContain('envMapRotation * mirrored(reflectVec)');
    expect(shader).toContain('iblIrradiance = bounceLight(');
  });

  it('takes no texture from the 16 of a shader in rooms without a file', () => {
    expect(shaderOf(roomUniforms())).not.toMatch(/bounceMap;|contactMap;/u);
  });
});
