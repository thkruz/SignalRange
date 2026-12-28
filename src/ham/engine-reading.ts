/**
 * @file engine-reading - What the receive engine measures, for the station model and the objectives
 * @description A mission that states a radio scene (`settings.hamSimulatedRadio.scene`) is received by the wideband engine. The SDR
 * program registers its engine here; the station's reception then takes SNR and squelch from these readings instead of its
 * own link arithmetic. Tests register a source of their own, so they need neither workers nor a clock.
 */

export interface EngineReading {
  /** Which receiver model is running */
  radio?: 'rtlsdr' | 'hackrf';
  /** Wideband receiver only: LNA gain in use, dB (gainDb is then null) */
  lnaDb?: number;
  /** Wideband receiver only: VGA gain in use, dB */
  vgaDb?: number;
  sampleRateHz?: number;
  /** Tuned frequency, Hz */
  tunedHz: number;
  /** Tuner gain in use, dB; null while the tuner sets its own */
  gainDb: number | null;
  /** Power in the receive filter, dBFS; null before the first measurement */
  levelDbfs: number | null;
  /** Noise in the receive filter, dBFS; null until the engine has measured its band */
  noiseDbfs: number | null;
  /** Signal over noise in the receive filter, dB, with the noise taken out of the level; null until both are measured */
  snrDb: number | null;
  /** Share of raw samples at the converter's limits, 0 to 1 */
  fullScaleFraction: number;
  overloaded: boolean;
  /** The channel is being demodulated */
  demodulated: boolean;
  /** Live speaker state when a browser audio device is present. */
  audioOn?: boolean;
  squelchOpen: boolean;
}

/** Null while the receiver is stopped */
export type EngineReadingSource = (receiverId: string) => EngineReading | null;

/** More raw samples than this at the converter's limits is an overload */
export const OVERLOAD_THRESHOLD = 0.001;

/** Lowest SNR reported: a channel level at or under the noise figure holds no measurable signal */
const MIN_SNR_DB = -20;

let source_: EngineReadingSource | null = null;

export function setEngineReadingSource(s: EngineReadingSource | null): void {
  source_ = s;
}

/** The receiver the SDR program is showing now. The laptop screen on the bench shows the same one */
let programReceiver_: string | null = null;

export function setProgramReceiver(receiverId: string | null): void {
  programReceiver_ = receiverId;
}

export function programReceiver(): string | null {
  return programReceiver_;
}

export function engineReading(receiverId: string): EngineReading | null {
  return source_?.(receiverId) ?? null;
}

/** SNR from a level that holds signal and noise together */
export function snrFromLevels(levelDbfs: number, noiseDbfs: number): number {
  const ratio = 10 ** ((levelDbfs - noiseDbfs) / 10) - 1;

  return ratio > 0 ? Math.max(MIN_SNR_DB, 10 * Math.log10(ratio)) : MIN_SNR_DB;
}

/** The part of the engine's channel report a reading is made of */
export interface EngineChannel {
  active: boolean;
  powerDbfs: number;
  noiseDbfs: number | null;
  noiseMeasured: boolean;
  squelchOpen: boolean;
}

export function readingFromChannel(o: { tunedHz: number; gainDb: number | null; channel: EngineChannel | null; fullScaleFraction: number | null }): EngineReading {
  const c = o.channel?.active ? o.channel : null;
  const levelDbfs = c && Number.isFinite(c.powerDbfs) ? c.powerDbfs : null;
  const noiseDbfs = c?.noiseMeasured && c.noiseDbfs !== null && Number.isFinite(c.noiseDbfs) ? c.noiseDbfs : null;
  const fullScaleFraction = o.fullScaleFraction ?? 0;

  return {
    tunedHz: o.tunedHz,
    gainDb: o.gainDb,
    levelDbfs,
    noiseDbfs,
    snrDb: levelDbfs !== null && noiseDbfs !== null ? snrFromLevels(levelDbfs, noiseDbfs) : null,
    fullScaleFraction,
    overloaded: fullScaleFraction > OVERLOAD_THRESHOLD,
    demodulated: c !== null,
    squelchOpen: c?.squelchOpen ?? false,
  };
}
