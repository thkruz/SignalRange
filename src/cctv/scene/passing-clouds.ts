import { DataTexture, LinearFilter, RedFormat, RepeatWrapping, Vector4 } from 'three';

const SIZE = 256;
/** Meters covered by the cloud map before it repeats */
export const CLOUD_SPAN = 760;
/** Share of the sunlight a fair-weather cloud takes away */
const DEPTH = 0.8;
/** Half the width of a cloud shadow's soft edge, as a share of the map's values */
const EDGE = 0.07;

/** Soft noise that repeats at the edges, ranked so that a share `c` of the map lies above 1 - c */
function cloudMap(): Uint8Array {
  const at = (x: number, y: number, n: number): number => {
    const v = Math.sin((((x % n) + n) % n) * 127.1 + (((y % n) + n) % n) * 311.7 + n * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const noise = (x: number, y: number, n: number): number => {
    const [u, v] = [(x / SIZE) * n, (y / SIZE) * n];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [f, g] = [u - i, v - j].map((t) => t * t * (3 - 2 * t));
    return (at(i, j, n) * (1 - f) + at(i + 1, j, n) * f) * (1 - g) + (at(i, j + 1, n) * (1 - f) + at(i + 1, j + 1, n) * f) * g;
  };
  const values = Float32Array.from({ length: SIZE * SIZE }, (_, k) => {
    const [x, y] = [k % SIZE, Math.floor(k / SIZE)];
    return 0.56 * noise(x, y, 5) + 0.27 * noise(x, y, 11) + 0.12 * noise(x, y, 27) + 0.05 * noise(x, y, 61);
  });
  const sorted = values.slice().sort();
  const bytes = new Uint8Array(values.length);
  values.forEach((v, k) => {
    let [low, high] = [0, sorted.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle] < v) low = middle + 1;
      else high = middle;
    }
    bytes[k] = Math.round((low / sorted.length) * 255);
  });

  return bytes;
}

/** Shadows of fair-weather clouds that drift over the yard. Shaders and the camera's exposure read the same map. */
export class PassingClouds {
  /** For the shaders: offset of the map (x, y), the value where shade begins, and how deep it is */
  readonly at = { value: new Vector4(0, 0, 1, 0) };
  readonly map: { value: DataTexture };
  private readonly bytes_ = cloudMap();

  constructor() {
    const texture = new DataTexture(this.bytes_, SIZE, SIZE, RedFormat);
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.minFilter = texture.magFilter = LinearFilter;
    texture.needsUpdate = true;
    this.map = { value: texture };
  }

  /** `cover` is the share of the sky the clouds fill; under a closed sky there are no single shadows */
  set(cover: number, overcast: number): void {
    this.at.value.z = 1 - Math.min(0.75, cover * 0.85);
    this.at.value.w = DEPTH * (1 - overcast);
  }

  tick(dt: number, windMps: number): void {
    const step = (dt * (7 + windMps * 1.1)) / CLOUD_SPAN;
    this.at.value.x = (this.at.value.x + step) % 1;
    this.at.value.y = (this.at.value.y + step * 0.37) % 1;
  }

  /** Share of the sunlight lost at a place in the yard, 0 to 1 */
  shade(x: number, z: number): number {
    const { x: dx, y: dy, z: from, w: depth } = this.at.value;
    const cell = (v: number): number => Math.floor((v - Math.floor(v)) * SIZE) % SIZE;
    const value = this.bytes_[cell(z / CLOUD_SPAN + dy) * SIZE + cell(x / CLOUD_SPAN + dx)] / 255;
    const t = Math.min(1, Math.max(0, (value - from + EDGE) / (2 * EDGE)));

    return depth * t * t * (3 - 2 * t);
  }

  dispose(): void {
    this.map.value.dispose();
  }
}

export const CLOUD_SHADE_GLSL = /* glsl */ `
  uniform sampler2D cloudMap; uniform vec4 cloudAt;
  float cloudShade(vec3 fromEye){ vec3 p=cameraPosition-fromEye*mat3(viewMatrix);
    return 1.-cloudAt.w*smoothstep(cloudAt.z-${EDGE},cloudAt.z+${EDGE},texture2D(cloudMap,p.xz/${CLOUD_SPAN.toFixed(1)}+cloudAt.xy).r); }`;
