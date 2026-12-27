import { GroundStation } from '@app/assets/ground-station/ground-station';
import { CommandingManager } from '@app/commanding/commanding-manager';
import { ContactScheduleManager } from '@app/contact-schedule/contact-schedule-manager';
import { CryptoModule } from '@app/equipment/crypto/crypto-module-core';
import { EventBus } from '@app/events/event-bus';
import { HardwareFaultManager } from '@app/faults/hardware-fault-manager';
import { GnssThreatManager } from '@app/gnss-threat/gnss-threat-manager';
import { InterferenceManager } from '@app/interference/interference-manager';
import { LinkBudgetManager } from '@app/link-budget/link-budget-manager';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { OpsLogManager } from '@app/ops-log/ops-log-manager';
import { BasePage } from '@app/pages/base-page';
import { ScenarioManager } from '@app/scenario-manager';
import { collectManagerStates } from '@app/scenarios/checkpoint-manager-states';
import { EventTimeLedger } from '@app/scenarios/event-time-ledger';
import { SecurityConsoleCore } from '@app/security-console/security-console-core';
import { AlarmService } from '@app/services/alarm-service';
import { MAX_FRAME_MS } from '@app/simulation/sim-clock';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { SpaceEventManager } from '@app/space-events/space-event-manager';
import { setManagerStateCollector } from '@app/sync/manager-state-types';
import { restoreGroundStations } from '@app/sync/restore-ground-stations';
import { migrateSave } from '@app/sync/save-schema';
import type { AppState } from '@app/sync/sync-manager';
import { SyncManager } from '@app/sync/sync-manager';
import { TelemetryManager } from '@app/telemetry/telemetry-manager';
import { TransecManager } from '@app/transec/transec-manager';
import { WeatherManager } from '@app/weather/weather-manager';
import { vi } from 'vitest';

/** The page's own start and restore steps, so a test cannot restore in an order the game does not use */
const page = BasePage.prototype as unknown as {
  startScenarioEngines_(scenario: ScenarioManager): void;
  restoreObjectiveStatesFromCheckpoint_(): Promise<void>;
};

const find = Element.prototype.querySelector;

/** End a mission as leaving the page does. */
export function endMission(): void {
  for (const manager of [
    AlarmService,
    WeatherManager,
    InterferenceManager,
    HardwareFaultManager,
    LinkBudgetManager,
    CommandingManager,
    ContactScheduleManager,
    SpaceEventManager,
    SecurityConsoleCore,
    TransecManager,
    GnssThreatManager,
    TelemetryManager,
  ]) {
    manager.destroy();
  }
  CryptoModule.resetInstance();
  SimulationManager.destroy();
  EventTimeLedger.end();
  EventBus.destroy();
  Element.prototype.querySelector = find;
}

/**
 * Start a real mission without its page: real stations, satellites and engines on the real clock.
 * With `save`, resume from it the way "Continue" does.
 */
export async function startMission(
  id: string,
  { save, settings }: { save?: AppState; settings?: object } = {}
): Promise<{
  stations: GroundStation[];
  run(seconds: number): void;
  save(): AppState;
}> {
  // jsdom loses scoped #id lookups when an id is repeated on the page (rx and tx both have #modem-1); browsers do not
  Element.prototype.querySelector = function (this: Element, selector: string) {
    return find.call(this, selector) ?? (/^#[\w-]+$/u.test(selector) ? find.call(this, `[id="${selector.slice(1)}"]`) : null);
  } as typeof find;
  vi.stubGlobal('signalRange', {});
  vi.stubGlobal('requestAnimationFrame', () => 0);
  document.body.innerHTML = '<div id="root"></div><div id="body-content-container"></div>';

  const scenario = ScenarioManager.getInstance();
  scenario.scenario = id;
  if (settings) scenario.settings = { ...scenario.settings, ...settings };
  const sim = SimulationManager.getInstance();
  AlarmService.getInstance();
  const stations = scenario.settings.groundStations.map((config) => new GroundStation(config));
  for (const station of stations) station.initializeEquipment();
  const saved = save && migrateSave(JSON.parse(JSON.stringify(save)) as AppState);
  if (saved) restoreGroundStations(stations, saved.groundStationStates);

  OpsLogManager.initialize(scenario.settings.scenarioStartWallTime, scenario.settings.scenarioStartDate, scenario.settings.previousShiftLogs);
  ObjectivesManager.initialize(scenario.data.objectives ?? [], scenario.data.timeLimitSeconds);
  sim.objectivesManager = ObjectivesManager.getInstance();
  page.startScenarioEngines_(scenario);
  setManagerStateCollector(collectManagerStates);
  if (saved) {
    await page.restoreObjectiveStatesFromCheckpoint_.call({ progressSaveManager_: { loadCheckpoint: async () => ({ state: saved }) } });
  }
  OpsLogManager.getInstance().resume();

  const sync = new SyncManager({} as never);
  sync.setEquipment({} as never); // as loadFromStorage does
  sync.setGroundStations(stations);

  return {
    stations,
    run: (seconds) => {
      for (let i = 0; i < Math.round((seconds * 1000) / MAX_FRAME_MS); i++) sim.advance(MAX_FRAME_MS);
    },
    save: () => JSON.parse(JSON.stringify(sync.getCurrentState())) as AppState,
  };
}
