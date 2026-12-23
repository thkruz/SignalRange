import { DataTexture, DataUtils, HalfFloatType, LinearFilter, MathUtils, RGBAFormat, Vector3 } from 'three';
import type { SkyPoint } from '../sky-position';

type Rgb = [number, number, number];

// Meters, and scattering per meter at sea level for red, green and blue
const EARTH = 6_360_000;
const TOP = 6_420_000;
const RAYLEIGH: Rgb = [5.802e-6, 13.558e-6, 33.1e-6];
const MIE = 4.5e-6;
const OZONE: Rgb = [0.65e-6, 1.881e-6, 0.085e-6];
const EYE = 60;
/** Sunlight above the air, in the renderer's units. The sky is lifted a little for the light that scatters many times. */
const SUNLIGHT = 4.3;
const SKY_LIFT = 2.5;
/** Texels round from the light source, and up from the horizon */
export const SKY_SIZE = 32;

const luminance = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Air, haze and ozone along a ray that leaves height `r` (from the Earth's center); null when the ground is in the way */
function depthToSpace(r: number, up: number, steps = 8): Rgb | null {
  if (up < 0 && r * r * (1 - up * up) < EARTH * EARTH) return null;
  const length = -r * up + Math.sqrt(r * r * (up * up - 1) + TOP * TOP);
  let [air, haze, ozone] = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) ** 2 * length;
    const b = ((i + 1) / steps) ** 2 * length;
    const s = (a + b) / 2;
    const h = Math.sqrt(r * r + s * s + 2 * r * s * up) - EARTH;
    air += Math.exp(-h / 8000) * (b - a);
    haze += Math.exp(-h / 1200) * (b - a);
    ozone += Math.max(0, 1 - Math.abs(h - 25_000) / 15_000) * (b - a);
  }

  return [air, haze, ozone];
}

const dim = ([air, haze, ozone]: Rgb): Rgb => RAYLEIGH.map((k, i) => Math.exp(-k * air - 1.11 * MIE * haze - OZONE[i] * ozone)) as Rgb;

/** Color of sun or moon light that reaches the ground, 1 for no loss */
export function lightThroughAir(elevationDeg: number): Rgb {
  const depth = depthToSpace(EARTH + EYE, Math.sin(MathUtils.degToRad(elevationDeg)), 24);
  // The disk takes about half a degree to set
  const shown = MathUtils.smoothstep(elevationDeg, -0.9, 0.3);
  if (!depth) return shown > 0 ? (lightThroughAir(-0.24).map((v) => v * shown) as Rgb) : [0, 0, 0];

  return dim(depth).map((v) => v * shown) as Rgb;
}

/** Radiance of a clear sky toward `elevation`, `away` degrees round from the light, by light scattered once */
function skyColor(elevationDeg: number, awayDeg: number, light: SkyPoint): Rgb {
  const el = MathUtils.degToRad(elevationDeg);
  const s = MathUtils.degToRad(light.elevation);
  const towards = Math.sin(el) * Math.sin(s) + Math.cos(el) * Math.cos(s) * Math.cos(MathUtils.degToRad(awayDeg));
  const airPhase = 0.0596831 * (1 + towards * towards);
  const r0 = EARTH + EYE;
  const up = Math.sin(el);
  const length = -r0 * up + Math.sqrt(r0 * r0 * (up * up - 1) + TOP * TOP);
  const out: Rgb = [0, 0, 0];
  const passed: Rgb = [0, 0, 0];
  const steps = 14;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) ** 2 * length;
    const b = ((i + 1) / steps) ** 2 * length;
    const d = (a + b) / 2;
    const r = Math.sqrt(r0 * r0 + d * d + 2 * r0 * d * up);
    const h = r - EARTH;
    const [air, haze] = [Math.exp(-h / 8000) * (b - a), Math.exp(-h / 1200) * (b - a)];
    passed[0] += air;
    passed[1] += haze;
    passed[2] += Math.max(0, 1 - Math.abs(h - 25_000) / 15_000) * (b - a);
    // Height of the light above the horizon as seen from this point of the ray
    const lit = depthToSpace(r, (r0 * Math.sin(s) + d * towards) / r);
    if (!lit) continue;
    const through = dim([lit[0] + passed[0], lit[1] + passed[1], lit[2] + passed[2]]);
    for (let c = 0; c < 3; c++) out[c] += through[c] * (RAYLEIGH[c] * air * (airPhase + 0.02) + MIE * haze * 0.09);
  }

  return out.map((v) => v * SUNLIGHT * SKY_LIFT) as Rgb;
}

/** The clear sky for one position of the sun or moon: a small table for the dome, and the light it throws on the yard */
export class Atmosphere {
  /** Across: 0 to 180 degrees round from the light. Up: elevation as 90 times the square of the row. */
  readonly table = new DataTexture(new Uint16Array(SKY_SIZE * SKY_SIZE * 4), SKY_SIZE, SKY_SIZE, RGBAFormat, HalfFloatType);
  /** Direct light on a surface that faces it */
  readonly direct = new Vector3();
  /** Direct light at cloud height, which the ground sees a few minutes after sunset */
  readonly high = new Vector3();
  /** Mean brightness of the whole sky */
  readonly ambient = new Vector3();
  /** Mean brightness just above the horizon */
  readonly horizon = new Vector3();
  /** What the camera's automatic gain multiplies the light by */
  gain = 1;

  constructor() {
    this.table.minFilter = this.table.magFilter = LinearFilter;
  }

  /** `strength` is 1 for the sun. With `hasGain` the camera opens up as the light fails; `floor` is the light of a black night. */
  update(light: SkyPoint, strength: number, hasGain: boolean, floor: number): void {
    const colors: Rgb[] = [];
    const mean: Rgb = [0, 0, 0];
    const low: Rgb = [0, 0, 0];
    let weights = 0;
    for (let y = 0; y < SKY_SIZE; y++) {
      const el = 90 * ((y + 0.5) / SKY_SIZE) ** 2;
      const weight = Math.sin(MathUtils.degToRad(2 * el)) * ((y + 0.5) / SKY_SIZE);
      for (let x = 0; x < SKY_SIZE; x++) {
        const c = strength > 0 ? skyColor(el, (180 * (x + 0.5)) / SKY_SIZE, light) : ([0, 0, 0] as Rgb);
        colors.push(c);
        weights += weight / SKY_SIZE;
        for (let i = 0; i < 3; i++) {
          mean[i] += (c[i] * weight) / SKY_SIZE;
          if (y === 5) low[i] += c[i] / SKY_SIZE;
        }
      }
    }
    for (let i = 0; i < 3; i++) mean[i] /= weights;
    const direct = lightThroughAir(light.elevation);
    const scene = luminance(mean) + 0.22 * SUNLIGHT * luminance(direct) * Math.max(0, Math.sin(MathUtils.degToRad(light.elevation)));
    this.gain = hasGain ? Math.max(1, Math.min(6000, (0.62 / Math.max(scene, 1e-9)) ** 0.8)) : 1;

    // The camera's white balance takes out half of the color cast of the light, so dusk is not all purple
    const total = mean.map((v, i) => v + 0.3 * SUNLIGHT * direct[i] * Math.max(0.08, Math.sin(MathUtils.degToRad(light.elevation)))) as Rgb;
    const gray = luminance(total);
    const balance = total.map((v) => (hasGain && v > 0 ? Math.min(3, (gray / v) ** 0.5) : 1)) as Rgb;
    const k = balance.map((v) => v * this.gain * strength) as Rgb;
    const white = new Vector3(...k);
    const data = this.table.image.data as Uint16Array;
    colors.forEach((c, i) => {
      for (let j = 0; j < 3; j++) data[i * 4 + j] = DataUtils.toHalfFloat(Math.min(100, c[j] * k[j] + floor));
      data[i * 4 + 3] = DataUtils.toHalfFloat(1);
    });
    this.table.needsUpdate = true;
    this.ambient.fromArray(mean).multiply(white).addScalar(floor);
    this.horizon.fromArray(low).multiply(white).addScalar(floor);
    this.direct.fromArray(direct).multiply(white).multiplyScalar(SUNLIGHT);
    this.high
      .fromArray(lightThroughAir(light.elevation + 1.6))
      .multiply(white)
      .multiplyScalar(SUNLIGHT);
  }
}
