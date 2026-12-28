import { addSimpleLight, type SimpleLight } from '@app/graphics/simple-light';
import {
  AdditiveBlending,
  CanvasTexture,
  DoubleSide,
  type IUniform,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  ShaderChunk,
  SRGBColorSpace,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { type LookUniforms, lookGlsl, lookUniforms } from './bounce-light';
import { loadPicture } from './prepare';
import { OPS_ROOM } from './room-plan';
import { GLASS } from './window-view';

/** Shared surfaces, looked up by the material names in the models. Models carry no textures of their own. */
export type Materials = Record<string, MeshStandardMaterial>;

type Surface = readonly [color: string, metalness: number, roughness: number, texture?: string, normalStrength?: number, tilesPer100mm?: number];
/** Cases that are shown as new: no handling marks or dust, which read as cloudy on a large flat face */
const CLEAN = new Set(['CasePaint']);
const SURFACES: Readonly<Record<string, Surface>> = {
  PanelDark: ['#23272c', 0, 0.52, 'powder', 0.4, 2.8],
  PanelLight: ['#b4b8b9', 0, 0.5, 'powder', 0.4, 2.8],
  CasePaint: ['#c2c6c8', 0, 0.5, 'powder', 0.25, 2.8],
  PanelBlack: ['#232425', 0, 0.46, 'powder', 0.4, 2.8],
  Chassis: ['#b4b8bb', 1, 0.42, 'brushed', 0.35, 1],
  Aluminum: ['#c6c9cb', 1, 0.4, 'brushed', 0.22, 1.2],
  Machined: ['#cfd2d4', 1, 0.28, 'brushed', 0.3, 1.4],
  CastWhite: ['#cfd0cb', 0, 0.44, 'cast', 0.32, 1.3],
  Nickel: ['#c9c4b9', 1, 0.2, 'plated', 0.5, 1.5],
  Gold: ['#e8b85a', 1, 0.24, 'plated', 0.4, 2],
  Brass: ['#c9a254', 1, 0.3, 'plated', 0.6, 2],
  Steel: ['#aeb1b4', 1, 0.3, 'plated', 0.6, 2],
  BlackOxide: ['#1b1c1e', 0.7, 0.45, 'plastic', 0.4, 2],
  Plastic: ['#17181a', 0, 0.5, 'plastic', 0.5, 2],
  PlasticGrey: ['#4a4e53', 0, 0.48, 'plastic', 0.5, 2],
  KeyLight: ['#d3d5d3', 0, 0.5, 'plastic', 0.35, 2],
  KeyDark: ['#2f343a', 0, 0.52, 'plastic', 0.35, 2],
  KeyRed: ['#a31410', 0, 0.42, 'plastic', 0.3, 2],
  KeyGreen: ['#1f7a3a', 0, 0.48, 'plastic', 0.3, 2],
  Rubber: ['#101112', 0, 0.82, 'plastic', 0.8, 2],
  PTFE: ['#eceae2', 0, 0.38, 'plastic', 0.2, 2],
  Void: ['#050506', 0, 0.95],
  WaveguidePaint: ['#33383d', 0, 0.5, 'powder', 0.4, 2.8],
  Chromate: ['#b9a878', 1, 0.4, 'plated', 0.8, 1.5],
  RedAnodized: ['#a4161a', 1, 0.35, 'plated', 0.4, 2],
  SafetyYellow: ['#e2b007', 0, 0.45, 'plastic', 0.3, 2],
  Pcb: ['#0f4a2c', 0, 0.4],
  PanelWhite: ['#dcdcd6', 0, 0.48, 'powder', 0.4, 2.8],
  PanelGreen: ['#c0cbb9', 0, 0.5, 'powder', 0.4, 2.8],
  PanelGrey: ['#b9bec2', 0, 0.5, 'powder', 0.4, 2.8],
  PanelBeige: ['#cbc7b8', 0, 0.5, 'powder', 0.4, 2.8],
  PanelCharcoal: ['#343941', 0, 0.5, 'powder', 0.4, 2.8],
  KeyWhite: ['#e2e3e0', 0, 0.5, 'plastic', 0.35, 2],
  Blue: ['#1f4fa3', 0, 0.45, 'plastic', 0.3, 2],
  Violet: ['#6b3fa0', 0, 0.45, 'plastic', 0.3, 2],
  Brown: ['#5a2f14', 0, 0.45, 'plastic', 0.3, 2],
  Copper: ['#c98257', 1, 0.32, 'plated', 0.6, 2],
  CableBlue: ['#1c56a8', 0, 0.55, 'plastic', 0.3, 2],
  CableYellow: ['#d9b01a', 0, 0.55, 'plastic', 0.3, 2],
  CableGrey: ['#85898c', 0, 0.55, 'plastic', 0.3, 2],
  WallPaint: ['#cfd0c9', 0, 0.62, 'powder', 0.5, 1.4],
  RoofPaint: ['#d9dad6', 0, 0.7, 'powder', 0.5, 1.4],
  DoorPaint: ['#5b6670', 0, 0.5, 'powder', 0.5, 2],
  FloorVinyl: ['#7d8488', 0, 0.42, 'plastic', 0.25, 1],
  WoodEdge: ['#a47b52', 0, 0.55, 'plastic', 0.3, 1],
  FeltBlue: ['#33495a', 0, 0.95, 'cast', 0.7, 2],
  FeltGrey: ['#77756f', 0, 0.95, 'cast', 0.7, 2],
  FabricNavy: ['#26324a', 0, 0.92, 'cast', 0.6, 2.4],
  FabricRust: ['#a04e2a', 0, 0.92, 'cast', 0.6, 2.4],
  FabricOlive: ['#59603f', 0, 0.92, 'cast', 0.6, 2.4],
  // Clothes on the hook rail of Galway and the boots under it
  CoatYellow: ['#d29a12', 0, 0.44],
  CoatNavy: ['#232c40', 0, 0.9],
  CoatWax: ['#4d4a2f', 0, 0.62],
  CoatCord: ['#4a3423', 0, 0.94],
  CoatTape: ['#17181b', 0, 0.85],
  CoatZip: ['#a08a5c', 1, 0.38],
  BootGreen: ['#2c4a2b', 0, 0.42],
  BootBlack: ['#0d1114', 0, 0.42],
  BootSole: ['#141414', 0, 0.8],
  Ceramic: ['#e6e0d2', 0, 0.22, 'plastic', 0.1, 1],
  Paper: ['#eeece4', 0, 0.85],
};

/** What the shaders of the rooms need to know about the light outside */
export interface RoomUniforms {
  [name: string]: IUniform;
  /** Brightness of the view through the window */
  daylight: IUniform<Vector3>;
  /** Office lights against their full brightness */
  lamps: IUniform<number>;
  /** 1 for light without shine, reflections and shadows, for slow computers */
  simple: SimpleLight;
}
/** What the walls and furniture with light pictures need on top */
export interface BakedUniforms extends RoomUniforms, LookUniforms {
  /** 0 by day, 1 by night: which of the two light pictures counts, where a room has two */
  night: IUniform<number>;
  /** The view that hung outside the window for the light pictures: the mean of its picture times its strength */
  bakedDay: IUniform<Vector3>;
  bakedNight: IUniform<Vector3>;
}
/** Vermont's bake_light.py; rooms.json of another station brings its own */
const VERMONT_VIEW = [3.43, 3.32, 3.29] as const;
export const roomUniforms = (): BakedUniforms => ({
  daylight: { value: new Vector3(1, 1, 1) },
  lamps: { value: 1 },
  night: { value: 0 },
  simple: { value: 0 },
  bakedDay: { value: new Vector3(...VERMONT_VIEW) },
  bakedNight: { value: new Vector3(...VERMONT_VIEW) },
  ...lookUniforms(),
});

/** The light of a room in pictures, square-root coded; `white` is the value of 1 */
export interface BakedLight {
  day: Texture;
  white: number;
  night?: { map: Texture; white: number };
  /** The sun of the bake made two small patches, which the real sun replaces */
  hasSunPatch: boolean;
}

const FILL = '.36,.345,.32';
/** Toward the sun of the bake, which made two small patches that the real sun replaces */
const BAKED_SUN = 'vec3(.656,.583,.479)';
const num = (v: number): string => v.toFixed(4);

/** Uneven gloss, faint tone changes and dust on top: no surface in use is the same all over */
const NOISE = /* glsl */ `
float wearHash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float wearNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(wearHash(i), wearHash(i + vec3(1, 0, 0)), f.x), mix(wearHash(i + vec3(0, 1, 0)), wearHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(wearHash(i + vec3(0, 0, 1)), wearHash(i + vec3(1, 0, 1)), f.x), mix(wearHash(i + vec3(0, 1, 1)), wearHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;

/** Light from the window at a place in the operations room: the share of the half sphere above the surface that it fills */
const windowGlsl = (): string => /* glsl */ `
uniform vec3 daylight; uniform float lamps; uniform float night; uniform vec3 bakedDay; uniform vec3 bakedNight; varying vec3 vPlace; varying vec3 vFacing;
vec3 windowEdge(vec3 a, vec3 b) { vec3 n = cross(a, b); float s = length(n); return s < 1e-5 ? vec3(0.) : n / s * atan(s, dot(a, b)); }
float windowShare(vec3 p, vec3 n) {
  if (p.x > ${num(OPS_ROOM.east)}) return 0.;
  p.z = min(p.z, ${num(GLASS.z - 0.12)});
  vec3 a = normalize(vec3(${num(GLASS.left)}, ${num(GLASS.low)}, ${num(GLASS.z)}) - p), b = normalize(vec3(${num(GLASS.right)}, ${num(GLASS.low)}, ${num(GLASS.z)}) - p);
  vec3 c = normalize(vec3(${num(GLASS.right)}, ${num(GLASS.high)}, ${num(GLASS.z)}) - p), d = normalize(vec3(${num(GLASS.left)}, ${num(GLASS.high)}, ${num(GLASS.z)}) - p);
  return max(0., dot(windowEdge(a, b) + windowEdge(b, c) + windowEdge(c, d) + windowEdge(d, a), n)) * .15915;
}
float bakedPatch(vec3 p) {
  vec2 at = (p + ${BAKED_SUN} * (${num(GLASS.z)} - p.z) / .479).xy;
  vec2 past = max(vec2(${num(GLASS.left)}, ${num(GLASS.low)}) - at, at - vec2(${num(GLASS.right)}, ${num(GLASS.high)}));
  return smoothstep(.16, .06, max(past.x, past.y));
}
`;

/** three's reflections, seen from where the surface is and not from the middle of the room */
const MIRRORED = ShaderChunk.envmap_physical_pars_fragment.replaceAll('envMapRotation * reflectVec', 'envMapRotation * mirrored(reflectVec)');

/** Shade where things meet takes from the light of the room, not from that of a lamp. A light picture has part of it already. */
const contact = (strength: string): string => `#ifdef ROOM_BOUNCE
float shade = mix(1., touch.x, ${strength}) * touch.y;
reflectedLight.indirectDiffuse *= shade;
reflectedLight.indirectSpecular *= mix(shade, 1., .3 * (1. - material.roughness));
#endif`;

/** Shaders have the light that the room throws back only where it is measured: some are at the limit of 16 textures without it */
const hasBounce = ({ bounceMap }: RoomUniforms): boolean => !!bounceMap?.value;

/** Edges, dust and smudges, scuffs of a floor; 0 for none */
const wearOf = ({ name, metalness, userData }: MeshStandardMaterial, isWorn: boolean): Vector3 => {
  if (name.endsWith('Floor')) return new Vector3(0, 0.6, 1);
  if (!isWorn) return new Vector3(0, name === 'Print' ? 0 : 0.35, 0);
  const isPaint = userData.surface === 'powder' || userData.surface === 'cast';

  return new Vector3(/^(?:Fabric|Felt|Coat|Boot)/u.test(name) ? 0 : isPaint ? 1 : metalness > 0.5 ? 0.6 : 0.35, 1, 0);
};

/**
 * Wear of rooms with the full look. Bent edges are found from how fast the surface turns: paint is rubbed thin there and
 * metal polished. Dirt stays where a cloth does not reach, which the fine shade tells. White paint returns 80% at most.
 */
const WEAR = /* glsl */ `
vec2 touch = contactShade();
{
  vec3 facing = normalize(vFacing), dx = dFdx(vPlace), dy = dFdy(vPlace), q = mat3(.8, .36, -.48, -.6, .48, -.64, 0., .8, .6) * vPlace;
  float big = wearNoise(q * 6.) * .5 + wearNoise(q.zxy * 17. + 3.) * .3 + wearNoise(q.yzx * 53. + 7.) * .2 - .5;
  float pixel = length(dx) + length(dy), small = (wearNoise(q * 240.) - .5) * smoothstep(.004, .001, pixel);
  float turn = (dot(dFdx(facing), dx) + dot(dFdy(facing), dy)) / max(dot(dx, dx) + dot(dy, dy), 1e-12);
  float edge = wear.x * smoothstep(180., 700., turn) * smoothstep(-.22, .2, big + small * .7);
  float dust = wear.y * smoothstep(.8, 1., facing.y) * (1. - wear.z) * (.6 + big + small) * .055;
  float grime = wear.y * smoothstep(.95, .45, touch.y) * (.65 + big);
  float smudge = wear.y * smoothstep(.02, .3, wearNoise(q.yxz * 4.3 + 11.) - .5 + big * .5);
  roughnessFactor *= 1. + wear.y * (big * .36 + small * .2) + smudge * .16;
  roughnessFactor = mix(roughnessFactor + dust + grime * .2, roughnessFactor * .62, edge);
  diffuseColor.rgb *= 1. + wear.y * (big * .08 + small * .04);
  if (wear.z > 0.) {
    vec2 f = mat2(.88, .47, -.47, .88) * vPlace.xz;
    float scuff = smoothstep(.7, .86, wearNoise(vec3(f * vec2(5., 90.), 1.))) * smoothstep(.5, .7, wearNoise(vec3(f * 2.6, 5.))) * smoothstep(.012, .003, pixel);
    roughnessFactor = roughnessFactor * .62 + scuff * .25;
    diffuseColor.rgb *= 1. - scuff * .16;
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .4, .37), dust);
  diffuseColor.rgb *= mix(vec3(1.), vec3(.62, .57, .5), clamp(grime, 0., 1.) * .8);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.25 + .1, edge * (1. - metalness) * .6);
  diffuseColor.rgb *= min(1., .8 / max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), 1e-3));
  roughnessFactor = clamp(roughnessFactor, .05, 1.);
}`;

/** A bump too small to see still spreads the light: what the smaller pictures of a normal map lose in length comes back as roughness */
const CALM = /* glsl */ `
{
  vec3 du = dFdx(normal), dv = dFdy(normal);
  float spread = min(.35 * (dot(du, du) + dot(dv, dv)), .16);
#ifdef USE_NORMALMAP_TANGENTSPACE
  float kept = clamp(length(texture2D(normalMap, vNormalMapUv).xyz * 2. - 1.), .5, 1.);
  spread += min((1. - kept) / kept * dot(normalScale, normalScale), .2);
#endif
  float square = material.roughness * material.roughness;
  material.roughness = min(sqrt(sqrt(square * square + spread)), 1.);
}`;

/**
 * A light picture knows nothing of joints and folds. The room's light comes more from some sides than from others, so what
 * leans toward it gets more and what leans away less: the light on the bumpy surface against that on a flat one.
 * Shadows of the lamps are left out, as the light picture has them.
 */
const RELIEF_LIGHT = /* glsl */ `
float reliefLight(vec3 flatNormal, vec3 bumpNormal, vec3 seen) {
  vec3 a = transformNormalByInverseViewMatrix(flatNormal, viewMatrix), b = transformNormalByInverseViewMatrix(bumpNormal, viewMatrix), at = bouncePlace(vPlace + a * .22);
  const vec3 gray = vec3(.2126, .7152, .0722);
  vec4 s0 = bounceTexel(at, 0.), s1 = bounceTexel(at, 1.), s2 = bounceTexel(at, 2.);
  float mean = .886227 * dot(s0.xyz, gray);
  vec3 way = 1.023328 * vec3(dot(s2.yzw, gray), dot(vec3(s0.w, s1.xy), gray), dot(vec3(s1.zw, s2.x), gray));
  vec2 sum = max(vec2(mean + dot(way, a), mean + dot(way, b)), .1 * mean);
#if NUM_SPOT_LIGHTS > 0
  IncidentLight lamp;
#pragma unroll_loop_start
  for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
    getSpotLightInfo(spotLights[i], seen, lamp);
    sum += dot(lamp.color, gray) * max(vec2(dot(flatNormal, lamp.direction), dot(bumpNormal, lamp.direction)), 0.);
  }
#pragma unroll_loop_end
#endif
  sum += dot(daylight, gray) * PI * vec2(windowShare(vPlace, a), windowShare(vPlace, b));
  return clamp(sum.y / max(sum.x, 1e-4), .35, 1.9);
}`;

/** What is too fine for a picture with 2 mm pixels: the stipple of the paint roller, the pits of fired clay. Only near by. */
const GRAIN = /* glsl */ `
{
  float near = smoothstep(.0028, .0009, length(dFdx(vPlace)) + length(dFdy(vPlace)));
  if (near > 0.) {
    vec3 p = vPlace * ${num(1000 / 3.2)};
    float h = wearNoise(p) + .5 * wearNoise(p * 2.3);
    vec3 way = vec3(wearNoise(p + vec3(.35, 0., 0.)) + .5 * wearNoise((p + vec3(.35, 0., 0.)) * 2.3), wearNoise(p + vec3(0., .35, 0.)) + .5 * wearNoise((p + vec3(0., .35, 0.)) * 2.3),
      wearNoise(p + vec3(0., 0., .35)) + .5 * wearNoise((p + vec3(0., 0., .35)) * 2.3)) - h;
    normal = normalize(normal - (viewMatrix * vec4(way, 0.)).xyz * near * .16);
  }
}`;

/** Clothes: size of a thread or rib in mm, its depth, depth of the creases, dried mud. They have no pictures. */
const CLOTH: Record<string, readonly [number, number, number, number]> = {
  CoatYellow: [0, 0, 0.3, 0],
  CoatNavy: [1.3, 0.5, 0.3, 0],
  CoatWax: [0.9, 0.22, 0.75, 0],
  CoatCord: [3.2, 0.9, 0.1, 0],
  CoatTape: [1.1, 0.5, 0, 0],
  BootGreen: [0, 0, 0, 1],
  BootBlack: [0, 0, 0, 0.12],
  BootSole: [0, 0, 0, 0.7],
};
const CLOTH_LOOK = /* glsl */ `
#include <normal_fragment_maps>
{
  vec2 ux = dFdx(vCloth), uy = dFdy(vCloth);
  float pixel = length(ux) + length(uy);
  vec2 slope = vec2(0.);
  if (cloth.x > 0.) {
    vec2 t = vCloth * 6283.2 / cloth.x;
    bool isCord = cloth.x > 2.;
    slope = (isCord ? vec2(cos(t.x), 0.) : vec2(cos(t.x + t.y * .5) * .8, cos(t.y - t.x * .5) * .6)) * cloth.y * smoothstep(cloth.x * .0006, cloth.x * .00025, pixel);
    float slub = wearNoise(vec3(vCloth * vec2(900., 130.), 2.)) + wearNoise(vec3(vCloth * vec2(130., 900.), 8.)) - 1.;
    diffuseColor.rgb *= 1. + slub * .16 * smoothstep(.004, .001, pixel);
    if (isCord) diffuseColor.rgb *= 1. - .3 * (.5 + .5 * sin(t.x)) * smoothstep(.0024, .0009, pixel);
  }
  // Small creases that the shape does not have: where cloth was folded, a waxed or rubber coat keeps a pale line
  float line = 0.;
  if (cloth.z > 0.) {
    vec2 bend = vec2(wearNoise(vec3(vCloth * 9., 1.)), wearNoise(vec3(vCloth * 9., 5.))) * .05;
    for (int i = 0; i < 2; i++) {
      // Two sets of long lines that cross, not one noise: that would draw rings
      vec2 q = vCloth + bend;
      vec3 p = vec3(i == 0 ? vec2(q.x * .8 + q.y * .6, q.y * .8 - q.x * .6) * vec2(6., 34.) : vec2(q.x * .7 - q.y * .71, q.y * .7 + q.x * .71) * vec2(9., 42.), float(i) * 7. + 3.);
      const float e = .06;
      vec3 n = abs(vec3(wearNoise(p), wearNoise(p + vec3(e, 0., 0.)), wearNoise(p + vec3(0., e, 0.))) - .5) * 2.;
      n = 1. - smoothstep(0., .34, n);
      slope += (n.yz - n.x) / e * cloth.z * (i == 0 ? .055 : .045);
      line += n.x * n.x * .5;
    }
    float patchy = wearNoise(vec3(vCloth * 7., 21.)) - .5;
    diffuseColor.rgb *= 1. + patchy * .3 * cloth.z;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + .012, line * cloth.z * .55);
    roughnessFactor = clamp(roughnessFactor + patchy * .22 * cloth.z + line * .1, .2, 1.);
  }
  if (cloth.w > 0.) {
    // Rubber: dull where it is handled, and mud that dried on it, most near the sole
    float up = vPlace.y - .022, blot = wearNoise(vPlace * 31.) * .5 + wearNoise(vPlace * 83.) * .3 + wearNoise(vPlace * 240.) * .2;
    float mud = smoothstep(.54, .7, blot + .26 * smoothstep(.06, .0, up) - .2 * smoothstep(.03, .14, up)) * smoothstep(.3, .1, up);
    float film = smoothstep(.16, .0, up) * (.35 + .5 * blot);
    float bloom = wearNoise(vPlace * 14.) * .6 + wearNoise(vPlace * 47.) * .4;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.30, .30, .27), .10 * bloom * cloth.w);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.125, .095, .062) * (.7 + .6 * blot), clamp(max(film * .5, mud * .8) * cloth.w, 0., 1.));
    roughnessFactor = mix(roughnessFactor + bloom * .16, .95, clamp(max(film, mud), 0., 1.));
  }
  if (dot(slope, slope) > 0.) {
    vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition), a = cross(py, normal), b = cross(normal, px), T = a * ux.x + b * uy.x, B = a * ux.y + b * uy.y;
    normal = normalize(normal - (T * slope.x + B * slope.y) * inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20)) * faceDirection);
  }
}`;

/** Paint put on with a brush, and wood: 1 for strokes that run upright, their depth, how much the color changes along them. 1 UV is 100 mm. */
const STROKES: Record<string, readonly [number, number, number]> = {
  KeyRed: [1, 1, 0.1],
  FabricOlive: [0, 1, 0.14],
  WoodEdge: [0, 0.5, 0.5],
};
const STROKES_LOOK = /* glsl */ `
#include <normal_fragment_maps>
{
  vec2 across = (strokes.x > .5 ? vCloth.yx : vCloth) * .1, ux = dFdx(vCloth), uy = dFdy(vCloth);
  float pixel = (length(ux) + length(uy)) * .1;
  vec3 p = vec3(across.x * 5. + wearNoise(vec3(across * 9., 3.)), across.y * 330., 1.);
  const float e = .15;
  float h = wearNoise(p) - .5, coarse = wearNoise(vec3(p.x * .7, across.y * 90., 9.)) - .5, near = smoothstep(.004, .0012, pixel);
  float slope = (wearNoise(p + vec3(0., e, 0.)) - .5 - h) / e * .14 * strokes.y * near;
  float tone = (h * near + coarse) * strokes.z;
  diffuseColor.rgb *= 1. + tone;
  roughnessFactor = clamp(roughnessFactor - tone * .3, .1, 1.);
  vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition), a = cross(py, normal), b = cross(normal, px);
  vec3 T = a * ux.x + b * uy.x, B = a * ux.y + b * uy.y;
  normal = normalize(normal - (strokes.x > .5 ? T : B) * slope * inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20)) * faceDirection);
}`;

/** The sun through the window, without a look at its shadow */
const SIMPLE_SUN = /* glsl */ `
vec3 simpleSun(vec3 n) {
#if NUM_DIR_LIGHTS > 0
  vec3 way = transformNormalByInverseViewMatrix(directionalLights[0].direction, viewMatrix);
  if (vPlace.x > ${num(OPS_ROOM.east)} || way.z < .02) return vec3(0.);
  vec2 at = (vPlace + way * (${num(GLASS.z)} - vPlace.z) / way.z).xy;
  vec2 past = max(vec2(${num(GLASS.left)}, ${num(GLASS.low)}) - at, at - vec2(${num(GLASS.right)}, ${num(GLASS.high)}));
  return directionalLights[0].color * max(dot(n, way), 0.) * smoothstep(.02, -.02, max(past.x, past.y)) * RECIPROCAL_PI;
#else
  return vec3(0.);
#endif
}`;

/** The lamps of the scene and what the room throws back, for things without a picture of their light */
const SIMPLE_LAMPS = /* glsl */ `${SIMPLE_SUN}
vec3 simpleLamps(vec3 n) {
  vec3 seen = normalize((viewMatrix * vec4(n, 0.)).xyz), sum = vec3(0.);
#ifdef ROOM_BOUNCE
  vec3 at = bouncePlace(vPlace + n * .22);
  vec4 s0 = bounceTexel(at, 0.), s1 = bounceTexel(at, 1.), s2 = bounceTexel(at, 2.);
  sum = max(s0.xyz * .886227 + 1.023328 * (vec3(s0.w, s1.xy) * n.y + vec3(s1.zw, s2.x) * n.z + s2.yzw * n.x), vec3(0.));
#elif NUM_HEMI_LIGHTS > 0
  sum = getHemisphereLightIrradiance(hemisphereLights[0], seen) + vec3(${FILL}) * lamps;
#endif
#if NUM_SPOT_LIGHTS > 0
  IncidentLight lamp;
#pragma unroll_loop_start
  for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
    getSpotLightInfo(spotLights[i], -vViewPosition, lamp);
    sum += lamp.color * max(dot(seen, lamp.direction), 0.);
  }
#pragma unroll_loop_end
#endif
  sum *= RECIPROCAL_PI;
#if NUM_RECT_AREA_LIGHTS > 0
  RectAreaLight panel;
  vec3 across, to;
  float area, far;
#pragma unroll_loop_start
  for (int i = 0; i < NUM_RECT_AREA_LIGHTS; i++) {
    panel = rectAreaLights[i];
    across = cross(panel.halfWidth, panel.halfHeight);
    to = panel.position + vViewPosition;
    area = 4. * length(across);
    far = dot(to, to);
    sum += panel.color * area * max(dot(seen, to), 0.) * max(dot(normalize(across), to), 0.) / (far * (PI * far + area));
  }
#pragma unroll_loop_end
#endif
  return sum + daylight * windowShare(vPlace, n) + simpleSun(n);
}`;
const OUTWARD = 'normalize(vFacing) * (gl_FrontFacing ? 1. : -1.)';

type Patch = (shader: WebGLProgramParametersWithUniforms) => void;

/** Adds the light from the window, and wear, to a material. Objects in the rooms are drawn where they stand in the world. */
function patched(material: MeshStandardMaterial, uniforms: RoomUniforms, isWorn: boolean, extra: Patch, key: string): void {
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace; varying vec3 vFacing;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = (modelMatrix * vec4(position, 1.)).xyz; vFacing = mat3(modelMatrix) * normal;');
    const isMeasured = hasBounce(uniforms);
    s.fragmentShader = s.fragmentShader.replace(
      '#include <common>',
      `#include <common>\n${NOISE}${windowGlsl()}${isMeasured ? `#define ROOM_BOUNCE\nuniform vec3 wear;\n${lookGlsl()}` : 'uniform float worn;\n'}`
    );
    if (isMeasured) {
      s.uniforms.wear = { value: wearOf(material, isWorn) };
      s.fragmentShader = s.fragmentShader
        .replace('#include <envmap_physical_pars_fragment>', MIRRORED)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${WEAR}`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${CALM}`);
    } else {
      s.uniforms.worn = { value: isWorn ? 1 : 0 };
      s.fragmentShader = s.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
if (worn > 0.) {
float wearBig = wearNoise(vPlace * 9.) * .65 + wearNoise(vPlace * 31.) * .35 - .5;
float wearDark = 1. - smoothstep(.02, .16, dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)));
float wearDust = smoothstep(.75, 1., normalize(vFacing).y) * smoothstep(-.35, .4, wearBig) * .16 * (1. - .75 * wearDark);
roughnessFactor = clamp(roughnessFactor * (1. + wearBig * (.5 - .35 * wearDark)) + wearDust, .04, 1.);
diffuseColor.rgb = mix(diffuseColor.rgb * (1. + wearBig * .09), vec3(.42, .4, .37), wearDust);
}`
      );
    }
    if (isMeasured && material.userData.isRelief) {
      s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${GRAIN}`).replace('float scuff = ', 'float scuff = 0. * '); // the picture has its own scuffs, where people walk
    }
    const cloth = CLOTH[material.name];
    if (cloth && isMeasured) {
      s.uniforms.cloth = { value: new Vector4(...cloth) };
      s.vertexShader = `varying vec2 vCloth;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCloth = uv;');
      s.fragmentShader = `varying vec2 vCloth; uniform vec4 cloth;\n${s.fragmentShader}`.replace('#include <normal_fragment_maps>', CLOTH_LOOK);
    }
    const strokes = STROKES[material.name];
    if (strokes && isMeasured) {
      s.uniforms.strokes = { value: new Vector3(...strokes) };
      s.vertexShader = `varying vec2 vCloth;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCloth = uv;');
      s.fragmentShader = `varying vec2 vCloth; uniform vec3 strokes;\n${s.fragmentShader}`.replace('#include <normal_fragment_maps>', STROKES_LOOK);
    }
    extra(s);
  };
  material.customProgramCacheKey = () => {
    if (!hasBounce(uniforms)) return `room ${key}`;

    return `room ${key} measured${material.userData.isRelief ? ' relief' : ''}${CLOTH[material.name] ? ' cloth' : ''}${STROKES[material.name] ? ' strokes' : ''}`;
  };
}

/** For things lit by lamps in the scene */
export function roomMaterial(material: MeshStandardMaterial, uniforms: RoomUniforms, isWorn = false): MeshStandardMaterial {
  patched(
    material,
    uniforms,
    isWorn,
    (s) => {
      s.fragmentShader = s.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `vec3 outward = normalize(vFacing) * (gl_FrontFacing ? 1. : -1.);
#ifdef ROOM_BOUNCE
if (bounce > 0.) {
  irradiance = vec3(0.);
  iblIrradiance = bounceLight(vPlace + outward * .22, transformNormalByInverseViewMatrix(geometryNormal, viewMatrix));
  radiance = screenMirror(radiance * bounceShare(vPlace + outward * .22), material.roughness, normal - nonPerturbedNormal);
}
#endif
#include <lights_fragment_end>
reflectedLight.indirectDiffuse += daylight * windowShare(vPlace, outward) * material.diffuseContribution;
${contact('1.')}`
      );
      addSimpleLight(s, uniforms.simple, { light: `simpleLamps(${OUTWARD})`, helpers: SIMPLE_LAMPS });
    },
    'live'
  );

  return material;
}

/** Cabinets are a lighter black than the units in them, or their doors and side panels show no edges at the dark rear of the room. */
const CABINET = { PanelBlack: '#3b3d3f', Perforated: '#3d3f42' };

/** Models whose paint is not the shared one. The green faces of the two demodulators stand right under a lamp. */
const OWN_PAINT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  rack: CABINET,
  'rack-wide': CABINET,
  'rack-door': CABINET,
  'rack-door-plain': CABINET,
  'rack-door-wide': CABINET,
  'rack-rear-door': CABINET,
  'rack-rear-door-wide': CABINET,
  'rx-modem': { PanelGreen: '#99a593' },
};

/** The materials that a model has in its own color. Rooms with measured light do not need them. */
export function ownPaint(id: string, materials: Materials, uniforms: RoomUniforms): Materials {
  const own: Materials = {};
  if (hasBounce(uniforms) || !Object.hasOwn(OWN_PAINT, id)) return own;
  for (const [name, color] of Object.entries(OWN_PAINT[id])) {
    const m = materials[name].clone();
    m.color.set(color);
    own[name] = m.transparent ? m : roomMaterial(m, uniforms, true);
  }

  return own;
}

/**
 * The same material on the walls and fixtures of a room, whose light is in a picture. The picture holds lamps and one
 * summer's day together. The day's share is known from the window, so it is taken out and today's put in.
 */
export function bakedMaterial(material: MeshStandardMaterial, uniforms: BakedUniforms, { day, white, night, hasSunPatch }: BakedLight, isWorn: boolean): MeshStandardMaterial {
  // Clothes hang where the picture of the light has none of them: the lamps and the measured light do
  if (/^(?:Coat|Boot)/u.test(material.name)) return material;
  const m = material.clone();
  m.lightMap = day;
  // A property of the material, so that it is thrown away with the others
  if (night) Object.assign(m, { nightLightMap: night.map });
  m.lightMapIntensity = white * Math.PI;
  patched(
    m,
    uniforms,
    isWorn,
    (s) => {
      if (night) Object.assign(s.uniforms, { nightLightMap: { value: night.map }, nightWhite: { value: night.white } });
      // Of the lamps in the scene, the picture has all but the sun
      const sunOnly = ShaderChunk.lights_fragment_begin.replace(
        '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )',
        'reflectedLight.directDiffuse = vec3(0.);\n#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )'
      );
      const bakedGlsl = /* glsl */ `
vec3 bakedLight() {
vec3 baked = texture2D(lightMap, vLightMapUv).rgb;
baked *= baked * lightMapIntensity * RECIPROCAL_PI;
${night ? 'vec3 dark = texture2D(nightLightMap, vLightMapUv).rgb;\nbaked = mix(baked, dark * dark * nightWhite, night);' : ''}
vec3 bakedView = mix(bakedDay, bakedNight, night);
float share = windowShare(vPlace, normalize(vFacing));
${hasSunPatch ? `if (vPlace.x < ${num(OPS_ROOM.east)}) baked = min(baked, mix(vec3(9.), vec3(.42, .36, .3) + share * bakedView, bakedPatch(vPlace)));` : ''}
// The picture is not exact, so the lamps always keep a quarter, in their own color
float day = share * dot(bakedView, vec3(.333)) / max(dot(baked, vec3(.333)), 1e-4), part = min(day, .75);
baked = baked * (1. - part) * lamps + daylight * share * part / max(day, 1e-4);
// Light that has been round the room too often for the picture to have it: the shade under a desk is dim, not black
baked += vec3(${FILL}) * lamps / (1. + dot(baked, vec3(3.5)));
return baked;
}`;
      if (night) s.fragmentShader = `uniform sampler2D nightLightMap; uniform float nightWhite;\n${s.fragmentShader}`;
      s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', sunOnly).replace(
        '#include <lights_fragment_end>',
        `#ifdef ROOM_BOUNCE
radiance = screenMirror(radiance * bounceShare(vPlace + normalize(vFacing) * .22), material.roughness, normal - nonPerturbedNormal);
#endif
#include <lights_fragment_end>
vec3 baked = bakedLight();
reflectedLight.indirectDiffuse = baked * material.diffuseContribution;
#ifndef ROOM_BOUNCE
reflectedLight.indirectSpecular *= smoothstep(0., .45, dot(baked, vec3(.333)));
#endif
${contact('.5')}
#ifdef ROOM_BOUNCE
if (bounce > 0.) reflectedLight.indirectDiffuse *= reliefLight(nonPerturbedNormal, normal, -vViewPosition);
#endif`
      );
      addSimpleLight(s, uniforms.simple, { light: `bakedLight() + simpleSun(${OUTWARD})`, helpers: `${SIMPLE_SUN}${bakedGlsl}` });
      if (hasBounce(uniforms)) s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${RELIEF_LIGHT}`);
    },
    `baked ${!!night} ${hasSunPatch}`
  );

  return m;
}

const picture = async (url: string, anisotropy: number, isFlipped = false): Promise<Texture> => Object.assign(await loadPicture(url, isFlipped), { anisotropy });

/** Loads the textures and makes every material but the baked ones. `painted` names the pictures of walls, floors and table tops. */
export async function createMaterials(
  files: string | ((path: string) => string),
  textures: readonly string[],
  painted: readonly string[],
  uniforms: RoomUniforms,
  anisotropy: number
): Promise<Materials> {
  const url = typeof files === 'string' ? (path: string): string => `${files}${path}` : files;
  const maps = Object.fromEntries(
    await Promise.all(
      textures.map(async (name) => {
        const t = await picture(url(`textures/${name}.webp`), anisotropy, true);
        t.wrapS = t.wrapT = RepeatWrapping;

        return [name, t] as const;
      })
    )
  );
  const library: Materials = {};
  for (const [name, [color, metalness, roughness, surface, strength = 1, tiles = 1]] of Object.entries(SURFACES)) {
    const m = new MeshStandardMaterial({ name, color, metalness, roughness });
    m.userData.surface = surface;
    if (name in CLOTH) m.side = DoubleSide;
    if (surface) {
      const tiled = (t: Texture): Texture => {
        const c = t.clone();
        c.repeat.setScalar(tiles);

        return c;
      };
      m.normalMap = tiled(maps[`${surface}_normal`]);
      m.normalScale.setScalar(strength);
      m.roughnessMap = tiled(maps[`${surface}_rough`]);
      m.roughness = Math.min(1, roughness * 2); // the map's middle gray means "no change"
    }
    library[name] = roomMaterial(m, uniforms, !CLEAN.has(name));
  }
  await Promise.all(
    painted
      .filter((n) => !/-(?:rough|relief|light|light-night)$/u.test(n))
      .map(async (n) => {
        const [map, roughnessMap, relief] = await Promise.all(
          [n, `${n}-rough`, `${n}-relief`].map(async (f) => (painted.includes(f) ? picture(url(`surfaces/${f}.webp`), anisotropy) : null))
        );
        if (!map) return;
        map.colorSpace = SRGBColorSpace;
        const name = n.replace(/(?:^|-)(\w)/gu, (_, c: string) => c.toUpperCase()); // room-floor -> RoomFloor
        const normalMap = relief ?? maps[n.includes('floor') ? 'plastic_normal' : 'powder_normal'].clone();
        const { width, height } = map.image as ImageBitmap;
        if (!relief) normalMap.repeat.set((width * 2) / 100, (height * 2) / 100); // the pictures have 2 mm pixels
        // Floors are shiny and nearly flat: their pictures are five times too steep, or the steps between two colors would show
        const steep = !relief ? 0.3 : n.includes('floor') ? 0.2 : 1;
        const m = new MeshStandardMaterial({ name, map, roughnessMap, roughness: roughnessMap ? 1 : 0.7, normalMap, normalScale: new Vector2(steep, steep) });
        m.userData.isRelief = !!relief;
        library[name] = roomMaterial(m, uniforms);
      })
  );
  const glowing = (name: string, color: string, emissive: string, emissiveIntensity: number): void => {
    library[name] = new MeshStandardMaterial({ name, color, emissive, emissiveIntensity });
  };
  glowing('Lamp', '#ffffff', '#fff6e8', 5);
  glowing('WarmLamp', '#fff3df', '#ffcf94', 2.6);
  glowing('SoftLamp', '#ffffff', '#ffecd6', 3.2);
  glowing('Daylight', '#30363a', '#ffffff', 1);
  library.Daylight.roughness = 0.1;
  const holes = (name: string, color: string, roughness: number, tiles: number, opacity: number): void => {
    library[name] = new MeshStandardMaterial({
      name,
      color,
      roughness,
      alphaMap: perforation(anisotropy, tiles),
      transparent: true,
      opacity,
      depthWrite: false,
      side: DoubleSide,
      forceSinglePass: true,
    });
  };
  holes('Perforated', '#262728', 0.5, 7.5, 1);
  holes('Mesh', '#24272b', 0.7, 6, 0.96);
  // Only the reflection of the glass is drawn, on top of what is behind it
  const reflection = (name: string, color: string, roughness: number, specularIntensity: number): void => {
    library[name] = new MeshPhysicalMaterial({ name, color, roughness, transparent: true, blending: AdditiveBlending, depthWrite: false, specularIntensity });
  };
  reflection('Window', '#000000', 0.03, 0.5);
  reflection('Glass', '#000000', 0.09, 0.08);

  return library;
}

/** Sheet steel with staggered 5 mm holes. Averages to a gray veil at a distance, as the real thing does. */
function perforation(anisotropy: number, tiles: number): CanvasTexture {
  const c = Object.assign(document.createElement('canvas'), { width: 128, height: 128 });
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#000';
    for (const [x, y] of [
      [32, 32],
      [96, 32],
      [0, 96],
      [64, 96],
      [128, 96],
    ]) {
      g.beginPath();
      g.arc(x, y, 25, 0, 7);
      g.fill();
    }
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.setScalar(tiles);
  t.anisotropy = anisotropy;

  return t;
}

export function printMaterial(texture: Texture, uniforms: RoomUniforms): MeshStandardMaterial {
  Object.assign(texture, { colorSpace: SRGBColorSpace, anisotropy: 16 });

  return roomMaterial(
    new MeshStandardMaterial({
      name: 'Print',
      map: texture,
      roughness: 0.55,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 0,
      polygonOffsetUnits: -4,
    }),
    uniforms
  );
}

export const ledMaterial = (): MeshStandardMaterial => new MeshStandardMaterial({ name: 'Led', color: '#4a4d4c', roughness: 0.22, emissive: '#000000' });

export const screenMaterial = (texture: Texture): MeshStandardMaterial =>
  new MeshPhysicalMaterial({ name: 'Screen', color: '#050607', roughness: 0.5, emissive: '#ffffff', emissiveMap: texture, emissiveIntensity: 1, specularIntensity: 0.12 });
