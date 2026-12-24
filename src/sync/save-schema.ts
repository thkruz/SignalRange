import type { AppState } from './sync-manager';

/**
 * The shape of a saved game. Raise it by one when a change to `AppState` means an older save
 * no longer loads as it is, and add the step that converts the older shape to `MIGRATIONS`.
 * A new optional field needs no new version.
 */
export const SAVE_SCHEMA_VERSION = 1;

type SavedState = Record<string, unknown>;

/**
 * `MIGRATIONS[n]` turns a save of version n into version n + 1. Steps return a new object and are
 * never edited after release: a player can come back with a save of any age.
 */
export const MIGRATIONS: ReadonlyArray<(state: SavedState) => SavedState> = [
  // 0 -> 1: saves from before the version existed (v1.1.0 and later) have the same fields
  (state) => ({ ...state }),
];

/** The save was written by a newer version of the game than the one that is running. */
export class NewerSaveError extends Error {
  constructor(readonly savedVersion: number) {
    super('This save was made by a newer version of SignalRange. Reload the page to get the latest version. Your save has not been changed.');
    this.name = 'NewerSaveError';
  }
}

/** The version of a save; saves from before versions existed are version 0. */
export function saveVersionOf(state: AppState): number {
  const version = (state as SavedState).schemaVersion;
  if (version === undefined || version === null) return 0;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new Error(`Saved game has an unreadable version: ${JSON.stringify(version)}`);
  }
  return version;
}

/**
 * Bring a save to the current version without changing the object passed in.
 * @throws NewerSaveError when the save is from a newer version of the game
 */
export function migrateSave(state: AppState): AppState {
  const savedVersion = saveVersionOf(state);
  if (savedVersion > SAVE_SCHEMA_VERSION) throw new NewerSaveError(savedVersion);

  let migrated = state as SavedState;
  for (const step of MIGRATIONS.slice(savedVersion)) migrated = step(migrated);
  return { ...migrated, schemaVersion: SAVE_SCHEMA_VERSION } as AppState;
}
