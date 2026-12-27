/**
 * @file terrain - The ground of a Campaign 6 site: where gravel, mud and grass are, how high it is, how it looks
 * @description The same plan drives the shader, the relief and the scatter, so stones gather where the ground is loose.
 */

import { noiseGlsl, noisePicture } from '@app/graphics/noise-picture';
import { addSimpleLight, type SimpleLight } from '@app/graphics/simple-light';
import * as THREE from 'three';
import type { SceneLayout } from './world';

const rad = THREE.MathUtils.degToRad;
/** Meters covered by the baked light on the ground */
const SPAN = 30;
/** Baked light is kept as the square root of irradiance over this */
export const FULL = 16;

export function random(seed: number): () => number {
  let s = seed;

  return () => {
    s = (s * 16807) % 2147483647;

    return (s - 1) / 2147483646;
  };
}

export const NOISE = noiseGlsl('camp');

export interface Sky {
  /** 0: clear day. 1: overcast day (which of the two baked lights is used) */
  dull: { value: number };
  /** Strength of the baked light */
  gain: { value: number };
  /** What the hour leaves of that light, outdoors and in the tent */
  tint: { value: THREE.Color };
  inner: { value: THREE.Color };
  wet: { value: number };
  snow: { value: number };
  /** 1: the ground from one layer of each picture, for a slow graphics card */
  bare: { value: number };
  /** 1: light without shine, reflections and soft shadows, for a slow graphics card */
  simple: SimpleLight;
}

/** The sun with a hard shadow, on a surface that faces `n` (as the camera sees it) */
export const SIMPLE_SUN = /* glsl */ `
vec3 simpleSun(vec3 n) {
#if NUM_DIR_LIGHTS > 0
  float open = 1.;
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  if (receiveShadow) {
#ifdef SHADOWMAP_TYPE_PCF
    vec3 at = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
    at.z += directionalLightShadows[0].shadowBias;
    if (all(greaterThan(at.xy, vec2(0.))) && all(lessThan(at, vec3(1.)))) open = texture(directionalShadowMap[0], at);
#else
    open = getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]);
#endif
  }
#endif
  return directionalLights[0].color * open * max(dot(n, directionalLights[0].direction), 0.);
#else
  return vec3(0.);
#endif
}`;

/** Where gravel, mud, grass and wheel tracks are, in three.js x and z: the same shapes in the shader and for stones and plants */
export interface GroundPlan {
  /** GLSL for the signed distances `edge` (yard) and `side` (middle of the track) at vG */
  glsl: string;
  edge: (x: number, z: number) => number;
  side: (x: number, z: number) => number;
  /** 0: gravel yard. 1: churned mud */
  mud: number;
  yard: { x: number; z: number; hx: number; hz: number };
  /** Trodden paths: pairs of points, x and z */
  paths: number[][];
  /** Oil stains: x, z, radius */
  oil: number[][];
}

export function campPlan(layout: SceneLayout): GroundPlan {
  const yard = { x: -1.6, z: -1.2, hx: 7.1, hz: 8.9 };
  const door = [0.2, 0.5];
  const spot = ([x, y]: number[]): number[] => [x, -y];
  const gate = [5.6, 9.6];

  return {
    yard,
    oil: [
      [layout.generator.at[0] + 0.25, -layout.generator.at[1] - 0.05, 0.5],
      [layout.generator.at[0] - 1.3, -layout.generator.at[1] + 0.3, 0.3],
    ],
    paths: [
      [...door, 0.4, 3.2],
      [0.4, 3.2, ...spot(layout.generator.at)],
      [0.4, 3.2, ...gate],
      [0.1, 1.6, ...spot(layout.vsat.at)],
      [...spot(layout.vsat.at), ...spot(layout.skylink.at)],
    ],
    mud: 0,
    glsl: `vec2 q=abs(vG-vec2(${yard.x},${yard.z}))-vec2(${yard.hx},${yard.hz}); float edge=max(q.x,q.y); float side=vG.x-(7.6+1.5*sin(vG.y*.16+.4));`,
    edge: (x, z) => Math.max(Math.abs(x - yard.x) - yard.hx, Math.abs(z - yard.z) - yard.hz),
    side: (x, z) => x - (7.6 + 1.5 * Math.sin(z * 0.16 + 0.4)),
  };
}

export function postPlan(layout: SceneLayout): GroundPlan {
  const [tx, ty] = layout.truck?.at ?? [0, 0];
  const turn = rad(layout.truck?.turn ?? 0);
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const yard = { x: 0.8, z: 0.6, hx: 5.6, hz: 4.4 };
  const f = (v: number): string => v.toFixed(4);

  const spot = (at: number[] | undefined): number[] => [at?.[0] ?? 0, -(at?.[1] ?? 0)];

  return {
    yard,
    oil: [
      [(layout.truck?.at[0] ?? 0) + 0.3, -(layout.truck?.at[1] ?? 0) + 0.4, 0.45],
      [layout.generator.at[0], -layout.generator.at[1], 0.45],
    ],
    paths: [
      [...spot(layout.truck?.at), ...spot(layout.box?.at)],
      [...spot(layout.box?.at), ...spot(layout.network?.at)],
      [...spot(layout.network?.at), ...spot(layout.vsat.at)],
      [...spot(layout.box?.at), ...spot(layout.shelter?.at)],
    ],
    mud: 1,
    glsl: `float edge=(length((vG-vec2(${f(yard.x)},${f(yard.z)}))/vec2(${f(yard.hx)},${f(yard.hz)}))-1.)*4.5;
      float side=(vG.x-(${f(tx)}))*${f(c)}+(-vG.y-(${f(ty)}))*${f(s)};`,
    edge: (x, z) => (Math.hypot((x - yard.x) / yard.hx, (z - yard.z) / yard.hz) - 1) * 4.5,
    side: (x, z) => (x - tx) * c + (-z - ty) * s,
  };
}

export function groundMaterial(maps: Record<string, THREE.Texture>, plan: GroundPlan, sky: Sky): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.96, transparent: true, normalMap: maps.gravelNormal, normalScale: new THREE.Vector2(1.2, 1.2) });
  const mud = plan.mud.toFixed(1);
  // Fuel and oil around the generator and the jerrycans
  const stain = plan.oil
    .map(([x, z, r]) => `diffuseColor.rgb*=1.-.55*smoothstep(${r.toFixed(2)},.05,length(vG-vec2(${x.toFixed(2)},${z.toFixed(2)}))+(fbm(vG*5.)-.47)*.5);`)
    .join(' ');
  m.onBeforeCompile = (s) => {
    Object.assign(
      s.uniforms,
      { uWet: sky.wet, uSnow: sky.snow, uDull: sky.dull, uGain: sky.gain, uHour: sky.tint, uBare: sky.bare, noiseCells: { value: noisePicture() } },
      Object.fromEntries(Object.entries(maps).map(([k, value]) => [k, { value }]))
    );
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vG; varying float vH;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvG=vec2(position.x,-position.y); vH=position.z;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vG; uniform float uWet,uSnow,uBare; uniform sampler2D gravel,gravelNormal,dirt,dirtNormal,grass,grassNormal,light,dullLight; uniform float uDull,uGain; uniform vec3 uHour; varying float vH; ${NOISE}
        float wG,wD,wT,pool,white,worn,fines; mat2 turn=mat2(.809,.588,-.588,.809);
        vec3 two(sampler2D s,vec2 p,float size,float k){ if(uBare>.5) return texture2D(s,p/size).rgb; return mix(texture2D(s,p/size).rgb,texture2D(s,turn*p/(size*1.37)+.37).rgb,k); }
        float way(vec2 a,vec2 b){ vec2 d=b-a,p=vG-a; return length(p-d*clamp(dot(p,d)/dot(d,d),0.,1.)); }
        void weights(){
          ${plan.glsl}
          edge+=(fbm(vG*.9)-.47)*1.9;
          float road=abs(side)-2.3+(fbm(vG*1.1+9.)-.47)*2.;
          wG=smoothstep(-.2,.4,min(edge,road))*smoothstep(.30,.50,fbm(vG*.5+2.)+.12*min(edge,3.));
          wD=max(${mud},clamp(smoothstep(-.7,.5,edge)+smoothstep(.52,.70,fbm(vG*.21+4.))*.6,0.,1.));
          wT=smoothstep(.40,.12,abs(abs(side)-.86))*max(${mud},smoothstep(-.4,.7,edge))*(.6+.6*fbm(vG*.7));
          float trod=1e3; ${plan.paths.map((p) => `trod=min(trod,way(vec2(${p[0].toFixed(3)},${p[1].toFixed(3)}),vec2(${p[2].toFixed(3)},${p[3].toFixed(3)})));`).join(' ')}
          float step1=vnoise(vG*3.1), step2=fbm(vG*1.6+50.);
          float lump=dot(texture2D(gravel,vG*.9).rgb,vec3(.333)); float crumb=(vnoise(vG*13.)-.5)*.22+(vnoise(vG*37.)-.5)*.16+(lump-.4)*.5;
          worn=smoothstep(.55,.22,trod+(step2-.47)*1.5+crumb)*(.4+.5*step1);
          fines=smoothstep(.54,.60,fbm(vG*.62+11.)+.05*step1-crumb*.35);
          float spill=smoothstep(.015,.07,vH);
          wD=max(wD,max(worn*.8,max(fines*.55,spill)));
          float low=fbm(vG*.62+31.)+.10*(1.-wT)-.04*${mud}+clamp((vH+.022)*5.,-.06,.5); // water stands in the hollows
          pool=smoothstep(.375+.05*uWet,.345+.05*uWet,low)*(1.-wG)*max(${mud}*.9,uWet)*(1.-uSnow);
          white=uSnow*smoothstep(.12,.42,fbm(vG*1.4+5.)+.34-.06*wT-.06*(1.-smoothstep(-2.5,0.,edge)));
        }`
      )
      .replace(
        '#include <map_fragment>',
        `weights(); float k=smoothstep(.35,.62,vnoise(vG*.45));
        vec3 cg=two(gravel,vG,1.9,k); float lum=dot(cg,vec3(.33));
        cg=mix(vec3(lum),cg,.75); cg=max((cg-.30)*1.3+.30,0.)*vec3(1.02,.98,.91)*.62;
        vec3 cd=two(dirt,vG,2.7,k)*vec3(1.,.93,.82)*mix(.62,.46,${mud});
        vec3 cy=mix(cg,cd,wD); cy=mix(cy,cd*.55,clamp(wT,0.,.85));
        vec3 cs=two(grass,vG,2.3,k); cs=mix(vec3(dot(cs,vec3(.33))),cs,.75)*mix(vec3(.42,.50,.20),vec3(.66,.63,.32),fbm(vG*.21));
        diffuseColor.rgb=mix(cy,cs,wG)*(.70+.62*fbm(vG*.33+20.))*(.80+.42*fbm(vG*2.6+3.));
        diffuseColor.rgb*=mix(vec3(1.),vec3(.80,.74,.66),clamp(worn*.8+fines*.35,0.,1.)*(1.-wG));
        ${stain}
        diffuseColor.rgb*=1.-.38*uWet;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.045,.036,.026),pool);
        // Wheels press the snow into two gray lanes, darker where the mud comes through in the middle of each
        float lane=smoothstep(.25,.85,wT)*(.6+.4*fbm(vG*2.3));
        vec3 snowed=mix(vec3(.78,.82,.88),vec3(.50,.50,.50),lane*.75)*(.92+.10*vnoise(vG*90.));
        snowed=mix(snowed,vec3(.24,.20,.16),smoothstep(.82,1.,wT)*smoothstep(.46,.66,fbm(vG*3.1+8.))*.7);
        diffuseColor.rgb=mix(diffuseColor.rgb,snowed,white);
        diffuseColor.a=1.-smoothstep(52.,68.,length(vG)+(fbm(vG*.12)-.5)*10.);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor=mix(roughnessFactor,.55,clamp(wT*.7*(1.-wG)+uWet*.8,0.,.8)); roughnessFactor=mix(mix(roughnessFactor,.05,pool),.9,white);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 ng=two(gravelNormal,vG,1.9,k)*2.-1.,nd=ng,ns=ng; if(uBare<.5){ nd=two(dirtNormal,vG,2.7,k)*2.-1.; ns=two(grassNormal,vG,2.3,k)*2.-1.; }
        vec3 nn=mix(mix(ng,nd,clamp(wD*.8+wT*.7,0.,1.)),ns,wG); nn.xy*=normalScale*(1.-pool)*(1.-.65*white);
        nn.xy+=white*(.22+.5*smoothstep(.25,.85,wT))*vec2(vnoise(vG*7.)-.5,vnoise(vG*7.+40.)-.5);
        normal=normalize(tbn*nn);`
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
        { vec2 su=vec2(vG.x,-vG.y)/${SPAN.toFixed(1)}+.5; float far=smoothstep(.42,.495,max(abs(su.x-.5),abs(su.y-.5)));
          vec3 c0=texture2D(light,su).rgb,c1=texture2D(dullLight,su).rgb; vec3 got=mix(c0*c0,c1*c1,uDull)*${FULL.toFixed(1)}*uGain*uHour;
          float open=clamp(dot(got,vec3(.333))/max(dot(iblIrradiance,vec3(.333)),1e-3),0.,1.);
          iblIrradiance=mix(got,iblIrradiance,far); radiance*=mix(open,1.,far); }`
      );
    addSimpleLight(s, sky.simple, {
      helpers: `${SIMPLE_SUN}
        vec3 simpleGround(vec3 n){ vec2 su=vec2(vG.x,-vG.y)/${SPAN.toFixed(1)}+.5; float far=smoothstep(.42,.495,max(abs(su.x-.5),abs(su.y-.5)));
          vec3 c0=texture2D(light,su).rgb,c1=texture2D(dullLight,su).rgb; vec3 got=mix(c0*c0,c1*c1,uDull)*${FULL.toFixed(1)}*uGain*uHour;
          return (mix(got,getIBLIrradiance(n),far)+simpleSun(n))*RECIPROCAL_PI; }`,
      // Standing water shows the sky
      before: 'vec3 up=normalize(vNormal); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.16,.17,.18),pool);',
      light: 'simpleGround(up)',
    });
  };
  m.customProgramCacheKey = () => `ground${mud}`;

  return m;
}

const fract = (v: number): number => v - Math.floor(v);
const hash = (x: number, z: number): number => fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5453);
const soft = (t: number): number => t * t * (3 - 2 * t);

function lumps(x: number, z: number): number {
  const [i, j] = [Math.floor(x), Math.floor(z)];
  const [u, v] = [soft(x - i), soft(z - j)];

  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}

/** Smooth noise in 0..1, about 0.5 on average */
export const wander = (x: number, z: number): number => 0.55 * lumps(x, z) + 0.28 * lumps(x * 2.1 + 5, z * 2.1) + 0.17 * lumps(x * 4.3, z * 4.3 + 9);

/** Half the width of the finely modeled ground, and its step (meters) */
const NEAR = 17.4;
const STEP = 0.12;

export interface Relief {
  mesh: THREE.BufferGeometry;
  height: (x: number, z: number) => number;
}

/**
 * Low swells, wheel ruts, and earth heaped against walls and canvas. The ground stays flat where something stands on it.
 * `flat`: spots as x, z, radius. `heaps`: height that belongs to a wall or canvas nearby.
 */
export function relief(plan: GroundPlan, flat: number[][], heaps: (x: number, z: number) => number): Relief {
  const n = Math.round((2 * NEAR) / STEP) + 1;
  // Distance to the nearest thing on the ground, through a coarse index
  const cells = new Map<string, number[][]>();
  for (const f of flat) {
    const reach = f[2] + 0.5;
    for (let i = Math.floor(f[0] - reach); i <= f[0] + reach; i++) {
      for (let j = Math.floor(f[1] - reach); j <= f[1] + reach; j++) {
        const key = `${i},${j}`;
        const list = cells.get(key) ?? [];
        list.push(f);
        cells.set(key, list);
      }
    }
  }
  const at = (x: number, z: number): number => {
    let free = 1;
    for (const [fx, fz, r] of cells.get(`${Math.floor(x)},${Math.floor(z)}`) ?? []) {
      free = Math.min(free, Math.max(0, (Math.hypot(x - fx, z - fz) - r) / 0.45));
    }
    const side = Math.abs(plan.side(x, z));
    const track = Math.abs(side - 0.86);
    const rut = plan.edge(x, z) > -1.5 || plan.mud > 0 ? 1 : 0;
    const ruts = rut * (-0.055 * Math.exp(-((track / 0.17) ** 2)) + 0.03 * Math.exp(-(((track - 0.32) / 0.12) ** 2))) * (0.5 + wander(x * 0.9, z * 0.9));
    const swell = (wander(x * 0.45, z * 0.45) - 0.55) * 0.09 + (wander(x * 2.3 + 40, z * 2.3) - 0.5) * (0.018 + 0.03 * plan.mud);

    return soft(free) * (swell + ruts) + Math.min(1, 0.25 + free) * heaps(x, z);
  };
  const near = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) near[j * n + i] = at(i * STEP - NEAR, j * STEP - NEAR);
  const lines = [-70, -52, -40, -31, -25, -21, -18.6];
  const axis = [...lines, ...Array.from({ length: n }, (_, i) => i * STEP - NEAR), ...lines.map((v) => -v).reverse()];
  const m = axis.length;
  const [points, uv, faces] = [new Float32Array(m * m * 3), new Float32Array(m * m * 2), new Uint32Array((m - 1) * (m - 1) * 6)];
  for (let j = 0, k = 0; j < m; j++) {
    for (let i = 0; i < m; i++, k++) {
      const [a, b] = [i - lines.length, j - lines.length];
      const inside = a >= 0 && b >= 0 && a < n && b < n;
      // Drawn on its back, as THREE.PlaneGeometry is: x, -z, height
      points.set([axis[i], -axis[j], inside ? near[b * n + a] : -0.01], k * 3);
      uv.set([axis[i] / 140, -axis[j] / 140], k * 2);
      if (i < m - 1 && j < m - 1) faces.set([k, k + m, k + 1, k + 1, k + m, k + m + 1], ((m - 1) * j + i) * 6);
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.BufferAttribute(points, 3));
  mesh.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  mesh.setIndex(new THREE.BufferAttribute(faces, 1));
  mesh.computeVertexNormals();

  return {
    mesh,
    height: (x, z) => {
      const [u, v] = [(x + NEAR) / STEP, (z + NEAR) / STEP];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return -0.01;
      const [p, q] = [u - i, v - j];
      const row = j * n + i;

      return (near[row] * (1 - p) + near[row + 1] * p) * (1 - q) + (near[row + n] * (1 - p) + near[row + n + 1] * p) * q;
    },
  };
}
