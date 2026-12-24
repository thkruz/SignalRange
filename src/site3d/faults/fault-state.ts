/**
 * @file fault-state - The deliberate faults of the running mission
 * @description The equipment and the rooms read them here. It imports types only, and without a variant every helper
 * gives its input back or says that nothing is wrong. `play-variant.ts` sets it.
 */
import type { PartKey, PortRef } from '../layout/site-layout';
import type { StationSite } from '../sites';
import type { Effects } from './effects';

export interface FaultState extends Effects {
  /** Station id, such as VT-01. Other stations of the mission are as they always are. */
  readonly station: string;
  /** The rooms with the faults in them */
  readonly site: StationSite;
}

let active_: FaultState | undefined;

const at = (station: string | null | undefined): FaultState | undefined => (active_ && active_.station === station ? active_ : undefined);

export const setFaults = (state: FaultState | undefined): void => {
  active_ = state;
};

/** The rooms of a station with its faults, or undefined where it has none */
export const faultedSite = (station: string): StationSite | undefined => at(station)?.site;

export const isCableLost = (station: string | null | undefined, port: PortRef): boolean => at(station)?.cut.has(port) === true;

export const isWithoutPower = (station: string | null | undefined, part: PartKey): boolean => at(station)?.dark.has(part) === true;

/** The states of the units in the rooms, with those that have no power dark */
export function withDarkUnits<T extends object>(station: string, states: Record<string, T>): Record<string, T> {
  const dark = at(station)?.dark;
  if (!dark || dark.size === 0) return states;

  return { ...states, ...Object.fromEntries([...dark].map((part) => [part, { ...states[part], isPowered: false }])) };
}
