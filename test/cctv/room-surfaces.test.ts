import { BOUNCE_SIZE, useBounce } from '@app/cctv/indoor/bounce-light';
import { type BakedLight, bakedMaterial, roomMaterial, roomUniforms } from '@app/cctv/indoor/materials';
import { MeshStandardMaterial, ShaderLib, Texture, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';

type Uniforms = ReturnType<typeof roomUniforms>;

/** The rooms of Galway have a file of measured light, those of Vermont do not */
const measured = (): Uniforms => {
  const uniforms = roomUniforms();
  useBounce(uniforms, new Uint16Array(BOUNCE_SIZE.x * BOUNCE_SIZE.y * BOUNCE_SIZE.z * 2 * 4));

  return uniforms;
};
const LIGHT: BakedLight = { day: new Texture(), white: 1, night: undefined, hasSunPatch: false } as unknown as BakedLight;

const compiled = (material: MeshStandardMaterial): { vertex: string; fragment: string; uniforms: string[] } => {
  const shader = { ...ShaderLib.standard, uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, null as unknown as WebGLRenderer);

  return { vertex: shader.vertexShader, fragment: shader.fragmentShader, uniforms: Object.keys(shader.uniforms) };
};
const named = (name: string, isRelief = false): MeshStandardMaterial => {
  const m = new MeshStandardMaterial({ name });
  m.userData.isRelief = isRelief;

  return m;
};
const samplers = (glsl: string): number => glsl.match(/uniform \w*\s?sampler\w+/gu)?.length ?? 0;

describe('cloth, rubber and brushed paint', () => {
  it.each([
    ['CoatWax', 'cloth'],
    ['BootGreen', 'cloth'],
    ['KeyRed', 'strokes'],
    ['WoodEdge', 'strokes'],
  ])('gives %s its %s in rooms with measured light only', (name, uniform) => {
    const there = compiled(roomMaterial(named(name), measured()));
    expect(there.uniforms).toContain(uniform);
    expect(there.fragment).toContain(`${uniform}.x`);
    expect(there.vertex).toContain('vCloth = uv;');
    const other = compiled(roomMaterial(named(name), roomUniforms()));
    expect(other.uniforms).not.toContain(uniform);
    expect(other.fragment).not.toContain('vCloth');
  });

  it('adds no texture', () => {
    const plain = compiled(roomMaterial(named('Steel'), measured()));
    for (const name of ['CoatNavy', 'BootBlack', 'KeyRed']) expect(samplers(compiled(roomMaterial(named(name), measured())).fragment)).toBe(samplers(plain.fragment));
  });

  it('does not mix up the programs of plain and special materials', () => {
    const keys = ['Steel', 'CoatNavy', 'KeyRed'].map((n) => roomMaterial(named(n), measured()).customProgramCacheKey());
    expect(new Set(keys).size).toBe(3);
  });

  it('keeps clothes out of the light picture, where they have no place', () => {
    const uniforms = measured();
    const coat = roomMaterial(named('CoatYellow'), uniforms);
    expect(bakedMaterial(coat, uniforms, LIGHT, false)).toBe(coat);
    expect(bakedMaterial(roomMaterial(named('KeyRed'), uniforms), uniforms, LIGHT, false).lightMap).toBe(LIGHT.day);
  });
});

describe('walls and floors with a picture of their relief', () => {
  it('lets the lamps and the window shade the relief of a baked wall', () => {
    const uniforms = measured();
    const wall = compiled(bakedMaterial(roomMaterial(named('RoomBack', true), uniforms), uniforms, LIGHT, false)).fragment;
    expect(wall).toContain('float reliefLight(vec3 flatNormal');
    expect(wall).toContain('float scuff = 0. * ');
  });

  it('leaves baked walls without measured light alone', () => {
    const uniforms = roomUniforms();
    const wall = compiled(bakedMaterial(roomMaterial(named('RoomBack'), uniforms), uniforms, LIGHT, false)).fragment;
    // The call is behind this name, and the function is not there
    expect(wall).not.toContain('#define ROOM_BOUNCE');
    expect(wall).not.toContain('float reliefLight(');
  });
});

describe('simple light', () => {
  it('ends the shader before the costly part, on loose things and on furniture with a picture of its light', () => {
    const uniforms = roomUniforms();
    const loose = roomMaterial(named('Steel'), uniforms);
    for (const m of [loose, bakedMaterial(loose, uniforms, LIGHT, false)]) {
      const { fragment, uniforms: names } = compiled(m);
      expect(names).toContain('simple');
      const [start, end] = [fragment.indexOf('if (simple > .5) {'), fragment.indexOf('#include <lights_physical_fragment>')];
      expect(start).toBeGreaterThan(0);
      expect(fragment.slice(start, end)).toContain('return;');
    }
  });
});
