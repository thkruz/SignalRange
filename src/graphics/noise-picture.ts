import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RepeatWrapping, RGFormat } from 'three';

/** Cells of noise in the picture before it repeats */
export const CELLS = 256;

// The numbers are worked out as a graphics card does, in 32 bits: the yard's pattern was chosen by eye with those errors in it.
const f32 = Math.fround;
const fract = (v: number): number => f32(v - Math.floor(v));

/** The random number of a cell in a Campaign 6 camp */
export function campCell(x: number, y: number): number {
  const [a, b, c] = [x, y, x].map((v) => fract(f32(f32(v) * f32(0.1031))));
  const more = f32(f32(a * f32(b + f32(33.33))) + f32(b * f32(c + f32(33.33))) + f32(c * f32(a + f32(33.33))));

  return fract(f32(f32(f32(a + more) + f32(b + more)) * f32(c + more)));
}

/** The random number of a cell in the yard of a station */
export function yardCell(x: number, y: number): number {
  const [a, b] = [fract(f32(x * f32(123.34))), fract(f32(y * f32(456.21)))];
  const more = f32(f32(a * f32(a + f32(45.32))) + f32(b * f32(b + f32(45.32))));

  return fract(f32(f32(a + more) * f32(b + more)));
}

let picture: DataTexture | null = null;

/**
 * The random numbers of the noise as a picture. Ground shaders ask for noise about 80 times per pixel. Working out the
 * numbers each time took a sixth of the time of a large camp picture. The card reads four of them and mixes them in one step.
 */
export function noisePicture(): DataTexture {
  if (picture) return picture;
  const data = new Uint16Array(CELLS * CELLS * 2);
  const half = CELLS / 2;
  for (let y = 0; y < CELLS; y++)
    for (let x = 0; x < CELLS; x++) {
      // Cells below zero are in the far half of the picture, as it repeats
      const [i, j] = [x < half ? x : x - CELLS, y < half ? y : y - CELLS];
      data.set([campCell(i, j), yardCell(i, j)].map(DataUtils.toHalfFloat), (y * CELLS + x) * 2);
    }
  picture = new DataTexture(data, CELLS, CELLS, RGFormat, HalfFloatType);
  Object.assign(picture, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, minFilter: LinearFilter, magFilter: LinearFilter, needsUpdate: true });

  return picture;
}

/** `vnoise` (one layer) and `fbm` (four), both 0 to 1. The shader needs the uniform `noiseCells` with `noisePicture()`. */
export const noiseGlsl = (place: 'camp' | 'yard'): string => /* glsl */ `
  uniform highp sampler2D noiseCells;
  float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return textureLod(noiseCells,(i+f+.5)/${CELLS.toFixed(1)},0.).${place === 'camp' ? 'r' : 'g'}; }
  float fbm(vec2 p){ return .5*vnoise(p)+.25*vnoise(p*2.07+3.1)+.13*vnoise(p*4.3+7.7)+.07*vnoise(p*8.9+1.3); }`;
