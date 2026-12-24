/**
 * @file mission-runtime - The door between the menus and the code of a running mission
 * @description The menus must not import the simulation, the equipment or the mission pages directly: that would put
 * them back into the entry file (`node scripts/bundle-budget.mjs` checks its size).
 */
export type MissionRuntime = typeof import('./modules');

let loaded: MissionRuntime | null = null;

/** Fetch the mission code. A failed download rejects, and the next call tries again. */
export async function loadMissionRuntime(): Promise<MissionRuntime> {
  loaded ??= await import('./modules');
  return loaded;
}

/** The mission code, or null as long as no mission was opened */
export const missionRuntime = (): MissionRuntime | null => loaded;
