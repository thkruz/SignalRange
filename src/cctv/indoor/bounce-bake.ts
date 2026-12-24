import { GLSL3, HalfFloatType, type Scene, ShaderMaterial, type Texture, Vector3, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { BOUNCE_SIZE, inside, type LookUniforms, POINTS, placeBounce } from './bounce-light';
import type { Pace } from './prepare';
import { EQUIPMENT_ROOM, OPS_ROOM } from './room-plan';

/** Makes the file of measured light of a station. It takes half a minute, so the game only reads the file. */

const PER_SLICE = 57;

function grid(): LightProbeGridWebGL {
  const made = new LightProbeGridWebGL(1, 1, 1, BOUNCE_SIZE.x, POINTS.y, POINTS.z);
  const [ops, equipment] = [inside(OPS_ROOM), inside(EQUIPMENT_ROOM)];
  // The rooms differ in depth, so each has points of its own
  made.getProbePosition = (ix: number, iy: number, iz: number, target: Vector3): Vector3 => {
    const isOps = ix < POINTS.ops;
    const { min, max } = isOps ? ops : equipment;
    const share = new Vector3(isOps ? ix / (POINTS.ops - 1) : (ix - POINTS.ops) / (POINTS.equipment - 1), iy / (POINTS.y - 1), iz / (POINTS.z - 1));

    return target.copy(max).sub(min).multiply(share).add(min);
  };

  return made;
}

/** The numbers in a texture on the graphics card, layer by layer */
function read(renderer: WebGLRenderer, from: Texture): Uint16Array {
  const { x, y, z } = BOUNCE_SIZE;
  const target = new WebGLRenderTarget(x, y * z, { type: HalfFloatType, depthBuffer: false });
  const quad = new FullScreenQuad(
    new ShaderMaterial({
      glslVersion: GLSL3,
      uniforms: { from: { value: from } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `uniform highp sampler3D from; out vec4 texel;
void main() { ivec2 at = ivec2(gl_FragCoord.xy); texel = texelFetch(from, ivec3(at.x, at.y % ${y}, at.y / ${y}), 0); }`,
    })
  );
  renderer.setRenderTarget(target);
  quad.render(renderer);
  const numbers = new Uint16Array(x * y * z * 4);
  renderer.readRenderTargetPixels(target, 0, 0, x, y * z, numbers);
  renderer.setRenderTarget(null);
  (quad.material as ShaderMaterial).dispose();
  quad.dispose();
  target.dispose();

  return numbers;
}

/** `light` puts on the lamps alone, or a daylight of 1 alone. The second pass has the light that the furniture throws back. */
export async function bakeBounce(renderer: WebGLRenderer, scene: Scene, uniforms: LookUniforms, pace: Pace, light: (part: 'lamps' | 'day') => void): Promise<Uint16Array> {
  placeBounce(uniforms);
  uniforms.bounce.value = 1;
  uniforms.bounceLamps.value = uniforms.bounceDay.value = null;
  const total = BOUNCE_SIZE.x * POINTS.y * POINTS.z;
  const file: Uint16Array[] = [];
  for (const part of ['lamps', 'day'] as const) {
    light(part);
    const points = grid();
    for (let pass = 0; pass < 2; pass++) {
      for (let start = 0; start < total; start += PER_SLICE) {
        points.bake(renderer, scene, { cubemapSize: 16, near: 0.03, far: 20, start, count: Math.min(PER_SLICE, total - start) });
        await pace.rest();
      }
      uniforms[part === 'lamps' ? 'bounceLamps' : 'bounceDay'].value = points.texture;
    }
    file.push(read(renderer, points.texture as Texture));
    uniforms.bounceLamps.value = uniforms.bounceDay.value = null;
    points.dispose();
  }
  const all = new Uint16Array(file[0].length * 2);
  all.set(file[0]);
  all.set(file[1], file[0].length);

  return all;
}
