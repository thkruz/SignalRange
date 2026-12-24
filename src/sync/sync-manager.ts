import { GroundStation } from '@app/assets/ground-station/ground-station';
import { GroundStationState } from '@app/assets/ground-station/ground-station-state';
import { AntennaState } from '@app/equipment/antenna';
import { RealTimeSpectrumAnalyzerState } from '@app/equipment/real-time-spectrum-analyzer/real-time-spectrum-analyzer';
import { ReceiverState } from '@app/equipment/receiver/receiver';
import { RFFrontEndState } from '@app/equipment/rf-front-end/rf-front-end-core';
import { TransmitterState } from '@app/equipment/transmitter/transmitter';
import { Logger } from '@app/logging/logger';
import { ObjectiveState } from '@app/objectives';
import { OpsLogManager } from '@app/ops-log/ops-log-manager';
import { OpsLogState } from '@app/ops-log/ops-log-types';
import type { Equipment } from '@app/pages/sandbox/equipment';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { collectManagerStatesViaHook, type ManagerStates } from './manager-state-types';
import { migrateSave, NewerSaveError, SAVE_SCHEMA_VERSION } from './save-schema';
import type { StorageProvider } from './storage-provider';

/**
 * SyncManager - Orchestrates synchronization between StudentEquipment and storage
 *
 * This class:
 * - Abstracts the storage provider from the business logic
 * - Handles bidirectional sync (equipment -> storage and storage -> equipment)
 * - Manages subscriptions and updates
 * - Provides easy provider swapping
 */
export class SyncManager {
  private provider: StorageProvider;
  private equipment: Equipment | null = null;
  private unsubscribe: (() => void) | null = null;
  private isInitialized = false;
  groundStations: GroundStation[] = [];

  constructor(provider: StorageProvider) {
    this.provider = provider;
  }

  /**
   * Initialize the sync manager and storage provider
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) {
      console.warn('SyncManager already initialized');
      return;
    }

    await this.provider.initialize();

    // Subscribe to storage changes
    this.unsubscribe = this.provider.subscribe((data) => {
      if (this.equipment && data) {
        this.syncFromStorage(data);
      }
    });

    this.isInitialized = true;
  }

  /**
   * Set the equipment instance to sync
   */
  setEquipment(equipment: Equipment): void {
    this.equipment = equipment;
  }

  setGroundStations(groundStations: GroundStation[]): void {
    this.groundStations = groundStations;
  }

  /**
   * Load state from storage and update equipment
   */
  async loadFromStorage(): Promise<void> {
    this.equipment ??= {} as Equipment; // Ensure equipment is set to avoid null checks
    this.groundStations ??= [] as GroundStation[];

    const state = await this.provider.read<AppState>();
    if (state) {
      this.syncFromStorage(state);
    }
  }

  /**
   * Save current equipment state to storage
   */
  async saveToStorage(): Promise<void> {
    if (!this.equipment) {
      throw new Error('Equipment not set. Call setEquipment() first.');
    }

    const state = this.buildAppStateObject();
    await this.provider.write(state);

    Logger.info('Store updated:', state);
  }

  /**
   * Clear all stored state
   */
  async clearStorage(): Promise<void> {
    await this.provider.clear();
  }

  /**
   * Check if storage is connected/available
   */
  isConnected(): boolean {
    return this.provider.isConnected();
  }

  /**
   * Get current equipment state
   * Useful for creating checkpoints or saving progress
   */
  getCurrentState(): AppState {
    return this.buildAppStateObject();
  }

  /**
   * Swap the storage provider (e.g., from LocalStorage to WebSocket)
   */
  async swapProvider(newProvider: StorageProvider): Promise<void> {
    // Save current state
    const currentState = this.equipment ? this.buildAppStateObject() : null;

    // Dispose old provider
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    await this.provider.dispose();

    // Initialize new provider
    this.provider = newProvider;
    await this.provider.initialize();

    // Restore state to new provider if we had one
    if (currentState) {
      await this.provider.write(currentState);
    }

    // Re-subscribe
    this.unsubscribe = this.provider.subscribe((data) => {
      if (this.equipment && data) {
        this.syncFromStorage(data);
      }
    });
  }

  /**
   * Clean up resources
   */
  async dispose(): Promise<void> {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    await this.provider.dispose();
    this.equipment = null;
    this.groundStations = [];
    this.isInitialized = false;
  }

  /**
   * Build state object from equipment and objectives
   */
  private buildAppStateObject(): AppState {
    if (!this.equipment) {
      return { schemaVersion: SAVE_SCHEMA_VERSION, equipment: undefined };
    }

    // Get objective states and scenario timer from SimulationManager if available
    let objectiveStates: ObjectiveState[] | undefined;
    let scenarioTimeRemaining: number | undefined;
    try {
      const sim = SimulationManager.getInstance();
      if (sim?.objectivesManager) {
        objectiveStates = sim.objectivesManager.getObjectiveStates() as ObjectiveState[];
        if (sim.objectivesManager.hasScenarioTimer()) {
          scenarioTimeRemaining = sim.objectivesManager.getScenarioTimeRemaining();
        }
      }
    } catch (error) {
      // SimulationManager or ObjectivesManager not available yet - this is expected during initialization
      console.debug('ObjectivesManager not available when building state:', error);
      objectiveStates = undefined;
    }

    // Get ops log state if available
    let opsLogState: OpsLogState | undefined;
    try {
      if (OpsLogManager.isInitialized()) {
        opsLogState = OpsLogManager.getInstance().getState();
      }
    } catch (error) {
      console.debug('OpsLogManager not available when building state:', error);
    }

    return {
      schemaVersion: SAVE_SCHEMA_VERSION,
      objectiveStates,
      scenarioTimeRemaining,
      opsLogState,
      managerStates: collectManagerStatesViaHook(),
      groundStationStates: this.groundStations.map(savedStation),
      equipment: {
        spectrumAnalyzersState: this.equipment.spectrumAnalyzers?.map((sa) => sa.state),
        antennasState: this.equipment.antennas?.map((a) => a.state),
        rfFrontEndsState: this.equipment.rfFrontEnds?.map((rf) => rf.saveState),
        transmittersState: this.equipment.transmitters?.map((tx) => tx.state),
        receiversState: this.equipment.receivers?.map((rx) => rx.state),
      },
    };
  }

  /**
   * Sync equipment from storage state
   */
  private syncFromStorage(stored: AppState): void {
    if (!this.equipment || !stored.equipment) {
      return;
    }

    let state: AppState;
    try {
      state = migrateSave(stored);
    } catch (error) {
      if (!(error instanceof NewerSaveError)) throw error;
      // Another tab runs a newer version. This copy only mirrors the running mission, so do without it.
      Logger.warn('Stored equipment state ignored:', error.message);
      return;
    }

    if (state.groundStationStates) {
      state.groundStationStates.forEach((gsState: GroundStationState, index: number) => {
        if (this.groundStations[index]) {
          this.groundStations[index].sync(gsState);
        }
      });
    }

    // Sync Spectrum Analyzers
    if (state.equipment.spectrumAnalyzersState) {
      state.equipment.spectrumAnalyzersState.forEach((storedSa: RealTimeSpectrumAnalyzerState, index: number) => {
        if (this.equipment.spectrumAnalyzers[index]) {
          this.equipment.spectrumAnalyzers[index].sync(storedSa);
        }
      });
    }

    // Sync Antennas
    if (state.equipment.antennasState) {
      state.equipment.antennasState.forEach((antennaData: AntennaState, index: number) => {
        if (this.equipment.antennas[index]) {
          this.equipment.antennas[index].sync(antennaData);
        }
      });
    }

    // Sync Transmitters
    if (state.equipment.transmittersState) {
      state.equipment.transmittersState.forEach((txData: TransmitterState, index: number) => {
        if (this.equipment.transmitters[index]) {
          this.equipment.transmitters[index].sync(txData);
        }
      });
    }

    // Sync Receivers
    if (state.equipment.receiversState) {
      state.equipment.receiversState.forEach((rxData: ReceiverState, index: number) => {
        if (this.equipment.receivers[index]) {
          this.equipment.receivers[index].sync(rxData);
        }
      });
    }

    // Sync RF Front Ends
    if (state.equipment.rfFrontEndsState) {
      state.equipment.rfFrontEndsState.forEach((rfData: RFFrontEndState, index: number) => {
        if (this.equipment.rfFrontEnds[index]) {
          this.equipment.rfFrontEnds[index].sync(rfData);
        }
      });
    }

    // Sync Objective States if available
    if (state.objectiveStates && state.objectiveStates.length > 0) {
      try {
        // Lazy require, not a static import: simulation-manager reaches back here via
        // progress-save-manager -> storage -> sync-manager, so importing it at module
        // scope would be a circular import.
        // biome-ignore lint/style/noCommonJs: breaks a real import cycle; see above.
        const { SimulationManager } = require('../simulation/simulation-manager');
        const sim = SimulationManager.getInstance();
        if (sim?.objectivesManager) {
          sim.objectivesManager.restoreState(state.objectiveStates, state.scenarioTimeRemaining);
        }
      } catch (error) {
        console.debug('ObjectivesManager not available when syncing from storage:', error);
      }
    }

    // Sync Ops Log State if available
    if (state.opsLogState) {
      try {
        if (OpsLogManager.isInitialized()) {
          OpsLogManager.getInstance().restoreState(state.opsLogState);
        }
      } catch (error) {
        console.debug('OpsLogManager not available when syncing from storage:', error);
      }
    }
  }
}

/**
 * AppState interface (should match your existing type)
 */
export interface AppState {
  /** Shape of this save, see save-schema.ts. Saves from before versions existed have none. */
  schemaVersion?: number;
  objectiveStates?: ObjectiveState[];
  scenarioTimeRemaining?: number;
  opsLogState?: OpsLogState;
  /** Operator-facing manager state (Phase 35 rt-s24-F4); absent in older checkpoints */
  managerStates?: ManagerStates;
  groundStationStates?: GroundStationState[];
  equipment?: {
    spectrumAnalyzersState?: RealTimeSpectrumAnalyzerState[];
    rfFrontEndsState?: RFFrontEndState[];
    antennasState?: AntennaState[];
    transmittersState?: TransmitterState[];
    receiversState?: ReceiverState[];
  };
}

/** A station's state with each front end's device memory, so a restored chain picks up its pending locks and timers */
function savedStation(gs: GroundStation): GroundStationState {
  return { ...gs.state, equipment: { ...gs.state.equipment, rfFrontEnds: gs.rfFrontEnds.map((rf) => rf.saveState) } };
}
