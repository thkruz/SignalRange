/**
 * @file Objective quality of recovered audio against a reference: best lag,
 * best gain, then SINAD-style signal-to-(noise + distortion) ratio and
 * correlation. Pure TypeScript.
 */

import { linearPowerToDb } from '@app/utils/rftk-db';

export interface AudioQuality {
  /** 10 log10(|g r|^2 / |y - g r|^2) with the least-squares gain g, dB. */
  sinadDb: number;
  /** Normalised correlation between reference and test at the best lag. */
  correlation: number;
  /** Lag (test minus reference) that maximised correlation, samples. */
  lagSamples: number;
}

function dotAtLag(ref: ArrayLike<number>, test: ArrayLike<number>, lag: number, from: number, to: number): [number, number, number] {
  let rr = 0;
  let yy = 0;
  let ry = 0;
  for (let i = from; i < to; i++) {
    const j = i + lag;
    if (j < 0 || j >= test.length) {
      continue;
    }
    const r = ref[i];
    const y = test[j];
    rr += r * r;
    yy += y * y;
    ry += r * y;
  }

  return [rr, yy, ry];
}

/**
 * Compares `test` with `ref`. `expectedLag` is the known pipeline delay; the
 * search covers +-`searchSamples` around it. `skipStart` drops filter warm-up.
 */
export function measureAudioQuality(ref: ArrayLike<number>, test: ArrayLike<number>, expectedLag = 0, searchSamples = 64, skipStart = 0, length = ref.length): AudioQuality {
  const to = Math.min(ref.length, length);
  let best = { corr: -2, lag: expectedLag, rr: 0, yy: 0, ry: 0 };
  for (let lag = expectedLag - searchSamples; lag <= expectedLag + searchSamples; lag++) {
    const [rr, yy, ry] = dotAtLag(ref, test, lag, skipStart, to);
    const corr = rr > 0 && yy > 0 ? ry / Math.sqrt(rr * yy) : 0;
    if (corr > best.corr) {
      best = { corr, lag, rr, yy, ry };
    }
  }
  const g = best.rr > 0 ? best.ry / best.rr : 0;
  // |y - g r|^2 = yy - 2 g ry + g^2 rr
  const err = Math.max(1e-30, best.yy - 2 * g * best.ry + g * g * best.rr);
  const sig = g * g * best.rr;

  return { sinadDb: linearPowerToDb(Math.max(1e-30, sig) / err), correlation: best.corr, lagSamples: best.lag };
}

/** Root-mean-square level of a buffer (optionally a sub-range). */
export function rms(buf: ArrayLike<number>, from = 0, to = buf.length): number {
  let s = 0;
  for (let i = from; i < to; i++) {
    s += buf[i] * buf[i];
  }

  return Math.sqrt(s / Math.max(1, to - from));
}
