import type { AntennaConfig } from './antenna-configs';

/** Knob and slider ends on a mount without an azimuth limit, degrees */
const CONTINUOUS_AZ_CONTROL_DEG: [number, number] = [-270, 270];
/** The pedestal's own travel where a config names none (klgs), degrees */
const DEFAULT_AZ_TRAVEL_DEG: [number, number] = [-180, 540];
const DEFAULT_EL_TRAVEL_DEG: [number, number] = [0, 90];

/** Shown on the pointing controls while the pedestal does not take a hand command */
export const MANUAL_ONLY_NOTE = 'Az/El controls need power and MANUAL mode';

/** The ends of the azimuth control: the travel, so every position on it is one the dish can reach. */
export const azControlRangeDeg = (config: AntennaConfig): [number, number] => (config.azContinuous ? CONTINUOUS_AZ_CONTROL_DEG : (config.azRange_deg ?? DEFAULT_AZ_TRAVEL_DEG));

export const elControlRangeDeg = (config: AntennaConfig): [number, number] => config.elRange_deg ?? DEFAULT_EL_TRAVEL_DEG;

/**
 * The commanded azimuth as the control shows it. A continuous mount counts turns and takes the shorter way, so its
 * command can be a turn away from what the hand set: show the turn nearest the control, inside its range.
 */
export function azControlValueDeg(config: AntennaConfig, commandedDeg: number, controlDeg: number): number {
  if (!config.azContinuous || !Number.isFinite(controlDeg)) return commandedDeg;
  const [min, max] = azControlRangeDeg(config);
  const nearest = commandedDeg + 360 * Math.round((controlDeg - commandedDeg) / 360);
  if (nearest > max) return nearest - 360;
  return nearest < min ? nearest + 360 : nearest;
}
