import { Data3DTexture, HalfFloatType, LinearFilter, type Texture, Vector2, Vector3 } from 'three';
import { EQUIPMENT_ROOM, OPS_ROOM, ROOM_DOOR } from './room-plan';

/**
 * Light that comes from the walls, floor and furniture of the rooms, measured at points in the air. It takes the place of
 * a fill of the same strength everywhere, under which nothing seems to stand in its room.
 */

/** Points along x, y and z in each room. The rooms lie one after the other in the same texture. */
export const POINTS = { ops: 10, equipment: 9, y: 5, z: 7 } as const;
/** Texels: seven sets of numbers on top of each other, each with a copy of its first and last layer */
export const BOUNCE_SIZE = { x: POINTS.ops + POINTS.equipment, y: POINTS.y, z: 7 * (POINTS.z + 2) } as const;
const FROM_WALL = 0.16;

interface Box {
  min: Vector3;
  max: Vector3;
}
export const inside = (room: { west: number; east: number; north: number; south: number; height: number }): Box => ({
  min: new Vector3(room.west + FROM_WALL, 0.12, room.north + FROM_WALL),
  max: new Vector3(room.east - FROM_WALL, room.height - 0.2, room.south - FROM_WALL),
});

/** What the shaders need for light from the room, shade where things meet, and reflections in the right place */
export const lookUniforms = () => ({
  /** 1 where the light of the room is measured, 0 for the even fill */
  bounce: { value: 0 },
  /** By the lamps, and on top of it by a daylight of 1. In one texture, because a shader may have only 16. */
  bounceMap: { value: null as Data3DTexture | null },
  bounceOpsMin: { value: new Vector3() },
  bounceOpsMax: { value: new Vector3(1, 1, 1) },
  bounceEquipmentMin: { value: new Vector3() },
  bounceEquipmentMax: { value: new Vector3(1, 1, 1) },
  /** Shade where things meet and what the picture itself mirrors (screen-light.ts); `contact` is their strength */
  contact: { value: 0 },
  contactMap: { value: null as Texture | null },
  contactSize: { value: new Vector2(1, 1) },
  /** Counts the pictures, so that noise is another in every one */
  beat: { value: 0 },
  /** The room that is reflected, and where its reflection was taken; `mirror` 0 takes it as infinitely far away */
  mirror: { value: 0 },
  mirrorAt: { value: new Vector3() },
  mirrorMin: { value: new Vector3() },
  mirrorMax: { value: new Vector3() },
});
export type LookUniforms = ReturnType<typeof lookUniforms>;

const f = (v: number): string => v.toFixed(4);

/** Needs vPlace, daylight and lamps before it */
export const lookGlsl = (): string => /* glsl */ `
uniform float bounce; uniform highp sampler3D bounceMap;
uniform vec3 bounceOpsMin; uniform vec3 bounceOpsMax; uniform vec3 bounceEquipmentMin; uniform vec3 bounceEquipmentMax;
uniform float contact; uniform sampler2D contactMap; uniform vec2 contactSize; uniform float beat;
uniform float mirror; uniform vec3 mirrorAt; uniform vec3 mirrorMin; uniform vec3 mirrorMax;
vec4 bounceTexel(vec3 at, float part) {
  vec3 uvw = vec3(at.xy, (at.z + 1. + part * ${f(POINTS.z + 2)}) / ${f(2 * BOUNCE_SIZE.z)});
  return texture(bounceMap, uvw) * lamps + texture(bounceMap, uvw + vec3(0., 0., .5)) * dot(daylight, vec3(.2126, .7152, .0722));
}
/** Place in the texture: x and y from 0 to 1, z in points */
vec3 bouncePlace(vec3 p) {
  bool isOps = p.x < ${f(ROOM_DOOR.x)};
  vec3 low = isOps ? bounceOpsMin : bounceEquipmentMin, high = isOps ? bounceOpsMax : bounceEquipmentMax;
  vec3 points = vec3(isOps ? ${f(POINTS.ops)} : ${f(POINTS.equipment)}, ${f(POINTS.y)}, ${f(POINTS.z)});
  vec3 at = clamp((p - low) / (high - low), 0., 1.) * (points - 1.) + .5;
  return vec3((at.x + (isOps ? 0. : ${f(POINTS.ops)})) / ${f(BOUNCE_SIZE.x)}, at.y / points.y, at.z);
}
vec3 bounceLight(vec3 p, vec3 n) {
  vec3 at = bouncePlace(p);
  vec4 s0 = bounceTexel(at, 0.), s1 = bounceTexel(at, 1.), s2 = bounceTexel(at, 2.), s3 = bounceTexel(at, 3.), s4 = bounceTexel(at, 4.), s5 = bounceTexel(at, 5.), s6 = bounceTexel(at, 6.);
  vec3 sum = s0.xyz * .886227 + 1.023328 * (vec3(s0.w, s1.xy) * n.y + vec3(s1.zw, s2.x) * n.z + s2.yzw * n.x);
  sum += .858086 * (s3.xyz * n.x * n.y + vec3(s3.w, s4.xy) * n.y * n.z + s5.yzw * n.x * n.z);
  sum += vec3(s4.zw, s5.x) * (.743125 * n.z * n.z - .247708) + s6.xyz * .429043 * (n.x * n.x - n.y * n.y);
  return max(sum, vec3(0.));
}
/** Light at a place against the light where the reflection was taken: inside a rack there is less to reflect */
float bounceShare(vec3 p) {
  vec3 here = bounceTexel(bouncePlace(p), 0.).xyz, there = bounceTexel(bouncePlace(mirrorAt), 0.).xyz;
  return clamp(dot(here, vec3(1.)) / max(dot(there, vec3(1.)), 1e-4), 0., 1.4);
}
/** Direction in which the reflection taken at mirrorAt shows what this place reflects */
vec3 mirrored(vec3 way) {
  if (mirror < .5 || any(lessThan(vPlace, mirrorMin - .1)) || any(greaterThan(vPlace, mirrorMax + .1))) return way;
  vec3 p = clamp(vPlace, mirrorMin + .01, mirrorMax - .01), to = way + step(abs(way), vec3(1e-5)) * 1e-5;
  vec3 far = max((mirrorMin - p) / to, (mirrorMax - p) / to);
  return normalize(p + to * min(far.x, min(far.y, far.z)) - mirrorAt);
}
/** Shade over a hand's width, and over a finger's */
vec2 contactShade() { return mix(vec2(1.), textureLod(contactMap, gl_FragCoord.xy / contactSize * vec2(.5, 1.), 0.).rg, contact); }
/** What the last picture shows in the mirror of this surface takes the place of the room's reflection, as far as it is known */
vec3 screenMirror(vec3 room, float rough, vec3 bump) {
  float keen = contact * smoothstep(.68, .3, rough);
  if (keen <= 0.) return room;
  float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(beat, 64.), vec2(.06711056, .00583715))));
  vec2 uv = gl_FragCoord.xy / contactSize + bump.xy * .12, far = vec2(contactSize.y / contactSize.x, 1.) * (.001 + rough * rough * .075);
  vec4 sum = vec4(0.);
  for (int i = 0; i < 5; i++) {
    float r = sqrt((float(i) + .5) / 5.), b = a + float(i) * 2.3999632;
    vec2 to = clamp(uv + vec2(cos(b), sin(b)) * r * far, vec2(.001), vec2(.999));
    sum += textureLod(contactMap, vec2(.5, 0.) + to * vec2(.25, .5), 0.);
  }
  return mix(room, sum.rgb / max(sum.a, 1e-3), clamp(sum.a / 5., 0., 1.) * keen);
}
`;

/** Tells the shaders where the points of measurement are */
function placeBounce(uniforms: LookUniforms): void {
  const [ops, equipment] = [inside(OPS_ROOM), inside(EQUIPMENT_ROOM)];
  uniforms.bounceOpsMin.value.copy(ops.min);
  uniforms.bounceOpsMax.value.copy(ops.max);
  uniforms.bounceEquipmentMin.value.copy(equipment.min);
  uniforms.bounceEquipmentMax.value.copy(equipment.max);
}

/** Puts a file of measured light to use: half floats, by lamps first and by daylight after. Before any shader is built. */
export function useBounce(uniforms: LookUniforms, file: Uint16Array): void {
  const { x, y, z } = BOUNCE_SIZE;
  if (file.length !== x * y * z * 2 * 4) throw new Error(`the measured light has ${file.length} values and not ${x * y * z * 2 * 4}`);
  placeBounce(uniforms);
  uniforms.bounceMap.value = Object.assign(new Data3DTexture(file, x, y, z * 2), { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, needsUpdate: true });
  uniforms.bounce.value = 1;
}
