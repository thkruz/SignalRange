/**
 * @file scenario-list - Every mission the player may open, light enough for the menus
 * @description The list starts with menu cards from `campaign-catalog.json`. The full mission (settings, steps, dialog)
 * takes the place of its card when its campaign is loaded: see `campaign-loader.ts`.
 */
import { isDeveloperMode } from '@app/dev-menu/dev-flags';
import type { ScenarioData } from '@app/ScenarioData';

export const SCENARIOS: ScenarioData[] = [];

/** A card has no settings: it can be listed, not played */
export const isScenarioLoaded = (scenario: ScenarioData | undefined): boolean => scenario?.settings !== undefined;

/** Take the place of the card of the same id, or join the list */
export function putScenario(scenario: ScenarioData): void {
  const at = SCENARIOS.findIndex((s) => s.id === scenario.id);
  if (at < 0) SCENARIOS.push(scenario);
  else SCENARIOS[at] = scenario;
}

/**
 * Check if a scenario is locked based on prerequisites
 * @param scenario - The scenario to check
 * @param completedScenarioIds - Array of completed scenario IDs (e.g., ['nats-scenario1', 'nats-scenario2'])
 * @returns true if the scenario is locked, false if unlocked
 */
export function isScenarioLocked(scenario: ScenarioData, completedScenarioIds: string[]): boolean {
  if (!scenario.prerequisiteScenarioIds || scenario.prerequisiteScenarioIds.length === 0) {
    return false;
  }

  if (isDeveloperMode()) {
    return false;
  }

  return !scenario.prerequisiteScenarioIds.every((prereqId) => completedScenarioIds.includes(prereqId));
}

/** Function finds the next scenario the user needs to complete in order to unlock the provided scenario */
export function getNextPrerequisiteScenario(scenario: ScenarioData, completedScenarioIds: string[]): ScenarioData | null {
  if (!scenario.prerequisiteScenarioIds || scenario.prerequisiteScenarioIds.length === 0) {
    return null;
  }

  for (const prereqId of scenario.prerequisiteScenarioIds) {
    if (!completedScenarioIds.includes(prereqId)) {
      const prereqScenario = SCENARIOS.find((s) => s.id === prereqId);
      return prereqScenario || null;
    }
  }

  return null;
}

export function getPrerequisiteScenarioNames(scenario: ScenarioData): string[] {
  if (!scenario.prerequisiteScenarioIds || scenario.prerequisiteScenarioIds.length === 0) {
    return [];
  }

  return scenario.prerequisiteScenarioIds
    .map((prereqId) => {
      const prereqScenario = SCENARIOS.find((s) => s.id === prereqId);
      return prereqScenario ? prereqScenario.title : prereqId;
    })
    .filter(Boolean);
}
