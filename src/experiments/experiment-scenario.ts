/**
 * @file experiment-scenario - Build the scenario data an experiment session runs on
 * @description A new object graph on every call: the ground station is cloned, the station config
 * comes from the definition's factory. The result has no objectives, dialogue, briefing, opening
 * scene, quizzes, time limit or mission-brief URL, and `missionType: 'Experiment'` keeps it out of
 * the sandbox loadout and campaign progress paths.
 */

import { techHomeStation } from '@app/campaigns/ham-sdr/tech/tech-ground-station';
import type { ScenarioData } from '@app/ScenarioData';
import type { ExperimentDefinition, ExperimentParams } from './experiment-types';

export const EXPERIMENT_MISSION_TYPE = 'Experiment';
export const EXPERIMENT_SCENARIO_PREFIX = 'experiment:';

export function isExperimentScenario(scenario: Pick<ScenarioData, 'missionType'> | null | undefined): boolean {
  return scenario?.missionType === EXPERIMENT_MISSION_TYPE;
}

/** Params checked against the definition's parameter list; unknown keys and values are dropped. */
export function resolveExperimentParams(def: ExperimentDefinition, requested: ExperimentParams = {}): ExperimentParams {
  const params: Record<string, string | number> = { ...def.defaultParams };

  for (const spec of def.parameters) {
    const value = requested[spec.key];
    if (value !== undefined && spec.options.includes(value)) {
      params[spec.key] = value;
    }
  }

  return params;
}

export function buildExperimentScenario(def: ExperimentDefinition, params: ExperimentParams = def.defaultParams): ScenarioData {
  return {
    id: `${EXPERIMENT_SCENARIO_PREFIX}${def.id}`,
    url: `experiment/${def.code}`,
    imageUrl: 'home-sdr/cards/o02.webp',
    number: 0,
    title: def.title,
    subtitle: `Experiment ${def.code}`,
    duration: 'Unlimited',
    difficulty: 'beginner',
    missionType: EXPERIMENT_MISSION_TYPE,
    description: '',
    equipment: [],
    seed: def.seed,
    settings: {
      isSync: false,
      groundStations: [structuredClone(techHomeStation)],
      satellites: [],
      isExtraSatellitesVisible: false,
      scenarioStartDate: def.scenarioStartDate,
      scenarioStartWallTime: def.scenarioStartWallTime,
      hamStation: def.stationFactory(resolveExperimentParams(def, params)),
    },
  };
}
