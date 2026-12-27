/**
 * @file radio-kinds - What each simulated receiver is and can do, as data
 * @description The engine and the controls ask this table. Pure, so the I/O worker, the page and the tests all read the
 * same facts. 'hackrf' is the simulated wideband receiver, 'rtlsdr' the simulated USB SDR. Receive only.
 */

export type RadioKind = 'hackrf' | 'rtlsdr';
export type WireFormat = 'cs8' | 'cu8';

/** R820T2 gain steps in dB (rftk RTLSDR_R820T_GAINS_DB). The control offers these plus Auto. */
export const RTL_GAIN_STEPS_DB: readonly number[] = [
  0, 0.9, 1.4, 2.7, 3.7, 7.7, 8.7, 12.5, 14.4, 15.7, 16.6, 19.7, 20.7, 22.9, 25.4, 28.0, 29.7, 32.8, 33.8, 36.4, 37.2, 38.6, 40.2, 42.1, 43.4, 43.9, 44.5, 48.0, 49.6,
];

export interface RateRange {
  minHz: number;
  maxHz: number;
}

export interface RadioCapabilities {
  kind: RadioKind;
  wireFormat: WireFormat;
  /** Valid sample rates, Hz, as ranges. */
  sampleRateRanges: readonly RateRange[];
  defaultSampleRateHz: number;
  /** Sample rates the program offers in its list. */
  sampleRateChoicesHz: readonly number[];
  tuning: RateRange;
  /** Fraction of the sample rate that is usable bandwidth. */
  usableFraction: number;
  gain: { model: 'lna-vga' } | { model: 'tuner-steps'; stepsDb: readonly number[]; canAuto: true };
}

export const RADIO_CAPABILITIES: Record<RadioKind, RadioCapabilities> = {
  hackrf: {
    kind: 'hackrf',
    wireFormat: 'cs8',
    sampleRateRanges: [{ minHz: 2_000_000, maxHz: 20_000_000 }],
    defaultSampleRateHz: 8_000_000,
    sampleRateChoicesHz: [2_000_000, 4_000_000, 8_000_000, 10_000_000, 16_000_000, 20_000_000],
    tuning: { minHz: 1_000_000, maxHz: 6_000_000_000 },
    usableFraction: 0.84,
    gain: { model: 'lna-vga' },
  },
  rtlsdr: {
    kind: 'rtlsdr',
    wireFormat: 'cu8',
    sampleRateRanges: [
      { minHz: 225_001, maxHz: 300_000 },
      { minHz: 900_001, maxHz: 3_200_000 },
    ],
    // Whole multiples of the 500 kHz channel rate: the channel receiver decimates by an integer, so 2.048 MS/s gives no audio
    defaultSampleRateHz: 2_000_000,
    sampleRateChoicesHz: [1_000_000, 1_500_000, 2_000_000, 2_500_000, 3_000_000],
    tuning: { minHz: 24_000_000, maxHz: 1_766_000_000 },
    usableFraction: 0.8,
    gain: { model: 'tuner-steps', stepsDb: RTL_GAIN_STEPS_DB, canAuto: true },
  },
};

export const capabilitiesFor = (kind: RadioKind): RadioCapabilities => RADIO_CAPABILITIES[kind];

export function sampleRateValid(kind: RadioKind, hz: number): boolean {
  return capabilitiesFor(kind).sampleRateRanges.some((r) => hz >= r.minHz && hz <= r.maxHz);
}

/** The valid rate nearest the one asked for. */
export function clampSampleRate(kind: RadioKind, hz: number): number {
  if (sampleRateValid(kind, hz)) {
    return hz;
  }
  let best = capabilitiesFor(kind).defaultSampleRateHz;
  let bestDistance = Infinity;
  for (const r of capabilitiesFor(kind).sampleRateRanges) {
    const v = Math.min(r.maxHz, Math.max(r.minHz, hz));
    if (Math.abs(v - hz) < bestDistance) {
      bestDistance = Math.abs(v - hz);
      best = v;
    }
  }

  return best;
}

export function clampTuning(kind: RadioKind, hz: number): number {
  const t = capabilitiesFor(kind).tuning;

  return Math.min(t.maxHz, Math.max(t.minHz, hz));
}

/** The gain step closest to a wanted value. */
export function nearestTunerGainDb(wantedDb: number): number {
  return RTL_GAIN_STEPS_DB.reduce((a, b) => (Math.abs(b - wantedDb) < Math.abs(a - wantedDb) ? b : a));
}

/** Unsigned 8-bit sample to a float: same rule as rftk's convertIq, (b - 127.5) / 127.5. */
export const CU8_OFFSET = 127.5;
export const CU8_SCALE = 1 / 127.5;
export const CS8_SCALE = 1 / 128;

/** Writes `out[i]` for every byte of `bytes` as a full-scale float, whichever wire format the radio uses. */
export function convertToFloat(format: WireFormat, bytes: Uint8Array, out: Float32Array): void {
  const n = bytes.length;
  if (format === 'cu8') {
    for (let i = 0; i < n; i++) {
      out[i] = (bytes[i] - CU8_OFFSET) * CU8_SCALE;
    }

    return;
  }
  const src = new Int8Array(bytes.buffer, bytes.byteOffset, n);
  for (let i = 0; i < n; i++) {
    out[i] = src[i] * CS8_SCALE;
  }
}

/**
 * Starting tuner gain for the USB SDR, dB (a table step). Not 'auto': with an antenna near broadcast FM the tuner's own
 * gain control drove 32 % of samples to full scale on a KerberosSDR (the native tools clip the same way), while a
 * lower step stays clean. Not 19.7 either: on a V3 with a quarter-wave antenna a strong local station reached full
 * scale at that step (bench check, 2026-12-18), and the simulated radio's strongest local does the same. The user can
 * still choose a higher step or Auto.
 */
export const RTLSDR_DEFAULT_TUNER_GAIN_DB = 8.7;
