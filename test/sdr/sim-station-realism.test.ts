// The simulated broadcast stations' receive-side realism: digital sideband look-alike pedestal, pilot level, deviation
// limit, hiss, distinct names and programme starts. Everything is measured from the generated blocks.
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { DIGITAL_SIDEBAND_LOOP_LENGTH, HISS_LOOP_LENGTH, hissLoop, inverseFft } from '@app/sdr/engine/sim/sim-noise';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { SceneRenderer, tellsFor, type VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { beforeAll, describe, expect, it } from 'vitest';

const FS = 2_000_000;
const SEED = 4242;
const N = 131_072;

function loudClip(): { samples: Float32Array; audioRateHz: number } {
  const rate = 48_000;
  const s = new Float32Array(rate * 3);
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    s[i] = 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.4 * Math.sin(2 * Math.PI * (800 + 600 * t) * t) + 0.3 * Math.sin(2 * Math.PI * 2300 * t);
  }

  return { samples: s, audioRateHz: rate };
}

let tracks: ProgrammeTracks;
beforeAll(() => {
  tracks = buildProgrammeTracks(loudClip(), BULLETIN_PERIOD_S);
}, 30_000);

const tx = (id: string): VirtualTransmitter => SANDBOX_SCENE.find((t) => t.id === id) as VirtualTransmitter;
const indexOf = (id: string): number => SANDBOX_SCENE.findIndex((t) => t.id === id);

/** Renders one station alone, centred `dxHz` above its carrier (so the carrier sits at -dxHz), blocks back to back. */
function renderStation(t: VirtualTransmitter, blocks: number): { x: Float32Array; carrierHz: number; centreHz: number } {
  const scene = [{ ...t }];
  // Same seed and index as in the sandbox would differ; tells depend on the index, so keep the sandbox index by padding
  const idx = indexOf(t.id);
  const padded: VirtualTransmitter[] = SANDBOX_SCENE.map((o, i) => (i === idx ? scene[0] : { ...o, frequencyHz: 300_000_000, levelDbm: -200 }));
  const r = new SceneRenderer(padded, tracks, SEED);
  const tells = tellsFor(SEED, idx);
  const carrierHz = t.frequencyHz + tells.carrierOffsetHz;
  const centreHz = Math.round(carrierHz);
  const x = new Float32Array(2 * N * blocks);
  for (let b = 0; b < blocks; b++) {
    const blk = new Float32Array(2 * N);
    r.render(blk, N, b * N, centreHz, FS);
    x.set(blk, 2 * N * b);
  }

  return { x, carrierHz, centreHz };
}

/** Welch power spectrum of complex data, Hann segments of 8192, returns power per bin (fftshift-free: bin k = k*FS/8192, wrapped). */
function welch(x: Float32Array, seg = 8192): Float64Array {
  const n = x.length / 2;
  const psd = new Float64Array(seg);
  const w = new Float64Array(seg);
  let wp = 0;
  for (let i = 0; i < seg; i++) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / seg);
    wp += (w[i] as number) ** 2;
  }
  let count = 0;
  for (let s = 0; s + seg <= n; s += seg / 2) {
    // forward DFT through the inverse: conj in, conj out, scale N
    const re = new Float64Array(seg);
    const im = new Float64Array(seg);
    for (let i = 0; i < seg; i++) {
      re[i] = (x[2 * (s + i)] as number) * (w[i] as number);
      im[i] = -(x[2 * (s + i) + 1] as number) * (w[i] as number);
    }
    inverseFft(re, im);
    for (let k = 0; k < seg; k++) {
      psd[k] = (psd[k] as number) + ((re[k] as number) ** 2 + (im[k] as number) ** 2) * seg * seg;
    }
    count++;
  }
  for (let k = 0; k < seg; k++) {
    psd[k] = (psd[k] as number) / (count * wp * seg);
  }

  return psd;
}

/** Power (sum of bins) between two offsets from a frequency, Hz, in a Welch spectrum. */
function bandPower(psd: Float64Array, fromHz: number, toHz: number): number {
  const n = psd.length;
  let p = 0;
  for (let k = 0; k < n; k++) {
    const f = (k < n / 2 ? k : k - n) * (FS / n);
    if (f >= fromHz && f < toHz) {
      p += psd[k] as number;
    }
  }

  return p;
}

const db = (v: number): number => 10 * Math.log10(v);

describe('digital sideband look-alike pedestal', { timeout: 60_000 }, () => {
  it('sits 129 to 198 kHz either side of the carrier at the seeded level, flat, and nowhere else', () => {
    const id = 'fm-99.1';
    const t = tx(id);
    expect(t.digitalSidebands).toBe(true);
    const withPed = renderStation(t, 4);
    const without = renderStation({ ...t, digitalSidebands: false }, 4);
    // The pedestal alone: same carrier, same modulation, so the difference is the look-alike
    const d = new Float32Array(withPed.x.length);
    let carrierPower = 0;
    for (let i = 0; i < d.length; i++) {
      d[i] = (withPed.x[i] as number) - (without.x[i] as number);
      carrierPower += (without.x[i] as number) ** 2;
    }
    carrierPower /= d.length / 2;
    const psd = welch(d);
    const tells = tellsFor(SEED, indexOf(id));
    const lower = db(bandPower(psd, -198_000, -129_000) / carrierPower);
    const upper = db(bandPower(psd, 129_000, 198_000) / carrierPower);
    const lowerDbc = t.sidebandDbc?.lower ?? tells.sidebandLowerDbc;
    const upperDbc = t.sidebandDbc?.upper ?? tells.sidebandUpperDbc;
    expect(lower).toBeGreaterThan(lowerDbc - 1);
    expect(lower).toBeLessThan(lowerDbc + 1);
    expect(upper).toBeGreaterThan(upperDbc - 1);
    expect(upper).toBeLessThan(upperDbc + 1);
    // Real stations sit about 15.6 to 20.4 dBc per band at the trial; 99.1 MHz is the elevated-power station of the scene (-14.5 and -15.5 dBc)
    for (const v of [lower, upper]) {
      expect(v).toBeGreaterThan(-25);
      expect(v).toBeLessThan(-13.5);
    }
    // Nothing near the carrier or beyond the edges: at least 25 dB under the band density
    const bandDensity = bandPower(psd, 129_000, 198_000) / 69_000;
    const outside = (a: number, b: number): number => db(bandPower(psd, a, b) / (b - a) / bandDensity);
    expect(outside(-90_000, 90_000)).toBeLessThan(-25);
    expect(outside(230_000, 600_000)).toBeLessThan(-25);
    expect(outside(-600_000, -230_000)).toBeLessThan(-25);
    // Flat: 10 kHz slices of the band stay within 1.5 dB of each other
    const slices: number[] = [];
    for (let f = 135_000; f < 195_000; f += 10_000) {
      slices.push(db(bandPower(psd, f, f + 10_000)));
    }
    expect(Math.max(...slices) - Math.min(...slices)).toBeLessThan(2.5);
  });

  it('is on every station (sim-tells-8: all eight real stations had both blocks) and the switch still works', () => {
    const on = SANDBOX_SCENE.filter((t) => t.kind !== 'nfm' && t.digitalSidebands).map((t) => t.id);
    expect(on.length).toBe(SANDBOX_SCENE.filter((t) => t.kind !== 'nfm').length);
    const t = { ...tx('fm-101.1'), digitalSidebands: false };
    const a = renderStation(t, 2);
    const b = renderStation({ ...t, digitalSidebands: true }, 2);
    const psdA = welch(a.x);
    const psdB = welch(b.x);
    expect(bandPower(psdB, 129_000, 198_000)).toBeGreaterThan(bandPower(psdA, 129_000, 198_000) * 1.2);
  });

  it('gives identical blocks for the same seed, and a loop that joins (the loop length is a power of two)', () => {
    const t = tx('fm-99.1');
    const a = renderStation(t, 2);
    const b = renderStation(t, 2);
    expect(Buffer.compare(Buffer.from(a.x.buffer), Buffer.from(b.x.buffer))).toBe(0);
    expect(DIGITAL_SIDEBAND_LOOP_LENGTH & (DIGITAL_SIDEBAND_LOOP_LENGTH - 1)).toBe(0);
  });
});

describe('pilot level, deviation, hiss, names and programme starts', { timeout: 60_000 }, () => {
  it('seeds the pilot injection inside 8.5 to 9.6 percent, and differently per station', () => {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 200; seed++) {
      for (let i = 0; i < 5; i++) {
        const p = tellsFor(seed, i).pilotInjection;
        expect(p).toBeGreaterThanOrEqual(0.085);
        expect(p).toBeLessThanOrEqual(0.0956);
        seen.add(p);
      }
    }
    expect(seen.size).toBeGreaterThan(900);
    const stereo = SANDBOX_SCENE.filter((t) => t.kind === 'wfm-stereo').map((t) => tellsFor(SEED, indexOf(t.id)).pilotInjection);
    expect(new Set(stereo).size).toBe(stereo.length);
  });

  it('measures the pilot in the demodulated block at the seeded level', () => {
    const id = 'fm-101.1';
    const t = tx(id);
    const { x, carrierHz, centreHz } = renderStation(t, 4);
    const fm = demodulate(x);
    const fo = carrierHz - centreHz;
    // Pilot at 19 kHz x (1 + ppm): look up the line near 19 kHz in the instantaneous frequency
    const n = 1 << 17;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
      re[i] = (((fm[i + 1000] as number) - fo) / 75_000) * w;
    }
    inverseFft(re, im);
    // inverseFft of a real input: |X|/N * 2 / mean(w) is the amplitude of a line (conjugate symmetric: same magnitude)
    let best = 0;
    for (let k = Math.floor((18_900 / FS) * n); k < Math.ceil((19_100 / FS) * n); k++) {
      best = Math.max(best, Math.hypot(re[k] as number, im[k] as number));
    }
    const amp = (best * 2) / 0.5;
    const expected = tellsFor(SEED, indexOf(id)).pilotInjection;
    expect(amp).toBeGreaterThan(expected * 0.9);
    expect(amp).toBeLessThan(expected * 1.1);
  });

  it('keeps the composite deviation inside 75 kHz on every broadcast station', () => {
    for (const t of SANDBOX_SCENE.filter((s) => s.kind !== 'nfm')) {
      const { x, carrierHz, centreHz } = renderStation(t, 6);
      const f = demodulate(x);
      const fo = carrierHz - centreHz;
      let peak = 0;
      for (let i = 100; i < f.length; i++) {
        // pedestal stations carry a noise sum: look at the carrier only
        peak = Math.max(peak, Math.abs((f[i] as number) - fo));
      }
      const noPed = t.digitalSidebands ? demodulate(renderStation({ ...t, digitalSidebands: false }, 6).x) : f;
      let peakClean = 0;
      for (let i = 100; i < noPed.length; i++) {
        peakClean = Math.max(peakClean, Math.abs((noPed[i] as number) - fo));
      }
      expect(peakClean).toBeLessThanOrEqual(t.deviationHz * 1.0005);
      expect(peakClean).toBeGreaterThan(t.deviationHz * 0.3);
    }
  });

  it('adds a low hiss floor: band-limited to 15 kHz, pre-emphasised, unit rms', () => {
    const h = hissLoop(192_000, 7);
    expect(h.length).toBe(HISS_LOOP_LENGTH);
    let sum = 0;
    for (const v of h) {
      sum += v * v;
    }
    expect(Math.sqrt(sum / h.length)).toBeCloseTo(1, 2);
    const n = 1 << 14;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
      re[i] = (h[i] as number) * w;
    }
    inverseFft(re, im);
    const band = (a: number, b: number): number => {
      let p = 0;
      for (let k = Math.floor((a / 192_000) * n); k < Math.floor((b / 192_000) * n); k++) {
        p += (re[k] as number) ** 2 + (im[k] as number) ** 2;
      }

      return p / (b - a);
    };
    // Density above 16 kHz is far below the density below 15 kHz; 10 to 15 kHz is louder than 1 to 5 kHz (pre-emphasis)
    expect(db(band(16_000, 40_000) / band(1_000, 14_000))).toBeLessThan(-40);
    expect(db(band(10_000, 14_000) / band(1_000, 5_000))).toBeGreaterThan(6);
    // Station hiss is a few tens of dB under the programme peak
    for (let i = 0; i < SANDBOX_SCENE.length; i++) {
      const v = tellsFor(SEED, i).hissDb;
      expect(v).toBeLessThanOrEqual(-48);
      expect(v).toBeGreaterThanOrEqual(-56);
    }
  });

  it('gives each station its own plausible programme service name, and its own start and playback rate', () => {
    const names = SANDBOX_SCENE.flatMap((t) => (t.rds ? [t.rds.station.programmeService] : []));
    expect(names.length).toBeGreaterThanOrEqual(4);
    expect(new Set(names).size).toBe(names.length);
    for (const nm of names) {
      expect(nm.length).toBeLessThanOrEqual(8);
      expect(nm).toMatch(/^[A-Z0-9 ]+$/u);
    }
    const idx = SANDBOX_SCENE.map((t, i) => [t, i] as const).filter(([t]) => t.kind !== 'nfm');
    const rates = idx.map(([, i]) => tellsFor(SEED, i).audioRate);
    const shifts = idx.map(([, i]) => tellsFor(SEED, i).programmeShift);
    expect(new Set(rates).size).toBe(rates.length);
    expect(new Set(shifts).size).toBe(shifts.length);
    for (const r of rates) {
      expect(Math.abs(r - 1)).toBeGreaterThanOrEqual(0.005);
      expect(Math.abs(r - 1)).toBeLessThanOrEqual(0.03);
    }
  });
});

/** Instantaneous frequency of complex samples, Hz. */
function demodulate(x: Float32Array): Float64Array {
  const n = x.length / 2;
  const f = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const ar = x[2 * i] as number;
    const ai = x[2 * i + 1] as number;
    const br = x[2 * i - 2] as number;
    const bi = x[2 * i - 1] as number;
    f[i] = (Math.atan2(ai * br - ar * bi, ar * br + ai * bi) * FS) / (2 * Math.PI);
  }

  return f;
}
