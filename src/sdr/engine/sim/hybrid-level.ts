/**
 * Level of simulated stations added to a real (or simulated) RTL-SDR's stream, "hybrid" mode.
 *
 * A station is specified in dBm at the antenna port, exactly as in the fully simulated radio (sim-scene.ts renders
 * amplitude 1.0 as SCENE_FULL_SCALE_DBM). Its digital level follows the tuner gain the way a real station does:
 *
 *   dBFS = dBm - fullScaleDbm(gain step, centre) + HYBRID_CALIBRATION_OFFSET_DB
 *
 * with `fullScaleDbm` from rftk rx-frontend for the Blog V3 (its default profile, the same one the simulated V3 uses):
 * the measured gain of each step label, the anchor (a tone of P dBm at 100 MHz and label 19.7 reads P + 42.9 dBFS) and
 * the measured frequency response at the tuned frequency. All of that was measured on one unit with a signal
 * generator, to about +/-2 dB absolute. Noise, the centre spike and the 8-bit quantiser are NOT added here:
 * the real radio already supplies them. The mixed stream is only saturated to the 8-bit range (dsp-core).
 */
import { RTLSDR_BLOG_V3 } from '@klgs/equipment/receivers/rtlsdr-blog-v3';
import { fullScaleDbm } from '@rftk/rx-frontend';
import { SCENE_FULL_SCALE_DBM } from './sim-scene';

/**
 * What remains between rftk's measured mapping and the level of a simulated station, dB. Zero: the mapping above is
 * already the bench calibration (anchor, gain per label and response measured with a signal generator on one unit), so
 * nothing is added on top. If a second unit or a direct comparison against a real station shows a constant offset,
 * put it here and nowhere else.
 */
export const HYBRID_CALIBRATION_OFFSET_DB = 0;
/** True: the level comes from a measured calibration (one unit, about +/-2 dB); the diagnostics text says so. */
export const HYBRID_LEVEL_CALIBRATED = true;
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

  return dbm - fullScaleDbm(RTLSDR_BLOG_V3, g.gainDb, centreHz).dbm + HYBRID_CALIBRATION_OFFSET_DB;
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
export function hybridLevelNote(tunerGainDb: HybridTunerGain, centreHz: number): string {
  const g = resolveHybridGain(tunerGainDb);
  const gain = g.assumed ? `tuner in automatic gain, step unknown, level taken at ${g.gainDb.toFixed(1)} dB` : `tuner gain ${g.gainDb.toFixed(1)} dB`;
  const extrapolated = fullScaleDbm(RTLSDR_BLOG_V3, g.gainDb, centreHz).responseExtrapolated === true;
  const calibration = HYBRID_LEVEL_CALIBRATED
    ? `calibrated on one unit to about +/-2 dB${extrapolated ? ', extrapolated (this frequency is outside the measured 30 to 340 MHz range)' : ''}`
    : 'uncalibrated';

  return `${gain}; simulated level ${calibration}`;
}
