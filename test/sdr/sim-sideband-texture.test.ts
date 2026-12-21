import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { SceneRenderer, type VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { beforeAll, describe, expect, it } from 'vitest';

let tracks: ProgrammeTracks;
beforeAll(() => {
  const rate = 48_000;
  const samples = new Float32Array(rate * 3);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate);
  }
  tracks = buildProgrammeTracks({ samples, audioRateHz: rate }, BULLETIN_PERIOD_S);
}, 30_000);

/**
 * The digital-sideband look-alike must read as noise: no fixed vertical stripes (a row of the waterfall must not repeat
 * an earlier one) and no spectral lines at any display resolution.
 */
const FS = 2_048_000;
const BLOCK = 131_072;
const NB = 4096;

function renderRaw(id: string, blocks: number, blockSize: number, sidebands: boolean): Float32Array[] {
  const idx = SANDBOX_SCENE.findIndex((t) => t.id === id);
  const t = SANDBOX_SCENE[idx] as VirtualTransmitter;
  const scene = SANDBOX_SCENE.map((o, i) => (i === idx ? { ...o, levelDbm: -30, digitalSidebands: sidebands } : { ...o, frequencyHz: 300_000_000, levelDbm: -200 }));
  const r = new SceneRenderer(scene, tracks, 4242);
  const out: Float32Array[] = [];
  for (let b = 0; b < blocks; b++) {
    const x = new Float32Array(2 * blockSize);
    r.render(x, blockSize, b * blockSize, t.frequencyHz, FS);
    out.push(x);
  }

  return out;
}

/** The sideband alone: the station with the look-alike minus the same station without it. */
function render(id: string, blocks: number, blockSize = BLOCK): Float32Array[] {
  const a = renderRaw(id, blocks, blockSize, true);
  const b = renderRaw(id, blocks, blockSize, false);

  return a.map((x, i) => x.map((v, k) => v - ((b[i] as Float32Array)[k] as number)));
}

function psd(x: Float32Array, off: number): Float64Array {
  const re = new Float64Array(NB);
  const im = new Float64Array(NB);
  for (let i = 0; i < NB; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NB);
    re[i] = (x[2 * (off + i)] as number) * w;
    im[i] = (x[2 * (off + i) + 1] as number) * w;
  }
  const p = new Float64Array(NB);
  fft(re, im);
  for (let k = 0; k < NB; k++) {
    p[k] = re[k] ** 2 + im[k] ** 2;
  }

  return p;
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = i + k + len / 2;
        const xr = (re[b] as number) * wr - (im[b] as number) * wi;
        const xi = (re[b] as number) * wi + (im[b] as number) * wr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
      }
    }
  }
}

/** Per-bin dB of the sideband region of one 4096 window, upper side 135 to 195 kHz. */
function row(x: Float32Array, off: number): number[] {
  const p = psd(x, off);
  const out: number[] = [];
  for (let f = 135_000; f < 195_000; f += FS / NB) {
    out.push(10 * Math.log10((p[Math.round((f / FS) * NB)] as number) + 1e-30));
  }

  return out;
}

/** Removes the smooth shape (the tilt and level shared by every row) so only the bin-to-bin texture is compared. */
function detrend(a: number[]): number[] {
  const w = 8;

  return a.map((v, i) => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - w); k <= Math.min(a.length - 1, i + w); k++) {
      s += a[k] as number;
      c++;
    }

    return v - s / c;
  });
}

function corr(a0: number[], b0: number[]): number {
  const a = detrend(a0);
  const b = detrend(b0);
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += ((a[i] as number) - ma) * ((b[i] as number) - mb);
    saa += ((a[i] as number) - ma) ** 2;
    sbb += ((b[i] as number) - mb) ** 2;
  }

  return sab / Math.sqrt(saa * sbb);
}

describe('digital sideband texture', { timeout: 30_000 }, () => {
  it('has no row that repeats an earlier row (the old loop repeated every fourth block, correlation 0.97)', () => {
    const blocks = render('fm-99.1', 9);
    for (const w of [0, 20_480, 61_440]) {
      const rows = blocks.map((b) => row(b, w));
      const all: number[] = [];
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          all.push(Math.abs(corr(rows[i] as number[], rows[j] as number[])));
        }
      }
      expect(Math.max(...all)).toBeLessThan(0.6);
      expect(all.reduce((a, v) => a + v, 0) / all.length).toBeLessThan(0.15);
    }
  });

  it('shows no spectral line: averaged over 8 blocks no bin in the band stands out from the band mean', () => {
    const blocks = render('fm-96.9', 8);
    const acc = new Float64Array(60_000 / (FS / NB) + 1);
    for (const b of blocks) {
      for (let w = 0; w < BLOCK / NB; w++) {
        const p = psd(b, w * NB);
        for (let i = 0; i < acc.length; i++) {
          acc[i] = (acc[i] as number) + (p[Math.round(((135_000 + i * (FS / NB)) / FS) * NB)] as number);
        }
      }
    }
    const db = Array.from(acc, (v) => 10 * Math.log10(v));
    const mean = db.reduce((s, v) => s + v, 0) / db.length;
    expect(Math.max(...db) - mean).toBeLessThan(2.5);
  });

  it('gives the same samples whatever the block size', () => {
    const a = render('fm-99.1', 2, BLOCK);
    const b = render('fm-99.1', 4, BLOCK / 2);
    const whole = new Float32Array(4 * BLOCK);
    whole.set(a[0] as Float32Array, 0);
    whole.set(a[1] as Float32Array, 2 * BLOCK);
    const parts = new Float32Array(4 * BLOCK);
    b.forEach((x, i) => parts.set(x, i * x.length));
    let maxDiff = 0;
    for (let i = 0; i < whole.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs((whole[i] as number) - (parts[i] as number)));
    }
    expect(maxDiff).toBeLessThan(1e-4);
  });
});
