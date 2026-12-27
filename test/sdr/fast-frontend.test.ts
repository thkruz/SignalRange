/**
 * The receivers' fast path (fast-frontend.ts and the decimated composite in sim-scene.ts) against the long way (rftk's own
 * front end loop and every sample of every station): same spectrum, levels and signal-to-noise within 0.2 dB. The noise is
 * a different draw of the same noise, so powers are compared over bands and several blocks, not byte by byte. The scene
 * before the front end has no such draw and is compared after FM demodulation: the difference is 40 dB or more under the
 * peak deviation over the whole composite, and 55 dB or more under it in the audio.
 */
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import type { VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { SimulatedHackrfSource } from '@app/sdr/engine/sim/simulated-hackrf';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { describe, expect, it } from 'vitest';

const RATE = 4_000_000;
const N = 4096;
const BLOCKS = 8;
const CARRIER = 100_000_000;
const tone = Float32Array.from({ length: 48_000 * 2 }, (_v, i) => 0.7 * Math.sin((2 * Math.PI * 700 * i) / 48_000));
const tracks = buildProgrammeTracks({ samples: tone, audioRateHz: 48_000 }, BULLETIN_PERIOD_S);

function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j |= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos((-2 * Math.PI * k) / len);
        const s = Math.sin((-2 * Math.PI * k) / len);
        const a = i + k;
        const b = a + len / 2;
        const tr = (re[b] as number) * c - (im[b] as number) * s;
        const ti = (re[b] as number) * s + (im[b] as number) * c;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
      }
    }
  }
}

/** Mean power per bin (Hann window), bin 0 at -RATE/2. */
function spectrum(scene: readonly VirtualTransmitter[], centre: number, ambient: boolean, exact: boolean): Float64Array {
  const src = new SimulatedHackrfSource({ centerFrequencyHz: centre, sampleRateHz: RATE, seed: 3, scene, tracks, ambient, exact, now: () => 0 });
  const power = new Float64Array(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let b = 0; b < BLOCKS; b++) {
    const bytes = src.renderBlock().data as Int8Array;
    for (let at = 0; at + N <= bytes.length / 2; at += N) {
      for (let i = 0; i < N; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
        re[i] = (w * (bytes[2 * (at + i)] as number)) / 128;
        im[i] = (w * (bytes[2 * (at + i) + 1] as number)) / 128;
      }
      fft(re, im);
      for (let i = 0; i < N; i++) {
        const k = (i + N / 2) % N;
        power[k] = (power[k] as number) + (re[i] as number) ** 2 + (im[i] as number) ** 2;
      }
    }
  }

  return power;
}

const bandDb = (p: Float64Array, loHz: number, hiHz: number): number => {
  let sum = 0;
  for (let k = Math.round((loHz / RATE + 0.5) * N); k < Math.round((hiHz / RATE + 0.5) * N); k++) sum += p[k] as number;

  return 10 * Math.log10(sum);
};

/** Largest difference over bands `widthHz` wide across the receiver's usable span. */
function worstDb(a: Float64Array, b: Float64Array, widthHz: number): number {
  let worst = 0;
  for (let lo = -1_600_000; lo + widthHz <= 1_600_000; lo += widthHz) {
    worst = Math.max(worst, Math.abs(bandDb(a, lo, lo + widthHz) - bandDb(b, lo, lo + widthHz)));
  }

  return worst;
}

describe('the wideband receiver computed the fast way', () => {
  it('matches a bare carrier: level, noise floor and signal to noise', () => {
    const scene: readonly VirtualTransmitter[] = [{ id: 'ref', kind: 'carrier', frequencyHz: CARRIER, levelDbm: -60, deviationHz: 0, programmeOffsetS: 0 }];
    const [fast, exact] = [false, true].map((e) => spectrum(scene, CARRIER - 500_000, false, e)) as [Float64Array, Float64Array];
    const carrier = (p: Float64Array): number => bandDb(p, 495_000, 510_000);
    const floor = (p: Float64Array): number => bandDb(p, -1_000_000, -500_000);
    expect(Math.abs(carrier(fast) - carrier(exact))).toBeLessThan(0.2);
    expect(Math.abs(floor(fast) - floor(exact))).toBeLessThan(0.2);
    expect(Math.abs(carrier(fast) - floor(fast) - (carrier(exact) - floor(exact)))).toBeLessThan(0.2);
    expect(worstDb(fast, exact, 100_000)).toBeLessThan(0.2);
  }, 60_000);

  for (const mhz of [98, 100.1]) {
    it(`matches the city scene's spectrum around ${mhz} MHz`, () => {
      const [fast, exact] = [false, true].map((e) => spectrum(SANDBOX_SCENE, mhz * 1e6, true, e)) as [Float64Array, Float64Array];
      expect(Math.abs(bandDb(fast, -1_600_000, 1_600_000) - bandDb(exact, -1_600_000, 1_600_000))).toBeLessThan(0.2);
      expect(worstDb(fast, exact, 100_000)).toBeLessThan(0.2);
    }, 60_000);
  }
});

describe('the narrowband receiver computed the fast way', () => {
  const rate = 2_000_000;
  const source = (centreHz: number, exact: boolean, ambient: boolean): SimulatedRtlsdrSource =>
    new SimulatedRtlsdrSource({ centerFrequencyHz: centreHz, sampleRateHz: rate, seed: 3, scene: SANDBOX_SCENE, tracks, ambient, exact, now: () => 0 });

  /** Mean power in 100 kHz bands across the passband, and the share of bytes on the converter's rails. */
  const measure = (centreHz: number, exact: boolean): { bands: number[]; rails: number } => {
    const src = source(centreHz, exact, true);
    const power = new Float64Array(N);
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    let rails = 0;
    for (let b = 0; b < BLOCKS; b++) {
      const bytes = src.renderBlock().data as Uint8Array;
      rails += src.lastRailBytes / bytes.length / BLOCKS;
      for (let at = 0; at + N <= bytes.length / 2; at += N) {
        for (let i = 0; i < N; i++) {
          const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
          re[i] = (w * ((bytes[2 * (at + i)] as number) - 127.5)) / 128;
          im[i] = (w * ((bytes[2 * (at + i) + 1] as number) - 127.5)) / 128;
        }
        fft(re, im);
        for (let i = 0; i < N; i++) {
          const k = (i + N / 2) % N;
          power[k] = (power[k] as number) + (re[i] as number) ** 2 + (im[i] as number) ** 2;
        }
      }
    }
    const bands: number[] = [];
    for (let lo = -900_000; lo < 900_000; lo += 100_000) {
      let sum = 0;
      for (let k = Math.round((lo / rate + 0.5) * N); k < Math.round(((lo + 100_000) / rate + 0.5) * N); k++) sum += power[k] as number;
      bands.push(10 * Math.log10(sum));
    }

    return { bands, rails };
  };

  for (const mhz of [97.5, 100.1]) {
    it(`matches the city scene's spectrum and clipping around ${mhz} MHz`, () => {
      const fast = measure(mhz * 1e6, false);
      const exact = measure(mhz * 1e6, true);
      expect(Math.max(...fast.bands.map((v, i) => Math.abs(v - (exact.bands[i] as number))))).toBeLessThan(0.2);
      expect(Math.abs(fast.rails - exact.rails)).toBeLessThan(0.01);
    }, 60_000);
  }

  it('renders the same station: the demodulated signal matches', () => {
    const [fast, exact] = [false, true].map((e) => source(97_500_000, e, false)) as [SimulatedRtlsdrSource, SimulatedRtlsdrSource];
    const n = 131_072;
    const a = new Float32Array(2 * n);
    const b = new Float32Array(2 * n);
    for (let block = 0; block < 4; block++) {
      a.fill(0);
      b.fill(0);
      fast.scene.render(a, n, block * n, 97_500_000, rate);
      exact.scene.render(b, n, block * n, 97_500_000, rate);
      // What an FM receiver gets: the frequency, averaged over `w` samples, against the peak deviation. 8 samples keep the
      // whole composite (pilot, stereo, RDS); 64 samples keep the audio
      for (const [w, limitDb] of [
        [8, -40],
        [64, -55],
      ] as const) {
        let error = 0;
        let count = 0;
        for (let j = 0; j + w < n; j += w) {
          const step = (z: Float32Array): number => {
            const re = z[2 * j] as number;
            const im = z[2 * j + 1] as number;
            const re1 = z[2 * (j + w)] as number;
            const im1 = z[2 * (j + w) + 1] as number;

            return Math.atan2(im1 * re - re1 * im, re1 * re + im1 * im);
          };
          // The carrier turns more than once in `w` samples, so the difference is wrapped back into half a turn
          const d = step(a) - step(b);
          const hz = ((d - 2 * Math.PI * Math.round(d / (2 * Math.PI))) * rate) / (w * 2 * Math.PI);
          error += hz * hz;
          count++;
        }
        expect(20 * Math.log10(Math.sqrt(error / count) / 75_000)).toBeLessThan(limitDb);
      }
    }
  }, 60_000);
});
