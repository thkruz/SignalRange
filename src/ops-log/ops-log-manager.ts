/**
 * @file OpsLogManager - Manages operations log for scenario sessions
 * @description Singleton that tracks user actions with fictional timestamps,
 * loads previous shift entries from scenario data, and persists across checkpoints.
 */

import { EventBus } from '@app/events/event-bus';
import { Events, SimulatedTimeTickData } from '@app/events/events';
import { SimClock } from '@app/simulation/sim-clock';
import { Milliseconds } from 'ootk';
import { OpsLogEntry, OpsLogState, PreviousShiftLogEntry } from './ops-log-types';

/** Month abbreviations for military datetime format */
const MONTH_ABBREVS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Developer/E2E clock hooks installed on window while a scenario is loaded. */
interface SimClockDevHooks {
  advanceClock?: (deltaMs: number) => void;
  simClockMs?: () => number;
  missionElapsedMs?: () => number;
  missionSkippedMs?: () => number;
  simRunMs?: () => number;
}

/** Longer than any mission, time skips included */
const MAX_MISSION_MS = 3 * 24 * 3600 * 1000;

/**
 * Manages operations logging for scenario-based simulations
 */
export class OpsLogManager {
  private static instance_: OpsLogManager | null = null;

  private readonly entries_: OpsLogEntry[] = [];
  private readonly eventBus_: EventBus;
  private readonly boundUpdateHandler_: (dt: Milliseconds) => void;

  /** Last whole second value for detecting second boundary crossings */
  private lastWholeSecond_: number = 0;

  private constructor(startWallTime: string = '12:00:00', startDate: string = '2026-01-01', previousShiftLogs: PreviousShiftLogEntry[] = []) {
    this.eventBus_ = EventBus.getInstance();

    // The scenario clock starts at the authored date/time, paused until the
    // scenario unlocks (ObjectivesManager resumes it)
    SimClock.startScenario(this.parseDateTime_(startDate, startWallTime));
    this.lastWholeSecond_ = Math.floor(SimClock.nowMs() / 1000);

    // Load previous shift entries
    for (const log of previousShiftLogs) {
      this.entries_.push({
        timestamp: log.timestamp,
        message: log.entry,
        category: 'previous-shift',
        source: log.source,
      });
    }

    // Subscribe to update loop for clock advancement
    this.boundUpdateHandler_ = this.handleUpdate_.bind(this);
    this.eventBus_.on(Events.UPDATE, this.boundUpdateHandler_);

    // Developer/E2E hooks (see advanceClock JSDoc); same pattern as
    // window.debugSignalPath in RFFrontEndCore. The readers let a spec assert
    // that an operator time skip moved the scenario clock.
    if (__DEV_HOOKS__) {
      const devHooks = window as unknown as SimClockDevHooks;

      devHooks.advanceClock = this.advanceClock.bind(this);
      devHooks.simClockMs = () => SimClock.nowMs();
      devHooks.missionElapsedMs = () => SimClock.scenarioElapsedMs();
      devHooks.missionSkippedMs = () => SimClock.skippedMs();
      // Run time keeps counting while a brief or quiz holds scenario time (e2e test clock checks)
      devHooks.simRunMs = () => SimClock.runMs();
    }

    // Emit initial time tick
    this.emitTimeTick_();
  }

  /**
   * Initialize the OpsLogManager with scenario data
   * @param startWallTime Fictional start time in "HH:MM:SS" format (default "12:00:00")
   * @param startDate Fictional start date in "YYYY-MM-DD" format (default "2025-01-01")
   * @param previousShiftLogs Array of previous shift log entries from scenario
   */
  static initialize(startWallTime?: string, startDate?: string, previousShiftLogs?: PreviousShiftLogEntry[]): OpsLogManager {
    if (OpsLogManager.instance_) {
      console.warn('OpsLogManager already initialized. Destroying previous instance.');
      OpsLogManager.destroy();
    }
    OpsLogManager.instance_ = new OpsLogManager(startWallTime, startDate, previousShiftLogs);
    return OpsLogManager.instance_;
  }

  /**
   * Get the singleton instance (must be initialized first)
   */
  static getInstance(): OpsLogManager {
    if (!OpsLogManager.instance_) {
      throw new Error('OpsLogManager not initialized. Call initialize() first.');
    }
    return OpsLogManager.instance_;
  }

  /**
   * Check if the OpsLogManager has been initialized
   */
  static isInitialized(): boolean {
    return OpsLogManager.instance_ !== null;
  }

  /**
   * Destroy the OpsLogManager and clean up
   */
  static destroy(): void {
    if (OpsLogManager.instance_) {
      OpsLogManager.instance_.eventBus_.off(Events.UPDATE, OpsLogManager.instance_.boundUpdateHandler_);
      if (__DEV_HOOKS__) {
        const devHooks = window as unknown as SimClockDevHooks;

        delete devHooks.advanceClock;
        delete devHooks.simClockMs;
        delete devHooks.missionElapsedMs;
        delete devHooks.missionSkippedMs;
        delete devHooks.simRunMs;
      }
      OpsLogManager.instance_ = null;
    }
  }

  /**
   * Pause simulated time advancement
   * Called when quiz is passed, scenario fails, or completes
   */
  pause(): void {
    SimClock.pause('scenario');
  }

  /**
   * Resume simulated time advancement
   * Called when quiz is completed
   */
  resume(): void {
    SimClock.resume('scenario');
  }

  /**
   * Check if simulated time is currently paused
   */
  isPaused(): boolean {
    return SimClock.isPaused('scenario');
  }

  /**
   * Log a new entry with the current fictional timestamp
   * @param message The log message
   * @param category Optional category for filtering/styling
   * @param source Optional source identifier
   */
  log(message: string, category: OpsLogEntry['category'] = 'action', source?: string): OpsLogEntry {
    const entry: OpsLogEntry = {
      timestamp: this.formatTimeOnly_(SimClock.nowMs()),
      message,
      category,
      source,
      timeMs: SimClock.nowMs(),
    };
    this.entries_.push(entry);

    // Emit event for UI updates
    this.eventBus_.emit(Events.OPS_LOG_ENTRY_ADDED, entry);
    return entry;
  }

  /**
   * Rewrite the text of an entry already in the log, keeping its timestamp.
   * One antenna command arrives as two state events (the mode, then the
   * target's beacon frequency); the second completes the first line instead
   * of writing a near-copy (nats-r5-s02-F1). Re-emits OPS_LOG_ENTRY_ADDED so
   * an open log re-renders.
   * @param entry an entry from getEntries()
   * @param message the new text
   */
  amend(entry: OpsLogEntry, message: string): void {
    if (!this.entries_.includes(entry)) return;
    entry.message = message;
    this.eventBus_.emit(Events.OPS_LOG_ENTRY_ADDED, entry);
  }

  /**
   * Get all log entries (previous shift + current session)
   */
  getEntries(): readonly OpsLogEntry[] {
    return this.entries_;
  }

  /**
   * Get current fictional time in military datetime format
   * e.g., "15 MAR 2025 22:05:15"
   */
  getCurrentTimeFormatted(): string {
    return this.formatMilitaryDateTime_(SimClock.nowMs());
  }

  /**
   * Get current simulated timestamp in milliseconds
   */
  getCurrentTimestampMs(): number {
    return SimClock.nowMs();
  }

  /**
   * Get serializable state for checkpoint persistence
   */
  getState(): OpsLogState {
    return {
      entries: [...this.entries_],
      currentTimestampMs: SimClock.nowMs(),
    };
  }

  /**
   * Restore state from checkpoint
   * @param state Previously saved OpsLogState
   */
  restoreState(state: OpsLogState): void {
    this.entries_.length = 0;
    this.entries_.push(...state.entries);
    const startMs = SimClock.nowMs() - SimClock.scenarioElapsedMs();
    const elapsedMs = state.currentTimestampMs - startMs;
    // The date of a mission can change after a save. Its time is then days away from the mission, and no event on the
    // clock would ever come, so the clock begins again
    const nowMs = elapsedMs >= 0 && elapsedMs < MAX_MISSION_MS ? state.currentTimestampMs : startMs;
    SimClock.setScenarioNowMs(nowMs);
    this.lastWholeSecond_ = Math.floor(nowMs / 1000);
    // Reset pause state on restore - ObjectivesManager controls pause state
    SimClock.resume('scenario');

    // Emit time tick after restore
    this.emitTimeTick_();
  }

  /**
   * Skip the scenario clock forward by deltaMs in a single step.
   *
   * Used by TimeSkipController (in chunks) and exposed as the developer/E2E
   * hook window.advanceClock: LEO pass scenarios put objectives many
   * sim-minutes apart, so tests jump the clock instead of waiting. Orbits and
   * every mission-elapsed schedule move together (one clock); objective
   * countdowns do not - they are decremented state, see
   * ObjectivesManager.applyTimeSkip(). A scenario with objectives replaces
   * the hook with one that burns them too (ObjectivesManager constructor).
   */
  advanceClock(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      return;
    }

    SimClock.skip(deltaMs);

    const currentWholeSecond = Math.floor(SimClock.nowMs() / 1000);
    if (currentWholeSecond > this.lastWholeSecond_) {
      this.lastWholeSecond_ = currentWholeSecond;
    }
    this.emitTimeTick_();
  }

  /**
   * Handle simulation update - SimulationManager has already stepped the
   * clock; emit a tick when scenario time crosses a whole second
   */
  private handleUpdate_(_dt: Milliseconds): void {
    const currentWholeSecond = Math.floor(SimClock.nowMs() / 1000);
    if (currentWholeSecond > this.lastWholeSecond_) {
      this.lastWholeSecond_ = currentWholeSecond;
      this.emitTimeTick_();
    }
  }

  /**
   * Emit a SIMULATED_TIME_TICK event with current time
   */
  private emitTimeTick_(): void {
    const tickData: SimulatedTimeTickData = {
      timeFormatted: this.formatMilitaryDateTime_(SimClock.nowMs()),
      timestampMs: SimClock.nowMs(),
    };
    this.eventBus_.emit(Events.SIMULATED_TIME_TICK, tickData);
  }

  /**
   * Parse date (YYYY-MM-DD) and time (HH:MM:SS) into a Unix timestamp in milliseconds
   */
  private parseDateTime_(dateStr: string, timeStr: string): number {
    const dateParts = dateStr.split('-').map(Number);
    const timeParts = timeStr.split(':').map(Number);

    const year = dateParts[0] || 2025;
    const month = (dateParts[1] || 1) - 1; // JS months are 0-indexed
    const day = dateParts[2] || 1;
    const hours = timeParts[0] || 0;
    const minutes = timeParts[1] || 0;
    const seconds = timeParts[2] || 0;

    // Create date in UTC to avoid timezone issues
    return Date.UTC(year, month, day, hours, minutes, seconds);
  }

  /**
   * Format timestamp as military datetime string
   * e.g., "15 MAR 2025 22:05:15"
   */
  private formatMilitaryDateTime_(timestampMs: number): string {
    const date = new Date(timestampMs);
    const day = date.getUTCDate().toString().padStart(2, '0');
    const month = MONTH_ABBREVS[date.getUTCMonth()];
    const year = date.getUTCFullYear();
    const h = date.getUTCHours().toString().padStart(2, '0');
    const m = date.getUTCMinutes().toString().padStart(2, '0');
    const s = date.getUTCSeconds().toString().padStart(2, '0');
    return `${day} ${month} ${year} ${h}:${m}:${s}`;
  }

  /**
   * Format timestamp as time-only string (HH:MM:SS) for log entries
   */
  private formatTimeOnly_(timestampMs: number): string {
    const date = new Date(timestampMs);
    const h = date.getUTCHours().toString().padStart(2, '0');
    const m = date.getUTCMinutes().toString().padStart(2, '0');
    const s = date.getUTCSeconds().toString().padStart(2, '0');
    return `${h}:${m}:${s}`;
  }
}
