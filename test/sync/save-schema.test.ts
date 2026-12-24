import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../helpers/all-campaigns';
import { readdirSync, readFileSync } from 'node:fs';
import { GroundStation } from '@app/assets/ground-station/ground-station';
import { EventBus } from '@app/events/event-bus';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { ScenarioManager } from '@app/scenario-manager';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { restoreGroundStations } from '@app/sync/restore-ground-stations';
import { MIGRATIONS, migrateSave, NewerSaveError, SAVE_SCHEMA_VERSION } from '@app/sync/save-schema';
import type { StorageProvider } from '@app/sync/storage-provider';
import { type AppState, SyncManager } from '@app/sync/sync-manager';

/**
 * `v1.1.0-saves` was written by the code of tag v1.1.0, one save per mission: the first objective
 * done and the antenna feed turned to 12 degrees. Never regenerate them from newer code.
 */
const SAVES = 'test/sync/v1.1.0-saves';

const provider = (stored?: unknown) =>
  ({ read: vi.fn(async () => stored), write: vi.fn(async () => undefined), subscribe: () => () => undefined, initialize: async () => undefined }) as unknown as StorageProvider;

describe('save schema', () => {
  it('has one migration step for every version', () => {
    expect(MIGRATIONS).toHaveLength(SAVE_SCHEMA_VERSION);
  });

  it('takes a save without a version as the oldest one and leaves the original alone', () => {
    const save = Object.freeze({ scenarioTimeRemaining: 90 }) as AppState;
    expect(migrateSave(save)).toEqual({ scenarioTimeRemaining: 90, schemaVersion: SAVE_SCHEMA_VERSION });
  });

  it('refuses a save from a newer version with a message for the player', () => {
    const save = { schemaVersion: SAVE_SCHEMA_VERSION + 1 } as AppState;
    expect(() => migrateSave(save)).toThrow(NewerSaveError);
    expect(() => migrateSave(save)).toThrow(/newer version of SignalRange.*Reload the page/u);
  });

  it('refuses a version it cannot read', () => {
    expect(() => migrateSave({ schemaVersion: '2' } as unknown as AppState)).toThrow(/unreadable version/u);
  });

  it('writes the version into every save', async () => {
    const manager = new SyncManager(provider());
    expect(manager.getCurrentState().schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    await manager.loadFromStorage();
    expect(manager.getCurrentState().schemaVersion).toBe(SAVE_SCHEMA_VERSION);
  });

  it('leaves the equipment alone when the browser copy is from a newer version', async () => {
    const manager = new SyncManager(provider({ schemaVersion: SAVE_SCHEMA_VERSION + 1, equipment: {}, groundStationStates: [{}] }));
    const sync = vi.fn();
    manager.setGroundStations([{ sync } as unknown as GroundStation]);
    await manager.loadFromStorage();
    expect(sync).not.toHaveBeenCalled();
  });
});

describe('saves from v1.1.0', () => {
  const find = Element.prototype.querySelector;

  beforeEach(() => {
    // jsdom loses scoped #id lookups when an id is repeated on the page (rx and tx both have #modem-1); browsers do not
    Element.prototype.querySelector = function (this: Element, selector: string) {
      return find.call(this, selector) ?? (/^#[\w-]+$/u.test(selector) ? find.call(this, `[id="${selector.slice(1)}"]`) : null);
    } as typeof find;
    vi.stubGlobal('signalRange', {});
    EventBus.destroy();
    document.body.innerHTML = '<div id="root"></div><div id="body-content-container"></div>';
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });

  afterEach(() => {
    Element.prototype.querySelector = find;
    ObjectivesManager.destroy();
    SimulationManager.destroy();
    vi.unstubAllGlobals();
  });

  it.each(readdirSync(SAVES).map((file) => file.replace('.json', '')))('%s loads', (id) => {
    const { version, state } = JSON.parse(readFileSync(`${SAVES}/${id}.json`, 'utf8')) as { version: string; state: AppState };
    expect(version).toBe('1.1.0');
    expect(state).not.toHaveProperty('schemaVersion');

    const scenarios = ScenarioManager.getInstance();
    scenarios.scenario = id;
    const stations = scenarios.getScenario().groundStations.map((config) => new GroundStation(config));
    for (const station of stations) station.initializeEquipment();
    ObjectivesManager.initialize(scenarios.data.objectives ?? [], scenarios.data.timeLimitSeconds);

    const save = migrateSave(state);
    restoreGroundStations(stations, save.groundStationStates);
    ObjectivesManager.getInstance().restoreState(save.objectiveStates ?? [], save.scenarioTimeRemaining);

    expect(stations[0].antennas[0].state.polarization).toBe(12);
    expect(
      ObjectivesManager.getInstance()
        .getObjectiveStates()
        .filter((o) => o.isCompleted)
        .map((o) => o.objective.id)
    ).toEqual([state.objectiveStates?.[0].objective.id]);
    expect(() => JSON.stringify(stations.map((station) => station.state))).not.toThrow();
  });
});
