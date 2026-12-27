/**
 * @file surfaces - What a Campaign 6 site adds to the surfaces of its models: dirt, light worked out in advance, rain and snow
 * @description Every thing on the site is drawn by the same shader, with numbers for what it needs of it. One text per kind of
 * surface would be one program more to build while the player waits.
 */

import { noisePicture } from '@app/graphics/noise-picture';
import { addSimpleLight, type SimpleLight } from '@app/graphics/simple-light';
import type { Color, Material, Vector3 } from 'three';
import { Vector4 } from 'three';
import { FULL, NOISE, SIMPLE_SUN, type Sky } from './terrain';

export interface Surface {
  /** Dust, runs and splashed mud on top of the tiled textures; `height` is how far up the mud goes, meters */
  dirt?: { runs?: number; tone?: number; mud?: number; height?: number };
  /** Low parts of a wall see less of the sky */
  isShaded?: boolean;
  /** Mud carried in from the yard: from the door along the way to the table */
  isTrodden?: boolean;
  /** The scanned desert stones, in the gray of a gravel yard */
  isGrayed?: boolean;
  /** Its points have the sky and bounced light worked out in advance (light.py), for a clear and an overcast day */
  isBaked?: boolean;
  /** Inside the tent: lit by its own light, and the air is clear whatever the weather */
  isWithin?: boolean;
  /** How much of it rain darkens and snow covers, 0 to 1. A stretched sheet catches snow evenly. */
  weather?: { most: number; isSheet?: boolean };
  /** Canvas seen from inside: sun and sky glow through it, with the shadow of the net and frame on the far side */
  glow?: Vector3;
  /** Plants bend with it */
  wind?: { value: number };
}

type Shader = Parameters<Material['onBeforeCompile']>[0];

const flag = (on: boolean | undefined): number => (on ? 1 : 0);

/** The numbers of one surface, as the shader reads them */
export function surfaceNumbers({ dirt, isShaded, isTrodden, isGrayed, isBaked, isWithin, weather }: Surface) {
  return {
    uDirt: { value: dirt ? new Vector4(dirt.runs ?? 0.12, dirt.tone ?? 0.1, dirt.mud ?? 0, dirt.height ?? 0.55) : new Vector4(0, 0, 0, 0) },
    uPlace: { value: new Vector4(flag(isShaded), flag(isTrodden), flag(isGrayed), flag(isWithin)) },
    uSky: { value: new Vector4(flag(isBaked), weather?.most ?? 0, flag(weather?.isSheet), 0) },
  };
}

const VERTEX = `varying vec3 vObj,vObjN,vBaked;
  attribute vec4 _light,_dull; uniform float uDull,uGain; uniform vec3 uHour;`;

const FRAGMENT = `varying vec3 vObj,vObjN,vBaked;
  // Dirt: runs, tone, mud, height. Place: shaded, trodden, grayed, inside. Sky: baked, share for the weather, sheet.
  uniform vec4 uDirt,uPlace,uSky; uniform float uWet,uSnow; ${NOISE}`;

const GRAYED = 'if(uPlace.z>.5) diffuseColor.rgb=mix(vec3(dot(diffuseColor.rgb,vec3(.34,.42,.24))),diffuseColor.rgb,.28)*vec3(1.02,1.,.95);';

const DIRT = `float dirt=0.,splash=0.;
  if(uDirt.w>0.){ vec3 an=abs(vObjN); vec2 gp=an.x>an.z?vObj.zy:vObj.xy; if(an.y>.7) gp=vObj.xz;
    dirt=uDirt.y*(fbm(gp*1.7)-.48)*2.+uDirt.x*smoothstep(.46,.78,an.y>.7?.5:fbm(vec2(gp.x*11.,gp.y*.7)));
    diffuseColor.rgb*=mix(vec3(1.),vec3(.74,.69,.60),clamp(dirt*2.2,-.25,1.));
    splash=uDirt.z*smoothstep(uDirt.w,.0,vObj.y+(fbm(gp*5.)-.5)*.5);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.17,.135,.09),clamp(splash,0.,.85)); }`;

const ROUGH = `if(uPlace.y>.5){ vec2 d=vec2(-.9,-2.1),p=vObj.xz; float off=length(p-d*clamp(dot(p,d)/dot(d,d),0.,1.));
    float sole=smoothstep(.95,.1,off+(fbm(p*2.3)-.47)*1.4)*smoothstep(.36,.62,fbm(p*6.1+4.)+.16*exp(p.y*.9));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.165,.12)*(.7+.6*vnoise(p*40.)),sole*.72); roughnessFactor=mix(roughnessFactor,.95,sole); }
  if(uDirt.w>0.) roughnessFactor=clamp(roughnessFactor+dirt*.9+splash*.5,.12,1.);`;

const WEATHER = `if(uSky.y>0.){ vec3 wn=inverseTransformDirection(normal,viewMatrix); vec3 wp=(vec4(-vViewPosition,0.)*viewMatrix).xyz+cameraPosition;
    float grain=fract(sin(dot(floor(wp.xz*260.),vec2(12.9898,78.233)))*43758.5);
    float wave=sin(wp.x*21.+sin(wp.z*13.)*2.)*sin(wp.z*17.+sin(wp.x*9.)*2.);
    diffuseColor.rgb*=1.-.30*uWet; roughnessFactor=mix(roughnessFactor,max(.10,roughnessFactor*.45),uWet*(.45+.55*max(wn.y,0.)));
    float cover=uSnow*uSky.y*(uSky.z>.5?smoothstep(.12,.50,wn.y):smoothstep(.52,.80,wn.y+wave*.10));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.80,.84,.90)*(.94+.06*grain),cover); roughnessFactor=mix(roughnessFactor,.92,cover); metalnessFactor*=1.-cover; }`;

const LIGHT = `if(uSky.x>.5){
    if(uPlace.w<.5) radiance*=clamp(dot(vBaked,vec3(.333))/max(dot(iblIrradiance,vec3(.333)),1e-3),.08,1.);
    iblIrradiance=uPlace.w>.5?vBaked*1.1+vec3(.085,.08,.07):vBaked; }
  if(uPlace.x>.5){ float up=mix(.42,.8,smoothstep(0.,1.6,vObj.y)); iblIrradiance*=up; radiance*=up*.6; }`;

/** The sun through cloth. Its shadow is always soft: where the sun grazes a tent wall, a hard one falls into stripes. */
const THROUGH = `vec3 sunThrough(vec3 n){
  #if NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow q=directionalLightShadows[0];
    float open=getShadow(directionalShadowMap[0],q.shadowMapSize,q.shadowIntensity,q.shadowBias,4.,vDirectionalShadowCoord[0]);
    return directionalLights[0].color*open*max(0.,dot(-n,directionalLights[0].direction))*vec3(1.,.95,.78)*.62*RECIPROCAL_PI;
  #else
    return vec3(0.);
  #endif
}`;

const GLOW = 'reflectedLight.directDiffuse+=sunThrough(normal)*diffuseColor.rgb;';
/** From where to look, as a multiple of the shadow's own offset, which grows with the pixels of the shadow picture */
const PAST_CLOTH = 2.5;

/** The same light as above, worked out the short way: baked or sky, sun, and the lamp in the tent */
const SIMPLE = `${SIMPLE_SUN}
vec3 simpleLight(vec3 n){
  vec3 sum=uSky.x>.5?(uPlace.w>.5?vBaked*1.1+vec3(.085,.08,.07):vBaked):getIBLIrradiance(n);
  if(uPlace.x>.5) sum*=mix(.42,.8,smoothstep(0.,1.6,vObj.y));
  sum+=simpleSun(n);
  #if NUM_POINT_LIGHTS > 0
  IncidentLight lamp;
  #pragma unroll_loop_start
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    getPointLightInfo( pointLights[ i ], - vViewPosition, lamp );
    sum += lamp.color * max( dot( n, lamp.direction ), 0. );
  }
  #pragma unroll_loop_end
  #endif
  return sum*RECIPROCAL_PI; }`;
/** Mud on the floor, rain and snow change the color; they expect these names */
const SIMPLE_BEFORE = `float roughnessFactor=1.,metalnessFactor=0.;
  #ifdef FLAT_SHADED
  vec3 normal=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
  #else
  vec3 normal=normalize(vNormal)*(gl_FrontFacing?1.:-1.);
  #endif
  ${ROUGH}\n${WEATHER}`;

const BEND = `float ph=instanceMatrix[3].x*.6+instanceMatrix[3].z*.4; float bend=position.y*position.y*1.2;
  transformed.x+=bend*(sin(wind*1.7+ph)+.5*sin(wind*4.1+ph*3.)); transformed.z+=bend*.6*sin(wind*2.3+ph*1.7);`;

const after = (text: string, chunk: string, more: string): string => text.replace(`#include <${chunk}>`, `#include <${chunk}>\n${more}`);

function change(s: Shader, surface: Surface, simple: SimpleLight): void {
  s.vertexShader = after(s.vertexShader, 'common', VERTEX);
  s.vertexShader = after(
    s.vertexShader,
    'begin_vertex',
    `vObj=position; vObjN=normal; vBaked=mix(_light.rgb*_light.rgb,_dull.rgb*_dull.rgb,uDull)*${FULL.toFixed(1)}*uGain*uHour;
    #ifdef USE_INSTANCING
    vObj.xz+=instanceMatrix[3].xz*3.7;
    #endif${surface.wind ? `\n${BEND}` : ''}`
  );
  let f = after(s.fragmentShader, 'common', FRAGMENT);
  f = after(f, 'map_fragment', GRAYED);
  f = after(f, 'color_fragment', DIRT);
  f = after(f, 'roughnessmap_fragment', ROUGH);
  f = f.replace('#include <lights_physical_fragment>', `${WEATHER}\n#include <lights_physical_fragment>`);
  f = after(f, 'lights_fragment_maps', LIGHT);
  if (surface.wind) s.vertexShader = after(s.vertexShader, 'common', 'uniform float wind;');
  if (surface.glow) {
    const [x, y, z] = surface.glow.toArray().map((v) => (v * PAST_CLOTH).toFixed(5));
    s.vertexShader = s.vertexShader.replace(
      '#include <shadowmap_vertex>',
      `#if NUM_DIR_LIGHT_SHADOWS > 0
      worldPosition.xyz+=vec3(${x},${y},${z})*directionalLightShadows[0].shadowNormalBias;
      #endif
      #include <shadowmap_vertex>`
    );
    f = after(f, 'shadowmap_pars_fragment', THROUGH);
    f = after(f, 'lights_fragment_end', GLOW);
  }
  s.fragmentShader = f;
  addSimpleLight(s, simple, { helpers: SIMPLE, before: SIMPLE_BEFORE, light: `simpleLight(normal)${surface.glow ? '+sunThrough(normal)' : ''}` });
  s.fragmentShader = s.fragmentShader.replaceAll('#include <fog_fragment>', '{ vec3 clear=gl_FragColor.rgb;\n#include <fog_fragment>\nif(uPlace.w>.5) gl_FragColor.rgb=clear; }');
}

const ONE: { value: number } = { value: 1 };

/** Draws the material as this surface under this sky */
export function asSurface(m: Material, surface: Surface, sky: Sky): void {
  const light: { uGain: { value: number }; uHour: { value: Color } } = surface.isWithin ? { uGain: ONE, uHour: sky.inner } : { uGain: sky.gain, uHour: sky.tint };
  const uniforms = {
    ...surfaceNumbers(surface),
    ...light,
    uDull: sky.dull,
    uWet: sky.wet,
    uSnow: sky.snow,
    noiseCells: { value: noisePicture() },
    ...(surface.wind && { wind: surface.wind }),
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    change(s, surface, sky.simple);
  };
  m.customProgramCacheKey = () => `surface${surface.glow ? ' glow' : ''}${surface.wind ? ' wind' : ''}`;
}

/** A material as its model has it, drawn by the shader of all the others */
export function plainSurface(m: Material, isWithin: boolean, sky: Sky): void {
  m.userData.isWithin = isWithin;
  asSurface(m, { isWithin }, sky);
}
