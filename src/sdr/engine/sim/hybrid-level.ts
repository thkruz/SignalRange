/**
 * Level of simulated stations added to a real (or simulated) RTL-SDR's stream, "hybrid" mode.
 *
 * A station is specified in dBm at the antenna port, exactly as in the fully simulated radio (sim-scene.ts renders
 * amplitude 1.0 as SCENE_FULL_SCALE_DBM). Its digital level follows the tuner gain the way a real station does:
 *
 *   dBFS = dBm - fullScaleDbm(gain step, centre) + HYBRID_CALIBRATION_OFFSET_DB
 *
 * with `fullScaleDbm` from rftk rx-frontend for the Blog V3, using the same relative gain calibration the simulated V3
 * uses (steps measured on a real 89.7 MHz station). Noise, the centre spike and the 8-bit quantiser are NOT added here:
 * the real radio already supplies them. The mixed stream is only saturated to the 8-bit range (dsp-core).
 */
import { fullScaleDbm, RTLSDR_BLOG_V3, RTLSDR_V3_FM897_RELATIVE_CALIBRATION } from '@rftk/rx-frontend';
import { SCENE_FULL_SCALE_DBM } from './sim-scene';

/**
 * PROVISIONAL absolute calibration of simulated stations against the real radio, dB, added to the computed dBFS.
 * Zero means "the profile's assumed anchor". The absolute calibration against a signal generator has not been done:
 * when it has, replace this one number (and nothing else) with the measured offset and set
 * `HYBRID_LEVEL_CALIBRATED` to true.
 */
export const HYBRID_CALIBRATION_OFFSET_DB = 0;
/** False until HYBRID_CALIBRATION_OFFSET_DB comes from a measurement; the diagnostics text says so. */
export const HYBRID_LEVEL_CALIBRATED = false;
/**
 * Gain assumed when the tuner is in automatic gain (its step is not reported to the page), dB. The same step the
 * simulated radio holds for 'auto' (SIM_AUTO_GAIN_DB in simulated-rtlsdr.ts; a unit test keeps the two equal).
 */
export const HYBRID_AUTO_GAIN_FALLBACK_DB = 29.7;

export type HybridTunerGain = number | 'auto';

export interface HybridGain {
  /** The step the level is computed at, dB. */
  gainDb: number;
  /** True when the tuner is in automatic gain and `gainDb` is the documented fallback, not a known step. */
  assumed: boolean;
}

export function resolveHybridGain(tunerGainDb: HybridTunerGain): HybridGain {
  if (tunerGainDb === 'auto' || !Number.isFinite(tunerGainDb)) {
    return { gainDb: HYBRID_AUTO_GAIN_FALLBACK_DB, assumed: true };
  }

  return { gainDb: tunerGainDb, assumed: false };
}

/** Where a station of `dbm` at the antenna port lands in the stream, dBFS (before saturation). */
export function hybridDbfs(dbm: number, tunerGainDb: HybridTunerGain, centreHz: number): number {
  const g = resolveHybridGain(tunerGainDb);

  return dbm - fullScaleDbm(RTLSDR_BLOG_V3, g.gainDb, centreHz, RTLSDR_V3_FM897_RELATIVE_CALIBRATION).dbm + HYBRID_CALIBRATION_OFFSET_DB;
}

/** Linear amplitude of a carrier of `dbm` in the stream (1.0 = full scale). */
export function hybridAmplitude(dbm: number, tunerGainDb: HybridTunerGain, centreHz: number): number {
  return 10 ** (hybridDbfs(dbm, tunerGainDb, centreHz) / 20);
}

/**
 * Factor that turns scene-renderer output (amplitude 1.0 = SCENE_FULL_SCALE_DBM at the antenna port) into stream
 * amplitude at the current gain.
 */
export function hybridSceneScale(tunerGainDb: HybridTunerGain, centreHz: number): number {
  return hybridAmplitude(SCENE_FULL_SCALE_DBM, tunerGainDb, centreHz);
}

/** One sentence for the diagnostics: what the level rests on. */
export function hybridLevelNote(tunerGainDb: HybridTunerGain): string {
  const g = resolveHybridGain(tunerGainDb);
  const gain = g.assumed ? `tuner in automatic gain, step unknown, level taken at ${g.gainDb.toFixed(1)} dB` : `tuner gain ${g.gainDb.toFixed(1)} dB`;

  const calibration = HYBRID_LEVEL_CALIBRATED ? 'calibrated' : `uncalibrated (provisional anchor, offset ${HYBRID_CALIBRATION_OFFSET_DB.toFixed(1)} dB)`;

  return `${gain}; simulated level ${calibration}`;
}
