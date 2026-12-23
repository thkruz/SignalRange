/**
 * @file connector-materials - Metals, plastics and rubber of the connector view, with their wear in the shader
 * @description Every surface carries two numbers per vertex: `prone` (how readily it corrodes) and `damp` (how
 * readily water stays on it). Lengths are centimeters.
 */

import * as THREE from 'three';

export type Finish =
  | 'gold'
  | 'nickel'
  | 'brass'
  | 'copper'
  | 'steel'
  | 'aluminum'
  | 'anodized'
  | 'blackPlastic'
  | 'grayPlastic'
  | 'whitePlastic'
  | 'rubber'
  | 'dielectric'
  | 'seal'
  | 'cable'
  | 'void'
  | 'cloth';

interface Spec {
  color: number;
  metal: number;
  rough: number;
  /** Height of the surface grain and how many grains to a centimeter */
  grain?: [height: number, scale: number];
  coat?: number;
}

const SPECS: Record<Finish, Spec> = {
  gold: { color: 0xe9b95a, metal: 1, rough: 0.2, grain: [0.0004, 60] },
  nickel: { color: 0xc3bfb6, metal: 1, rough: 0.26, grain: [0.0006, 50] },
  brass: { color: 0xc9a35a, metal: 1, rough: 0.28, grain: [0.0006, 50] },
  copper: { color: 0xd98a5e, metal: 1, rough: 0.22, grain: [0.0004, 60] },
  steel: { color: 0xa9a9a6, metal: 1, rough: 0.34, grain: [0.0008, 40] },
  aluminum: { color: 0xb9bbbc, metal: 1, rough: 0.42, grain: [0.001, 45] },
  anodized: { color: 0x2c2f31, metal: 0.75, rough: 0.42, grain: [0.0008, 60] },
  blackPlastic: { color: 0x17181a, metal: 0, rough: 0.5, grain: [0.0009, 60] },
  grayPlastic: { color: 0x43474a, metal: 0, rough: 0.55, grain: [0.0012, 55] },
  whitePlastic: { color: 0xc9cbc8, metal: 0, rough: 0.48, grain: [0.0008, 55] },
  rubber: { color: 0x141414, metal: 0, rough: 0.72, grain: [0.0016, 40] },
  dielectric: { color: 0xe8e6dc, metal: 0, rough: 0.42, grain: [0.0008, 30], coat: 0.15 },
  seal: { color: 0xc4501c, metal: 0, rough: 0.45, coat: 0.2 },
  cable: { color: 0x1b1c1d, metal: 0, rough: 0.58, grain: [0.0008, 50] },
  void: { color: 0x050505, metal: 0, rough: 0.95 },
  cloth: { color: 0x3b403a, metal: 0, rough: 0.95 },
};

const NOISE = /* glsl */ `
varying vec3 vCm; varying vec2 vWear;
uniform float uCrust; uniform float uWet; uniform vec2 uGrain;
float cvH(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float cvN(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(cvH(i),cvH(i+vec3(1,0,0)),f.x),mix(cvH(i+vec3(0,1,0)),cvH(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(cvH(i+vec3(0,0,1)),cvH(i+vec3(1,0,1)),f.x),mix(cvH(i+vec3(0,1,1)),cvH(i+vec3(1,1,1)),f.x),f.y),f.z); }
float cvF(vec3 p){ return cvN(p)*.5+cvN(p*2.1+3.7)*.27+cvN(p*4.3+9.1)*.15+cvN(p*8.7+1.3)*.08; }
`;

export interface Wear {
  corrosion: number;
  moisture: number;
}

/** One set per picture: the materials share its wear */
export function connectorMaterials(wear: Wear): Record<Finish, THREE.MeshPhysicalMaterial> {
  const made = {} as Record<Finish, THREE.MeshPhysicalMaterial>;
  for (const [name, spec] of Object.entries(SPECS) as [Finish, Spec][]) {
    const m = new THREE.MeshPhysicalMaterial({ color: spec.color, metalness: spec.metal, roughness: spec.rough, side: THREE.DoubleSide });
    if (spec.coat) {
      m.clearcoat = spec.coat;
      m.clearcoatRoughness = 0.3;
    }
    m.name = name;
    const cloth = name === 'cloth';
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uCrust = { value: wear.corrosion };
      shader.uniforms.uWet = { value: wear.moisture };
      shader.uniforms.uGrain = { value: new THREE.Vector2(...(spec.grain ?? [0, 1])) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float prone; attribute float damp; varying vec3 vCm; varying vec2 vWear;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCm = position; vWear = vec2(prone, damp);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${NOISE}`)
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          float cvK = uCrust*vWear.x, cvM = 0., cvDull = 0., cvBump = 0.;
          if (cvK > .01) {
            vec3 q = vCm*8.+1.6*vec3(cvN(vCm*5.),cvN(vCm*5.+31.),cvN(vCm*5.+67.));
            float n = cvF(q)*.72+cvF(vCm*31.)*.28;
            float edge = mix(.8,.43,cvK);
            cvM = smoothstep(edge-.07, edge+.05, n);
            cvDull = clamp(cvK*1.5,0.,1.)*(.55+.45*cvN(vCm*5.+4.));
            float fine = cvN(vCm*46.);
            float white = smoothstep(.5,.62,cvF(vCm*13.+17.));
            vec3 green = mix(vec3(.03,.13,.095), vec3(.12,.34,.26), fine*.6+.4*cvN(vCm*90.));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.105,.075,.05)*(.7+.6*fine), cvDull*.82);
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(green, vec3(.56,.62,.55)*(.6+.45*fine), white*.62), cvM);
            cvBump = cvM*(.006+.010*cvF(vCm*24.));
          }
          float cvWetness = uWet*vWear.y>.01 ? smoothstep(.62-.4*uWet*vWear.y, .7-.4*uWet*vWear.y, cvF(vCm*2.6+5.)) : 0.;
          diffuseColor.rgb *= 1.-.3*cvWetness*(1.-metalness);
          ${cloth ? 'vec2 w=vCm.xz*15.; float weave=sin(w.x)*sin(w.y)*.5+.5; diffuseColor.rgb*=(.78+.22*weave)*(.85+.3*cvF(vCm*3.)); cvBump=weave*.012+.006*cvN(vCm*40.);' : ''}
          cvBump += uGrain.x*cvN(vCm*uGrain.y)*(1.-cvWetness);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor *= .95+.1*cvN(vCm*4.+2.);
          roughnessFactor = mix(roughnessFactor, max(roughnessFactor,.62), cvDull*.85);
          roughnessFactor = mix(roughnessFactor, .95, cvM);
          roughnessFactor = mix(roughnessFactor, ${cloth ? '.35' : '.16'}, cvWetness*(1.-.6*cvM)*(1.-metalness));`
        )
        .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\niblIrradiance *= .28;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= (1.-cvM)*(1.-.45*cvDull);')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
          { vec3 px=dFdx(-vViewPosition), py=dFdy(-vViewPosition); vec3 r1=cross(py,normal), r2=cross(normal,px); float det=dot(px,r1);
            vec3 g=sign(det)*(dFdx(cvBump)*r1+dFdy(cvBump)*r2); normal=normalize(abs(det)*normal-g); }`
        );
    };
    m.customProgramCacheKey = () => (cloth ? 'cv-cloth' : 'cv');
    made[name] = m;
  }

  return made;
}

/** Clear water: bends what is behind it, with a hard bright glint */
export const waterMaterial = (): THREE.MeshPhysicalMaterial =>
  new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.015, metalness: 0, transmission: 1, ior: 1.33, thickness: 0.1, specularIntensity: 1, envMapIntensity: 2.6 });

export const crustMaterial = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0, flatShading: true });
