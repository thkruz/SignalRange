/**
 * @file connector-condition - What the picture of a connector may show
 * @description Read back from the words Inspect just gave the player, never from the plant's faults: a fault the
 * text does not mention cannot reach the picture. The plant only says how strong a reported condition is.
 */

import { OBS_TABLE } from '@app/physical/observation-text';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import type { PlantFaultKind } from '@app/physical/physical-plant-types';

export type ConnectorType = 'data-plug' | 'coax' | 'flange' | 'dc-plug' | 'mains' | 'inlet';

export interface ConnectorCondition {
  /** 0 for none, else 0.3 to 1 */
  corrosion: number;
  /** 0 for none, else 0.3 to 1 */
  moisture: number;
  /** The text puts the powder on two pins, not on all of them */
  twoPins: boolean;
  bentPin: boolean;
  seat: 'home' | 'partial' | 'out';
  looseNut: boolean;
}

export const CLEAN: Readonly<ConnectorCondition> = { corrosion: 0, moisture: 0, twoPins: false, bentPin: false, seat: 'home', looseNut: false };

/** Below this the eye would miss what the text says is there */
const LEAST = 0.3;
/** For a condition the text reports while the plant gives no strength for it */
const USUAL = 0.6;

const DC_INPUTS = new Set(['router:dc', 'modem:dc', 'ps:dc-out']);

export function connectorTypeOf(plant: PhysicalPlantManager, target: string): ConnectorType | null {
  switch (plant.getObsClass(target)) {
    case 'conn-pd':
      return 'data-plug';
    case 'conn-coax':
      return 'coax';
    case 'conn-feed':
      return 'flange';
    case 'conn-power':
      return DC_INPUTS.has(target) ? 'dc-plug' : target === 'ps:in' ? 'inlet' : 'mains';
    default:
      return null;
  }
}

/** Null when the text is not an Inspect answer about this connector */
export function reportedCondition(plant: PhysicalPlantManager, target: string, observation: string): ConnectorCondition | null {
  const cls = plant.getObsClass(target);
  const table = cls?.startsWith('conn-') ? OBS_TABLE[cls]?.inspect : undefined;
  if (!table) {
    return null;
  }
  const said = (kind: PlantFaultKind | 'healthy' | 'unplugged'): string | undefined => table[kind]?.find((line) => observation.includes(line));
  const corrosion = said('corrosion');
  const moisture = said('moisture');
  const condition: ConnectorCondition = { ...CLEAN };
  const state = corrosion || moisture ? plant.getConnectorState(target) : null;
  const strength = (value: number | undefined): number => Math.min(1, Math.max(LEAST, value || USUAL));
  if (corrosion) {
    condition.corrosion = strength(state?.corrosion);
    condition.twoPins = /\btwo\b/u.test(corrosion);
  }
  if (moisture) {
    condition.moisture = strength(state?.moisture);
  }
  condition.bentPin = said('bent-pin') !== undefined;
  condition.looseNut = said('loose-nut') !== undefined;
  condition.seat = said('unseated') || plant.isPulledByHand(target) ? 'out' : said('partial-seat') ? 'partial' : 'home';

  return isClean(condition) && !said('healthy') && !said('unplugged') ? null : condition;
}

export const isClean = (c: ConnectorCondition): boolean => !c.corrosion && !c.moisture && !c.bentPin && !c.looseNut && c.seat === 'home';
