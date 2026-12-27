/**
 * @file site3d-state - What the 3D site has to show of the plant: weather, faults, lights, what is fitted
 * @description Faults show whenever they are physically there, found or not: the scene is the evidence.
 */

import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import type { PlantWeather } from '@app/physical/physical-plant-types';
import { SimClock } from '@app/simulation/sim-clock';
import { type Hour, hourOfClock } from './hour';

export interface CableHarm {
  cable: string;
  kind: 'nick' | 'pinch' | 'crush' | 'water';
  /** Share of the run from the dish end */
  share: number;
}

export interface SiteState {
  weather: PlantWeather;
  groundFastened?: boolean;
  /** The hour the watch read when the mission started; absent = day */
  hour?: Hour;
  /** Plant ids that are not on this site */
  missing: string[];
  crust: string[];
  drops: string[];
  harm: CableHarm[];
  snow: string[];
  net: string[];
  dark: string[];
  /** Connectors whose plug is out of its socket */
  out: string[];
  /** What the display of the power station reads */
  power?: { pct: number; inW: number; outW: number };
}

const CONNECTORS = ['skylink-cable:router', 'skylink-cable:dish', 'vsat-ifl:modem', 'vsat-ifl:lnb'];
const CABLES = ['skylink-cable', 'vsat-ifl'];
const DISHES = ['skylink-dish', 'vsat-dish'];
const LIT = ['skylink-router', 'vsat-modem', 'power-station', 'laptop'];
const FITTED = [...CABLES, ...DISHES, 'vsat-lnb', 'vsat-modem'];
/** Corrosion or water below this cannot be seen */
const VISIBLE = 0.2;

function displayOf(plant: PhysicalPlantManager): SiteState['power'] {
  const { socWh, capacityWh, chargeW, totalDrawW } = plant.getPowerReadings();
  const full = capacityWh['power-station'];

  return full ? { pct: Math.round(Math.min(1, Math.max(0, socWh['power-station'] / full)) * 100), inW: Math.round(chargeW), outW: Math.round(totalDrawW) } : undefined;
}

export function siteStateOf(plant: PhysicalPlantManager): SiteState {
  const harm: CableHarm[] = [];
  for (const cable of CABLES) {
    const state = plant.getCableState(cable);
    if (state?.damage) {
      // The plant counts meters from the router or modem; the scene's cables run from the dish
      harm.push({ cable, kind: state.damage.kind, share: Math.max(0, Math.min(1, 1 - state.damage.atM / state.lengthM)) });
    }
  }

  return {
    weather: plant.getWeather(),
    groundFastened: plant.groundFastened?.(),
    hour: hourOfClock(SimClock.nowMs() - SimClock.scenarioElapsedMs()),
    missing: FITTED.filter((id) => plant.getTargetTraits(id) === null),
    crust: CONNECTORS.filter((id) => (plant.getConnectorState(id)?.corrosion ?? 0) >= VISIBLE),
    drops: CONNECTORS.filter((id) => (plant.getConnectorState(id)?.moisture ?? 0) >= VISIBLE),
    harm,
    snow: DISHES.filter((id) => plant.isFaultActive(id, 'snow')),
    net: DISHES.filter((id) => plant.isFaultActive(id, 'net')),
    dark: LIT.filter((id) => plant.getPartState(id)?.lit === false),
    // A plug that is only half in must not show
    out: plant.getConnectorIds().filter((id) => plant.getConnectorState(id)?.seated === 'out'),
    power: displayOf(plant),
  };
}
