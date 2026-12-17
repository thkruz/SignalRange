// Lookup and interpolation for the precomputed clear-sky gas-attenuation table (src/simulation/data/gas-attenuation-table.json).
//
// The file holds computed attenuation only: ln(dB) of a ground-to-space path at knots of (frequency, elevation) for each
// keyed station height and keyed surface water-vapour profile. It carries no ITU line parameters. The generator is in the
// private repository (`src/private/app/gas-table/generate.ts`); the same `interpolateLnAttenuation` below is what the
// generator measures its error with, so the recorded error is the error of the shipped lookup.
//
// Interpolation scheme `lagrange4-tensor`: local 4-point Lagrange (cubic) in ln(A), applied along ln(frequency) and then
// along elevation in degrees. The four knots are the interval's two ends and one neighbour on each side, shifted inward
// at the ends of an axis. Knots are not uniform; the Lagrange weights use the real knot positions.

/** The table file as stored. Axes are explicit lists; heights and humidity profiles are keyed lists so more can be added. */
export interface GasTableFile {
  format: 'signalrange-gas-attenuation-table';
  formatVersion: 1;
  header: GasTableHeader;
  axes: {
    /** Knot frequencies, Hz, strictly increasing. */
    frequencyHz: number[];
    /** Knot elevations, degrees, strictly increasing. */
    elevationDeg: number[];
  };
  profiles: GasTableProfile[];
}

export interface GasTableHeader {
  description: string;
  generatorVersion: string;
  rftkCommit: string;
  rftkFunction: string;
  /** Private source files read by the generator: path inside the private validation set and sha256 from its MANIFEST.json. */
  sourceFiles: { path: string; sha256: string }[];
  atmosphere: { profile: string; upperHeightKm: number; layering: string };
  interpolation: {
    scheme: 'lagrange4-tensor';
    quantity: 'ln(attenuation dB)';
    frequencyAxisTransform: 'ln';
    elevationAxisTransform: 'identity';
    valueEncoding: 'float32 little-endian, base64, row-major [frequency][elevation]';
  };
  grid: { frequencyKnots: number; elevationKnots: number; heights: number; profiles: number; values: number };
  domain: { frequencyHz: [number, number]; elevationDeg: [number, number] };
  /** Target the generator refined to: error at most `fractionOfTolerance` of max(absoluteDb, relative * A). */
  tolerance: { absoluteDb: number; relative: number; fractionOfTolerance: number };
  /** Measured against direct Annex 1 on `samplesPerHeight` points per height (structured plus seeded random). */
  measuredError: { samplesPerHeight: number; perProfileHeight: { profile: string; heightM: number; maxAbsDb: number; maxRel: number; maxToleranceFraction: number }[] };
}

export interface GasTableProfile {
  /** Key, e.g. "p835-6-rho-7.5". */
  id: string;
  /** Surface water-vapour density, g/m^3, of this profile. */
  waterVapourGm3: number;
  heights: GasTableHeight[];
}

export interface GasTableHeight {
  /** Station height above mean sea level, whole metres (the key). */
  heightM: number;
  /** base64 float32 ln(dB), row-major [frequency][elevation]. */
  lnAttenuationDb: string;
}

/** A decoded table: float arrays instead of base64. */
export interface GasTable {
  frequencyHz: Float64Array;
  /** ln(frequencyHz), the interpolation abscissa. */
  lnFrequency: Float64Array;
  elevationDeg: Float64Array;
  /** key `${profileId}|${heightM}` -> values [frequency][elevation]. */
  values: Map<string, Float32Array>;
  profiles: { id: string; waterVapourGm3: number; heightsM: number[] }[];
  minFrequencyHz: number;
  maxFrequencyHz: number;
  minElevationDeg: number;
  maxElevationDeg: number;
}

function decodeBase64Float32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  // Copy so the Float32Array is aligned and independent of the Uint8Array's buffer.
  return new Float32Array(bytes.buffer.slice(0));
}

/** Encode float32 values for the file (little-endian on every platform the app and generator run on). */
export function encodeFloat32Base64(values: ArrayLike<number>): string {
  const f = Float32Array.from(values as ArrayLike<number>);
  const bytes = new Uint8Array(f.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function decodeGasTable(file: GasTableFile): GasTable {
  if (file.format !== 'signalrange-gas-attenuation-table' || file.formatVersion !== 1) {
    throw new Error(`unsupported gas attenuation table format ${String(file.format)} v${String(file.formatVersion)}`);
  }
  const nf = file.axes.frequencyHz.length;
  const ne = file.axes.elevationDeg.length;
  const values = new Map<string, Float32Array>();
  const profiles: GasTable['profiles'] = [];
  for (const p of file.profiles) {
    for (const h of p.heights) {
      const v = decodeBase64Float32(h.lnAttenuationDb);
      if (v.length !== nf * ne) {
        throw new Error(`gas table ${p.id} height ${h.heightM} m has ${v.length} values, expected ${nf * ne}`);
      }
      values.set(`${p.id}|${h.heightM}`, v);
    }
    profiles.push({ id: p.id, waterVapourGm3: p.waterVapourGm3, heightsM: p.heights.map((h) => h.heightM) });
  }
  const frequencyHz = Float64Array.from(file.axes.frequencyHz);
  const elevationDeg = Float64Array.from(file.axes.elevationDeg);
  return {
    frequencyHz,
    lnFrequency: frequencyHz.map(Math.log),
    elevationDeg,
    values,
    profiles,
    minFrequencyHz: frequencyHz[0],
    maxFrequencyHz: frequencyHz[nf - 1],
    minElevationDeg: elevationDeg[0],
    maxElevationDeg: elevationDeg[ne - 1],
  };
}

/** Index i of the interval [x[i], x[i+1]] holding v (v within the axis). */
function intervalIndex(x: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = x.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (x[mid] > v) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return lo;
}

/** First knot of the 4-point stencil for interval i. */
function stencilStart(i: number, n: number): number {
  return Math.min(Math.max(i - 1, 0), n - 4);
}

/** Lagrange weights for the 4 knots x[s..s+3] at v, written to w. */
function lagrangeWeights(x: ArrayLike<number>, s: number, v: number, w: Float64Array): void {
  for (let i = 0; i < 4; i++) {
    let t = 1;
    for (let j = 0; j < 4; j++) {
      if (j !== i) {
        t *= (v - x[s + j]) / (x[s + i] - x[s + j]);
      }
    }
    w[i] = t;
  }
}

const wf = new Float64Array(4);
const we = new Float64Array(4);

/**
 * ln(attenuation dB) at (frequencyHz, elevationDeg) from the table of one (profile, height), no range checks beyond
 * the axis ends (callers check). Exposed so the generator measures the same arithmetic the app runs.
 */
export function interpolateLnAttenuation(table: GasTable, values: Float32Array, frequencyHz: number, elevationDeg: number): number {
  const ne = table.elevationDeg.length;
  const lf = Math.log(frequencyHz);
  const fi = intervalIndex(table.lnFrequency, lf);
  const fs = stencilStart(fi, table.lnFrequency.length);
  const ei = intervalIndex(table.elevationDeg, elevationDeg);
  const es = stencilStart(ei, ne);
  lagrangeWeights(table.lnFrequency, fs, lf, wf);
  lagrangeWeights(table.elevationDeg, es, elevationDeg, we);
  let sum = 0;
  for (let a = 0; a < 4; a++) {
    const row = (fs + a) * ne + es;
    sum += wf[a] * (we[0] * values[row] + we[1] * values[row + 1] + we[2] * values[row + 2] + we[3] * values[row + 3]);
  }
  return sum;
}

/**
 * The elevation profile at one frequency: ln A at every elevation knot, interpolated along frequency only. A caller
 * that asks for many elevations at one carrier frequency (every call site, several times a frame) reuses it.
 */
export function frequencySlice(table: GasTable, values: Float32Array, frequencyHz: number): Float64Array {
  const ne = table.elevationDeg.length;
  const lf = Math.log(frequencyHz);
  const fs = stencilStart(intervalIndex(table.lnFrequency, lf), table.lnFrequency.length);
  lagrangeWeights(table.lnFrequency, fs, lf, wf);
  const out = new Float64Array(ne);
  for (let e = 0; e < ne; e++) {
    out[e] = wf[0] * values[fs * ne + e] + wf[1] * values[(fs + 1) * ne + e] + wf[2] * values[(fs + 2) * ne + e] + wf[3] * values[(fs + 3) * ne + e];
  }
  return out;
}

/** ln A at one elevation from a `frequencySlice`. */
export function sliceAtElevation(table: GasTable, slice: Float64Array, elevationDeg: number): number {
  const es = stencilStart(intervalIndex(table.elevationDeg, elevationDeg), table.elevationDeg.length);
  lagrangeWeights(table.elevationDeg, es, elevationDeg, we);
  return we[0] * slice[es] + we[1] * slice[es + 1] + we[2] * slice[es + 2] + we[3] * slice[es + 3];
}
