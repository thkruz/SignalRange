/**
 * @file sdr-app-tuning - helpers for the SDR application while the wideband engine is the source
 * @description Pure functions (no DOM) for the tuning step, frequency entry with units, and the signal meter
 * read-out of the wideband engine. The simulated radio keeps its own rules in sdr-math.ts.
 */

import { parseTypedFrequency } from '../sdr/sdr-math';

/** Tuning steps offered, Hz. 25 kHz / 3 is the airband 8.33 kHz channel spacing (8333.33 Hz: channels sit at whole-Hz roundings of it). */
export const TUNING_STEPS_HZ = [1, 10, 100, 1000, 5000, 6250, 25_000 / 3, 9000, 10_000, 12_500, 25_000, 100_000, 200_000, 1_000_000] as const;

/** Label of a step: "100 Hz", "6.25 kHz", "1 MHz" */
export function formatStep(hz: number): string {
  if (hz >= 1e6) return `${hz / 1e6} MHz`;
  if (hz >= 1e3) return `${Number((hz / 1e3).toFixed(2))} kHz`;

  return `${hz} Hz`;
}

/**
 * Default step when the operator has not chosen one, by band and mode (`mode` is the application's mode name):
 * - SSB (USB, LSB): 100 Hz. CW: 10 Hz.
 * - Broadcast FM, 87.5 to 108 MHz: 100 kHz.
 * - Airband AM, 118 to 137 MHz: 25 kHz (8.33 kHz channels are used in parts of Europe only; pick 8.33 kHz by hand there).
 * - AM elsewhere: 5 kHz below 30 MHz (shortwave broadcast raster), 25 kHz above.
 * - FM elsewhere (2 m, 70 cm, business band): 12.5 kHz.
 * - Anything else (packet, FT8, DMR): 1 kHz.
 */
export function defaultStepHz(tunedHz: number, mode: string): number {
  if (mode === 'CW') return 10;
  if (mode === 'USB' || mode === 'LSB') return 100;
  if (mode === 'FM') return tunedHz >= 87.5e6 && tunedHz <= 108e6 ? 100_000 : 12_500;
  if (mode === 'AM') {
    if (tunedHz >= 118e6 && tunedHz <= 137e6) return 25_000;

    return tunedHz < 30e6 ? 5000 : 25_000;
  }

  return 1000;
}

/** The step in force: the operator's choice, else the default */
export function effectiveStepHz(chosen: number | null, tunedHz: number, mode: string): number {
  return chosen ?? defaultStepHz(tunedHz, mode);
}

/**
 * One step up or down. With `snap` the frequency first goes to the step grid, so repeated steps land on channel
 * centres; without it the step is added to wherever the radio is.
 */
export function stepTune(tunedHz: number, stepHz: number, dir: 1 | -1, snap: boolean): number {
  if (!snap) {
    return Math.max(0, Math.round(tunedHz + dir * stepHz));
  }
  // The grid is whole multiples of the step, each rounded to whole Hz (25 kHz / 3 is not a whole number of Hz)
  const index = Math.round(tunedHz / stepHz);
  const from = Math.round(index * stepHz);
  const moved = from !== tunedHz && Math.sign(from - tunedHz) === dir ? from : Math.round((index + dir) * stepHz);

  return Math.max(0, moved);
}

export type FrequencyEntry = { ok: true; hz: number } | { ok: false; message: string };

const UNIT_HZ: Record<string, number> = { hz: 1, khz: 1e3, mhz: 1e6, ghz: 1e9, k: 1e3, m: 1e6, g: 1e9 };

/**
 * Frequency typed by the operator. Units Hz, kHz, MHz, GHz (or k, M, G) with a comma or a point as the decimal mark.
 * A bare number follows the game's rule (sdr-math `parseTypedFrequency`): under 3000 is MHz, under 3 000 000 kHz,
 * otherwise Hz. Out-of-range values are refused with a message naming the radio's limits.
 * @param rangeMHz limits of the radio, from its profile, in MHz
 */
export function parseFrequencyEntry(text: string, rangeMHz?: { min: number; max: number }): FrequencyEntry {
  const unit = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*(ghz|mhz|khz|hz|g|m|k)\s*$/iu.exec(text);
  let hz: number | null;
  if (unit) {
    hz = Math.round(Number(unit[1].replace(',', '.')) * UNIT_HZ[unit[2].toLowerCase()]);
    if (!Number.isFinite(hz) || hz <= 0) hz = null;
  } else {
    hz = parseTypedFrequency(text);
  }
  if (hz === null) {
    return { ok: false, message: 'Not a frequency. Type a number with a unit, for example 98.3 MHz, 7074 kHz or 1.296 GHz. A bare number under 3000 is MHz.' };
  }
  if (rangeMHz && (hz / 1e6 < rangeMHz.min || hz / 1e6 > rangeMHz.max)) {
    return { ok: false, message: `${formatHz(hz)} is outside this radio's range (${rangeMHz.min} to ${rangeMHz.max} MHz).` };
  }

  return { ok: true, hz };
}

function formatHz(hz: number): string {
  if (hz >= 1e9) return `${Number((hz / 1e9).toFixed(6))} GHz`;
  if (hz >= 1e6) return `${Number((hz / 1e6).toFixed(6))} MHz`;
  if (hz >= 1e3) return `${Number((hz / 1e3).toFixed(3))} kHz`;

  return `${hz} Hz`;
}

/** What the engine reports for the meter */
export interface EngineMeterReading {
  /** Power in the receive filter, dBFS; null while the receive channel is not running */
  powerDbfs: number | null;
  /** Noise in the same filter, dBFS: the figure the engine's squelch uses; null while the channel is not running */
  noiseDbfs: number | null;
  /** False while that figure is the engine's default (no floor measured yet): the display says "measuring" */
  noiseMeasured: boolean;
}

interface DiagLike {
  dsp: { receiver: { active?: boolean; powerDbfs?: number; noiseDbfs?: number | null; noiseMeasured?: boolean } } | null;
}

/** Read the meter values from engine diagnostics. */
export function readEngineMeter(diag: DiagLike): EngineMeterReading {
  const rx = diag.dsp?.receiver ?? null;
  const power = rx && rx.active !== false && typeof rx.powerDbfs === 'number' && Number.isFinite(rx.powerDbfs) ? rx.powerDbfs : null;
  const noise = power !== null && typeof rx?.noiseDbfs === 'number' && Number.isFinite(rx.noiseDbfs) ? rx.noiseDbfs : null;

  return { powerDbfs: power, noiseDbfs: noise, noiseMeasured: noise !== null && rx?.noiseMeasured === true };
}
