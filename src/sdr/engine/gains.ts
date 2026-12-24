/**
 * The two receive gains of the HackRF this software lets the operator change, and the one place that turns any
 * requested value into a legal one. Receive only. The RF amplifier and antenna port power are not gains here: they
 * have no value, no parameter and no message, and stay off.
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */

/** LNA (IF) gain: 0 to 40 dB in 8 dB steps. */
export const LNA_GAIN = { min: 0, max: 40, step: 8 } as const;
/** VGA (baseband) gain: 0 to 62 dB in 2 dB steps. */
export const VGA_GAIN = { min: 0, max: 62, step: 2 } as const;

export interface ReceiveGains {
  lnaDb: number;
  vgaDb: number;
}

export const DEFAULT_RECEIVE_GAINS: ReceiveGains = { lnaDb: 16, vgaDb: 16 };

/**
 * Clamps `value` into the range and rounds it to the nearest step (halves round up). A value that is not a finite
 * number (NaN, text, null, an object) gives `fallback`, itself snapped. Infinity clamps like any huge number.
 */
export function snapGain(value: unknown, r: { min: number; max: number; step: number }, fallback: number): number {
  let v = typeof value === 'number' ? value : Number.NaN;
  if (Number.isNaN(v)) {
    if (!Number.isFinite(fallback)) {
      return r.min;
    }
    v = fallback;
  }
  v = Math.min(r.max, Math.max(r.min, v));
  const snapped = Math.round(v / r.step) * r.step;

  return Math.min(r.max, Math.max(r.min, snapped));
}

/** Any requested pair as a legal pair. A missing or unusable half keeps `current`. */
export function snapGains(want: { lnaDb?: unknown; vgaDb?: unknown } | null | undefined, current: ReceiveGains = DEFAULT_RECEIVE_GAINS): ReceiveGains {
  return {
    lnaDb: snapGain(want?.lnaDb, LNA_GAIN, current.lnaDb),
    vgaDb: snapGain(want?.vgaDb, VGA_GAIN, current.vgaDb),
  };
}
