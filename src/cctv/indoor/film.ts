import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, ShaderMaterial, type Texture, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * The film of the rooms: every picture goes through one table, from light to screen. The curve is AgX, which path traced
 * pictures of the rooms use too, so bright paint keeps its shade and strong colors fade toward white as on film.
 */

const SIZE = 33;
/** Light in the table, as powers of 2 */
const DARKEST = -10;
const BRIGHTEST = 6;

type Rgb = [number, number, number];
type Rows = readonly [Rgb, Rgb, Rgb];
const by = (m: Rows, [r, g, b]: Rgb): Rgb => m.map((row) => row[0] * r + row[1] * g + row[2] * b) as Rgb;

const TO_2020: Rows = [
  [0.6274, 0.3293, 0.0433],
  [0.0691, 0.9195, 0.0113],
  [0.0164, 0.088, 0.8956],
];
const FROM_2020: Rows = [
  [1.6605, -0.5876, -0.0728],
  [-0.1246, 1.1329, -0.0083],
  [-0.0182, -0.1006, 1.1187],
];
const INSET: Rows = [
  [0.856627, 0.0951212, 0.0482516],
  [0.137319, 0.761242, 0.101439],
  [0.111898, 0.0767994, 0.811302],
];
const OUTSET: Rows = [
  [1.1271, -0.110607, -0.0164939],
  [-0.14133, 1.157824, -0.0164939],
  [-0.14133, -0.110607, 1.251936],
];
const MIN_EV = -12.47393;
const MAX_EV = 4.026069;

const curve = (x: number): number => {
  const x2 = x * x;
  const x4 = x2 * x2;

  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
};
const clamp = (v: number): number => Math.min(1, Math.max(0, v));

/** The look on top of the curve: a little more contrast and color, as a print has against its negative */
export const GRADE = { contrast: 1.34, color: 1.16 } as const;

/** Light to the numbers of the screen, 0 to 1 */
export function develop(light: Rgb): Rgb {
  const shown = by(INSET, by(TO_2020, light)).map((v) => curve(clamp((Math.log2(Math.max(v, 1e-10)) - MIN_EV) / (MAX_EV - MIN_EV)))) as Rgb;
  const strong = shown.map((v) => Math.max(v, 0) ** GRADE.contrast) as Rgb;
  const gray = 0.2126 * strong[0] + 0.7152 * strong[1] + 0.0722 * strong[2];
  const linear = by(OUTSET, strong.map((v) => gray + (v - gray) * GRADE.color) as Rgb).map((v) => Math.max(v, 0) ** 2.2) as Rgb;

  return by(FROM_2020, linear).map((v) => {
    const c = clamp(v);

    return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  }) as Rgb;
}

export function filmTable(): Data3DTexture {
  const data = new Uint16Array(SIZE ** 3 * 4);
  const light = (i: number): number => 2 ** (DARKEST + (i / (SIZE - 1)) * (BRIGHTEST - DARKEST)) - 2 ** DARKEST;
  for (let i = 0; i < SIZE ** 3; i++) {
    const seen = develop([light(i % SIZE), light(Math.floor(i / SIZE) % SIZE), light(Math.floor(i / SIZE ** 2))]);
    for (const [k, v] of [...seen, 1].entries()) data[i * 4 + k] = DataUtils.toHalfFloat(v);
  }

  return Object.assign(new Data3DTexture(data, SIZE, SIZE, SIZE), {
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    wrapR: ClampToEdgeWrapping,
    needsUpdate: true,
  });
}

/** Last of all: exposure, white balance and film */
export class FilmPass extends Pass {
  private readonly material_ = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { light: { value: null as Texture | null }, film: { value: filmTable() }, gain: { value: [1, 1, 1] } },
    vertexShader: 'varying vec2 at; void main(){ at=uv; gl_Position=vec4(position.xy,1.,1.); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D light; uniform highp sampler3D film; uniform vec3 gain; varying vec2 at;
      void main(){
        vec3 c=max(texture2D(light,at).rgb,vec3(0.))*gain;
        vec3 place=clamp((log2(c+exp2(${DARKEST}.))-(${DARKEST}.))/${BRIGHTEST - DARKEST}.,0.,1.);
        vec3 seen=texture(film,place*${(SIZE - 1).toFixed(1)}/${SIZE.toFixed(1)}+${(0.5 / SIZE).toFixed(6)}).rgb;
        float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
        gl_FragColor=vec4(seen+grain/255.,1.);
      }`,
  });
  private readonly quad_ = new FullScreenQuad(this.material_);

  constructor() {
    super();
    this.needsSwap = false;
  }

  /** What white light is multiplied with */
  setGain(gain: readonly number[]): void {
    this.material_.uniforms.gain.value = gain;
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.material_.uniforms.light.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad_.render(renderer);
  }

  override dispose(): void {
    this.material_.uniforms.film.value.dispose();
    this.material_.dispose();
    this.quad_.dispose();
  }
}
