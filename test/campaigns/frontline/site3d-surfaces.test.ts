import { asSurface, plainSurface, type Surface, surfaceNumbers } from '@app/campaigns/frontline/site3d/surfaces';
import type { Sky } from '@app/campaigns/frontline/site3d/terrain';
import { makeAlike, programKind } from '@app/cctv/scene/alike';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

const white = (): { value: THREE.Color } => ({ value: new THREE.Color(1, 1, 1) });
const sky: Sky = { dull: { value: 0 }, gain: { value: 1 }, tint: white(), inner: white(), wet: { value: 0 }, snow: { value: 0 }, bare: { value: 0 }, simple: { value: 0 } };
const picture = (): THREE.Texture => new THREE.DataTexture(new Uint8Array(4), 1, 1);
const compiled = (m: THREE.Material): { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string } => {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  const shader = { uniforms: {}, vertexShader, fragmentShader };
  m.onBeforeCompile(shader as never, null as never);

  return shader;
};

const SURFACES: Surface[] = [
  {},
  { isBaked: true },
  { isBaked: true, isWithin: true },
  { isWithin: true, isTrodden: true, dirt: { runs: 0, tone: 0.3 } },
  { isShaded: true, dirt: { runs: 0.3, tone: 0.42, mud: 1, height: 0.7 }, weather: { most: 0.94 } },
  { isGrayed: true, weather: { most: 0.94, isSheet: true } },
];

describe('surfaces of a Campaign 6 site', () => {
  /** A new kind here makes the wait at the start of every mission longer: give the shader one more number instead */
  it('needs at most 4 programs for the solid things of the camp', () => {
    const root = new THREE.Group();
    for (const surface of SURFACES)
      for (const maps of [[], ['map'], ['map', 'normalMap', 'roughnessMap'], ['map', 'emissiveMap', 'metalnessMap']])
        for (const side of [THREE.FrontSide, THREE.DoubleSide])
          for (const copies of [0, 1, 2]) {
            const m = new THREE.MeshStandardMaterial({ side, ...Object.fromEntries(maps.map((name) => [name, picture()])) });
            asSurface(m, surface, sky);
            const g = new THREE.BoxGeometry();
            const o = copies ? new THREE.InstancedMesh(g, m, 2) : new THREE.Mesh(g, m);
            if (copies === 2) (o as THREE.InstancedMesh).setColorAt(0, new THREE.Color(0.5, 0.5, 0.5));
            root.add(o);
          }
    const kinds = (): number => new Set(root.children.map((o) => programKind(o as THREE.Mesh, (o as THREE.Mesh).material as THREE.MeshStandardMaterial))).size;
    expect(kinds()).toBeGreaterThan(20);
    makeAlike(root, { isYard: true });
    expect(kinds()).toBeLessThanOrEqual(4);
  });

  it('uses the same text for all of them, and says in numbers what each one is', () => {
    const shaders = SURFACES.map((surface) => {
      const m = new THREE.MeshStandardMaterial();
      asSurface(m, surface, sky);

      return { key: m.customProgramCacheKey(), ...compiled(m) };
    });
    expect(new Set(shaders.map((s) => s.key + s.vertexShader + s.fragmentShader)).size).toBe(1);
    expect(shaders[4].uniforms.uDirt.value).toEqual(new THREE.Vector4(0.3, 0.42, 1, 0.7));
    expect(shaders[5].uniforms.uSky.value).toEqual(new THREE.Vector4(0, 0.94, 1, 0));
    expect(shaders[2].uniforms.uHour).toBe(sky.inner);
    expect(shaders[1].uniforms.uHour).toBe(sky.tint);
  });

  it('has a key of its own for every other text', () => {
    const texts = new Map<string, string>();
    for (const surface of [{}, { glow: new THREE.Vector3(0, 1, 0) }, { wind: { value: 0 } }]) {
      const m = new THREE.MeshStandardMaterial();
      asSurface(m, surface, sky);
      const { vertexShader, fragmentShader } = compiled(m);
      texts.set(vertexShader + fragmentShader, m.customProgramCacheKey());
    }
    expect(texts.size).toBe(3);
    expect(new Set(texts.values()).size).toBe(3);
  });

  it('leaves a plain one as its model has it', () => {
    const m = new THREE.MeshStandardMaterial();
    plainSurface(m, true, sky);
    const { uDirt, uPlace, uSky } = surfaceNumbers({ isWithin: true });
    expect([uDirt.value.lengthSq(), uSky.value.lengthSq()]).toEqual([0, 0]);
    expect(uPlace.value.toArray()).toEqual([0, 0, 0, 1]);
    expect(m.userData.isWithin).toBe(true);
  });
});
