import type { IUniform, WebGLProgramParametersWithUniforms } from 'three';

/**
 * Light that a slow computer can afford: the color of a surface times the light that falls on it, without shine,
 * reflections, shadows of lamps or fine bumps. It is a branch in the full shader and not a shader of its own, so that a
 * change of the level builds nothing anew and holds nothing up.
 */
export type SimpleLight = IUniform<number>;

interface Lit {
  /** GLSL: the light on the surface as a vec3, where 1 shows its own color */
  light: string;
  /** GLSL that comes before main() */
  helpers?: string;
  /** GLSL that may still change `diffuseColor` */
  before?: string;
}

export function addSimpleLight(s: WebGLProgramParametersWithUniforms, simple: SimpleLight, { light, helpers = '', before = '' }: Lit): void {
  s.uniforms.simple = simple;
  s.fragmentShader = s.fragmentShader.replace('void main() {', `uniform float simple;\n${helpers}\nvoid main() {`).replace(
    '#include <roughnessmap_fragment>',
    `if (simple > .5) {
${before}
#include <emissivemap_fragment>
// Everything reflects a little, so black things are not a hole in the picture
vec3 outgoingLight = (diffuseColor.rgb * .97 + .03) * (${light});
// Bare metal shows its surroundings: the bright ceiling or sky above, the dark floor below
float simpleMetal = metalness;
#ifdef USE_METALNESSMAP
simpleMetal *= texture2D(metalnessMap, vMetalnessMapUv).b;
#endif
#ifdef FLAT_SHADED
outgoingLight *= 1. - .5 * simpleMetal;
#else
float simpleUp = dot(reflect(-normalize(vViewPosition), normalize(vNormal) * (gl_FrontFacing ? 1. : -1.)), viewMatrix[1].xyz);
outgoingLight *= mix(1., mix(.25, 1.15, smoothstep(-.35, .9, simpleUp)), simpleMetal);
#endif
outgoingLight += totalEmissiveRadiance;
#include <opaque_fragment>
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
#include <premultiplied_alpha_fragment>
return;
}
#include <roughnessmap_fragment>`
  );
}
