/**
 * @file fault-state - The deliberate faults of the running mission
 * @description The equipment and the rooms read them here. It imports types only, and without a variant every helper
 * gives its input back or says that nothing is wrong. `play-variant.ts` sets it.
 */
import type { GroundStation } from '@app/assets/ground-station/ground-station';
import type { PartKey, PortRef } from '../layout/site-layout';
import type { StationSite } from '../sites';
import type { Effects } from './effects';
import type { PowerReading, SitePowerSnapshot } from './power';

export interface FaultState extends Effects {
  /** Station id, such as VT-01. Other stations of the mission are as they always are. */
  readonly station: string;
  /** The rooms with the faults in them */
  readonly site: StationSite;
  /** Brings the power of the rooms up to now. Once per step of the station. */
  readonly step?: (station: GroundStation) => void;
  /** Screens of the power units, where a fault touches the power */
  readonly power?: () => PowerReading | undefined;
  readonly snapshot?: () => SitePowerSnapshot | undefined;
  readonly restore?: (saved: SitePowerSnapshot) => void;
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

export const stepFaults = (station: GroundStation): void => at(station.state.id)?.step?.(station);

/** The batteries and transfer switches of the running mission, for a checkpoint */
export const powerSnapshot = (): SitePowerSnapshot | undefined => active_?.snapshot?.();
export const restorePower = (saved: SitePowerSnapshot): void => active_?.restore?.(saved);

function powerStates({ ups, ats }: PowerReading): Record<string, object> {
  const batteries = [...ups].map(([part, { isOnBattery, charge, loadW, remainingMs }]) => [
    part,
    { isOnBattery, charge: Math.round(charge * 100), ...(loadW > 0 && { minutes: Math.round(remainingMs / 60_000) }) },
  ]);

  return Object.fromEntries([...batteries, ...[...ats].map(([part, input]) => [part, { input }])]);
}

/** The states of the units in the rooms: those without power are dark, and a UPS shows its battery */
export function withDarkUnits<T extends object>(station: string, states: Record<string, T>): Record<string, T> {
  const state = at(station);
  const reading = state?.power?.();
  if (!state || (!reading && state.dark.size === 0)) return states;
  const shown = Object.entries(reading ? powerStates(reading) : {}).map(([part, power]) => [part, { ...states[part], ...power }]);
  const lit: Record<string, T> = { ...states, ...Object.fromEntries(shown) };

  return { ...lit, ...Object.fromEntries([...state.dark].map((part) => [part, { ...lit[part], isPowered: false }])) };
}
