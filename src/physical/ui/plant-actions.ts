/**
 * @file plant-actions - The one way a player's action on a part is run and recorded
 * @description Shared by the close-up and the right-click menu, so an action gives the same log entry, time,
 * battery use, evidence and credit wherever it was asked for. The history is one per plant. No DOM here.
 */

import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import { SWAP_COSTS_S, VERB_COSTS_S } from '@app/physical/plant-verb-rules';
import { formatCost, formatSimTime, type PlantTool, runVerb, targetType, toolAppliesTo, type UiVerb, VERB_LABELS } from './plant-ui-helpers';

export interface LogLine {
  t: string;
  verb: string;
  target: string;
  /** Plant id of the target, used to keep each close-up's history to its own items */
  targetId: string;
  observation: string;
  cost: string;
  count: number;
}

export type MeterTool = Exclude<PlantTool, 'hand'>;

export const METER_LABELS: Record<MeterTool, { action: string; log: string }> = {
  multimeter: { action: 'Measure (multimeter)', log: 'Multimeter' },
  'cable-tester': { action: 'Test cable (cable tester)', log: 'Cable tester' },
};
export const METER_TOOLS: MeterTool[] = ['multimeter', 'cable-tester'];

export type PlantAction = { kind: 'verb'; verb: UiVerb } | { kind: 'measure'; tool: MeterTool } | { kind: 'mode'; mode: string };

export interface ActionContext {
  target: string;
  /** The name the history gives the target (the label of the point the player picked) */
  label: string;
  /** Plant ids whose history the line joins: a repeat of the last of these bumps its count */
  scope: ReadonlySet<string>;
  /** Parts in view while the action runs (decides what a look is credited to); omit to leave as they are */
  viewParts?: readonly string[];
}

const histories = new WeakMap<PhysicalPlantManager, LogLine[]>();
const HISTORY_LIMIT = 60;

export const actionHistory = (plant: PhysicalPlantManager): readonly LogLine[] => histories.get(plant) ?? [];

/** Run an action and record it; null when the tool cannot be used on the target */
export function runPlantAction(plant: PhysicalPlantManager, action: PlantAction, context: ActionContext): LogLine | null {
  const { target } = context;
  if (action.kind === 'measure' && !toolAppliesTo(plant, action.tool, target)) {
    return null;
  }
  const previous = context.viewParts ? plant.setViewParts(context.viewParts) : undefined;
  try {
    const t = formatSimTime(plant.getTimeSeconds());
    const whBefore = storedWh(plant);
    const result =
      action.kind === 'verb' ? runVerb(plant, action.verb, target) : action.kind === 'measure' ? plant.measure(action.tool, target) : plant.setPartMode(target, action.mode);
    const verb = action.kind === 'verb' ? VERB_LABELS[action.verb] : action.kind === 'measure' ? METER_LABELS[action.tool].log : 'Set mode';

    return record(plant, context.scope, {
      t,
      verb,
      target: context.label,
      targetId: target,
      observation: result.observation,
      cost: costText(result, whBefore - storedWh(plant)),
      count: 1,
    });
  } finally {
    if (previous !== undefined) plant.setViewParts(previous);
  }
}

/** A repeat of the previous line (same action, target, cost and answer) bumps its count instead of adding a row */
function record(plant: PhysicalPlantManager, scope: ReadonlySet<string>, line: LogLine): LogLine {
  const lines = [...actionHistory(plant)];
  const last = lines.filter((l) => scope.has(l.targetId)).at(-1);
  if (last && last.verb === line.verb && last.target === line.target && last.observation === line.observation && last.cost === line.cost) {
    last.count += 1;
    last.t = line.t;

    return last;
  }
  lines.push(line);
  histories.set(plant, lines.slice(-HISTORY_LIMIT));

  return line;
}

export function actionCost(plant: PhysicalPlantManager, action: PlantAction, target: string): number {
  if (action.kind === 'measure') {
    return VERB_COSTS_S[action.tool];
  }
  if (action.kind === 'mode') {
    return VERB_COSTS_S.setMode;
  }

  return action.verb === 'swap' ? SWAP_COSTS_S[targetType(plant, target) ?? 'part'] : VERB_COSTS_S[action.verb];
}

/** Stored energy a timed action will use if draw and charging hold (null when nothing runs off a battery, it is charging, or it rounds to nothing) */
export function batteryText(plant: PhysicalPlantManager, seconds: number, compact = false): string | null {
  const wh = (plant.getBatteryNetDrawW() * seconds) / 3600;

  if (wh < 0.05) return null;
  return compact ? `≈${whText(wh)}` : `about ${whText(wh)} of battery`;
}

function costText(result: { costSeconds: number; downtimeSeconds?: number }, usedWh: number): string {
  const down = result.downtimeSeconds ? `, ${formatCost(result.downtimeSeconds)} down` : '';
  const energy = usedWh >= 0.05 ? `, ${whText(usedWh)} of battery used` : '';

  return `${formatCost(result.costSeconds)}${down}${energy}`;
}

function storedWh(plant: PhysicalPlantManager): number {
  return Object.values(plant.getPowerReadings().socWh).reduce((a, b) => a + b, 0);
}

function whText(wh: number): string {
  // The measured figure carries float noise from the one-second steps; drop it so both round the same way
  const clean = Math.round(wh * 1e6) / 1e6;

  return `${clean >= 10 ? Math.round(clean) : clean.toFixed(1)} Wh`;
}
