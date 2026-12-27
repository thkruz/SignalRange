/**
 * @file HardwareFaultManager - Scheduled equipment faults from scenario data
 * @description Reads settings.hardwareFaultEvents and, at each event's
 * mission-clock time, trips the named piece of equipment on the named station.
 *
 * Targets:
 * - `tx-modem` (default, Campaign 4 origin): the transmit modem faults and
 *   stops radiating, so a jam drops and the operator fails over to a backup
 *   string. Faulting a modem is enough to remove it from the RF chain - the BUC
 *   only pulls modems that are transmitting AND not faulted.
 * - `buc-overtemp` (phase 16, E3; physical since 19.6): the BUC's cooling
 *   degrades. `params.coolingFactor` multiplies its thermal resistance (a slow
 *   fan: every watt it dissipates lifts it further, so less drive is the fix);
 *   `params.excessCurrentA` adds supply current from a failing stage (more
 *   amps and more heat); `params.deltaC` is a flat extra offset. With none of
 *   the three, the legacy 40 degC offset. `params.startTemperatureC` jumps the
 *   reading at once for a mid-window trip; `duration` ends the excursion.
 * - `gpsdo-gnss-loss` (E3): the GNSS signal drops with the switch still up - the
 *   receiver enters holdover on its oscillator. `duration` is when the signal
 *   returns and the reference re-locks.
 * - `crypto-key-mismatch` (E3): the crypto module's key goes to Mismatch
 *   (decrypt and auth-tag fail) until the operator re-keys. The crypto module is
 *   one per app, so `groundStationId` is informational for this target.
 *
 * Faults fire once. Started only when settings.hardwareFaultEvents is
 * non-empty, so legacy campaigns never instantiate it.
 */

import { CryptoModule } from '@app/equipment/crypto';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { ObjectiveAnchors } from '@app/objectives/objective-anchor';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { OpsLogManager } from '@app/ops-log/ops-log-manager';
import { ScenarioManager } from '@app/scenario-manager';
import { missionNowMs } from '@app/simulation/mission-clock';
import { SimulationManager } from '@app/simulation/simulation-manager';
import type { HardwareFaultSnapshot } from '@app/sync/manager-state-types';

export type HardwareFaultTarget = 'tx-modem' | 'buc-overtemp' | 'gpsdo-gnss-loss' | 'crypto-key-mismatch';

export interface HardwareFaultEventConfig {
  id: string;
  groundStationId: string;
  /** What trips. Default: 'tx-modem' */
  target?: HardwareFaultTarget;
  /** Transmitter case index (default 0), tx-modem only */
  transmitterIndex?: number;
  /** Modem number (1-4) that faults, tx-modem only */
  modemNumber?: number;
  /** RF front-end index (default 0), buc-overtemp / gpsdo-gnss-loss */
  rfFrontEndIndex?: number;
  /** Seconds since mission start (or since startAfterObjectiveId is live) when the fault trips */
  startTime: number;
  /** Anchor the trip to an objective (see objective-anchor.ts) */
  startAfterObjectiveId?: string;
  /**
   * Clear a timed fault endOffsetS after this objective is live, instead of
   * after `duration` (see objective-anchor.ts). Until then it holds.
   */
  endAfterObjectiveId?: string;
  /** Seconds after endAfterObjectiveId is live that the fault clears (default 0) */
  endOffsetS?: number;
  /** Seconds the fault lasts before it clears itself; absent = until the operator acts */
  duration?: number;
  params?: {
    /** buc-overtemp: extra degC the BUC settles above its normal target (default 40 when no other param is set) */
    deltaC?: number;
    /** buc-overtemp: thermal resistance multiplier (degraded fan/heatsink), >= 1 */
    coolingFactor?: number;
    /** buc-overtemp: extra supply current from a failing stage, A */
    excessCurrentA?: number;
    /** buc-overtemp: set the temperature reading to this at trip time */
    startTemperatureC?: number;
  };
  /** Written to the ops log when the fault trips (omit to keep the fault silent) */
  label?: string;
}

const DEFAULT_OVERTEMP_DELTA_C = 40;

export class HardwareFaultManager {
  private static instance_: HardwareFaultManager | null = null;

  private readonly events_: HardwareFaultEventConfig[];
  private readonly missionStartTime_: number;
  private readonly anchors_: ObjectiveAnchors;
  /** Event ids whose fault has already been tripped (fire once) */
  private readonly trippedIds_ = new Set<string>();
  /** Event ids whose timed fault has already cleared */
  private readonly clearedIds_ = new Set<string>();
  private readonly boundUpdateHandler_: () => void;

  private constructor() {
    this.missionStartTime_ = missionNowMs();
    this.boundUpdateHandler_ = this.update_.bind(this);
    this.events_ = (ScenarioManager.getInstance().settings.hardwareFaultEvents as HardwareFaultEventConfig[] | undefined) ?? [];
    this.anchors_ = new ObjectiveAnchors(this.events_.flatMap((e) => [e.startAfterObjectiveId, e.endAfterObjectiveId]));
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
  }

  static getInstance(): HardwareFaultManager {
    this.instance_ ??= new HardwareFaultManager();

    return this.instance_;
  }

  static isInitialized(): boolean {
    return this.instance_ !== null;
  }

  static destroy(): void {
    if (this.instance_) {
      EventBus.getInstance().off(Events.UPDATE, this.instance_.boundUpdateHandler_);
      this.instance_ = null;
    }
  }

  /** Snapshot for a checkpoint: what has tripped and cleared, and when each anchor went live. */
  getState(): HardwareFaultSnapshot {
    const active = this.events_.filter((event) => this.trippedIds_.has(event.id) && this.isEffectActive_(event)).map((event) => event.id);
    return { tripped: [...this.trippedIds_], cleared: [...this.clearedIds_], anchors: this.anchors_.getState(), active };
  }

  private isEffectActive_(event: HardwareFaultEventConfig): boolean {
    if (event.target === 'crypto-key-mismatch') return CryptoModule.getInstance().state?.keyStatus === 'Mismatch';
    if ((event.target ?? 'tx-modem') === 'tx-modem') {
      const gs = SimulationManager.getInstance().groundStations.find((station) => station.state.id === event.groundStationId);
      return gs?.transmitters[event.transmitterIndex ?? 0]?.state.modems.find((modem) => modem.modem_number === (event.modemNumber ?? 1))?.isFaulted === true;
    }
    return !this.clearedIds_.has(event.id);
  }

  /**
   * Restore a snapshot (checkpoint path only). Faults that already tripped must not trip again
   * after the clock jump, and cleared ones stay cleared. A timed fault that tripped and has not
   * cleared is applied again, because its effect is not otherwise part of the saved equipment.
   * Event ids this scenario does not define are ignored.
   */
  restoreState(snapshot: HardwareFaultSnapshot | undefined): void {
    if (!snapshot) {
      return;
    }
    const known = new Set(this.events_.map((e) => e.id));
    this.trippedIds_.clear();
    this.clearedIds_.clear();
    for (const id of snapshot.tripped ?? []) {
      if (known.has(id)) this.trippedIds_.add(id);
    }
    for (const id of snapshot.cleared ?? []) {
      if (known.has(id) && this.trippedIds_.has(id)) this.clearedIds_.add(id);
    }
    this.anchors_.restoreState(snapshot.anchors);
    for (const event of this.events_) {
      const target = event.target ?? 'tx-modem';
      // Old snapshots rely on hydrated modem/crypto state; history alone cannot
      // distinguish a repaired unit from an active fault.
      const active = snapshot.active?.includes(event.id) ?? (target === 'buc-overtemp' || target === 'gpsdo-gnss-loss');
      if (
        this.trippedIds_.has(event.id) &&
        !this.clearedIds_.has(event.id) &&
        active &&
        ((target !== 'tx-modem' && target !== 'crypto-key-mismatch') || !this.isEffectActive_(event))
      ) {
        this.trip_(event, true);
      }
    }
  }

  /** Whether the given event's fault has tripped */
  isTripped(eventId: string): boolean {
    return this.trippedIds_.has(eventId);
  }

  /** Whether the given event tripped and has since cleared (timed faults only) */
  isCleared(eventId: string): boolean {
    return this.clearedIds_.has(eventId);
  }

  /**
   * Mission-elapsed start and end seconds of a fault, for the event-time ledger
   * (`event:<id>:start` / `:end`). Null for an unknown id, or while its anchor
   * objective has not gone live; `endS` is null while the fault holds until the operator acts.
   */
  getEventScheduleS(eventId: string): { startS: number; endS: number | null } | null {
    const event = this.events_.find((e) => e.id === eventId);
    if (!event) return null;
    const startS = this.anchors_.atS(event.startTime, event.startAfterObjectiveId);
    if (!Number.isFinite(startS)) return null;
    const endS = this.endS_(event, startS);

    return { startS, endS: Number.isFinite(endS) ? endS : null };
  }

  private update_(): void {
    if (this.events_.length === 0) {
      return;
    }
    const elapsed = (missionNowMs() - this.missionStartTime_) / 1000;
    this.anchors_.poll(elapsed);

    for (const event of this.events_) {
      const start = this.anchors_.atS(event.startTime, event.startAfterObjectiveId);
      if (!this.trippedIds_.has(event.id)) {
        if (elapsed >= start && ObjectivesManager.runScriptedEvent(() => this.trip_(event))) {
          this.trippedIds_.add(event.id);
          if (event.label && OpsLogManager.isInitialized()) {
            OpsLogManager.getInstance().log(event.label, 'alert', event.groundStationId);
          }
        }
        continue;
      }

      if (!this.clearedIds_.has(event.id) && elapsed >= this.endS_(event, start)) {
        ObjectivesManager.runScriptedEvent(() => this.clear_(event));
        this.clearedIds_.add(event.id);
      }
    }
  }

  /** Mission-elapsed second a timed fault clears (Infinity = holds until the operator acts, or while an anchor waits) */
  private endS_(event: HardwareFaultEventConfig, startS: number): number {
    if (event.endAfterObjectiveId !== undefined) {
      return this.anchors_.atS(event.endOffsetS ?? 0, event.endAfterObjectiveId);
    }
    return event.duration === undefined ? Number.POSITIVE_INFINITY : startS + event.duration;
  }

  /** Apply the fault. Returns false when the target equipment does not exist yet. */
  private trip_(event: HardwareFaultEventConfig, isReapply = false): boolean {
    const sim = SimulationManager.getInstance();
    const gs = sim.groundStations.find((g) => g.state.id === event.groundStationId);

    switch (event.target ?? 'tx-modem') {
      case 'tx-modem': {
        const tx = gs?.transmitters[event.transmitterIndex ?? 0];
        const modem = tx?.state.modems.find((m) => m.modem_number === (event.modemNumber ?? 1));
        if (!modem) {
          return false;
        }
        // Trip the primary string: fault it and drop transmission so the jam stops
        modem.isFaulted = true;
        modem.isTransmitting = false;
        modem.isTransmittingSwitchUp = false;
        return true;
      }

      case 'buc-overtemp': {
        const buc = gs?.rfFrontEnds[event.rfFrontEndIndex ?? 0]?.bucModule;
        if (!buc) {
          return false;
        }
        const { deltaC, coolingFactor, excessCurrentA } = event.params ?? {};
        const physical = coolingFactor !== undefined || excessCurrentA !== undefined;
        buc.setThermalOffset(deltaC ?? (physical ? 0 : DEFAULT_OVERTEMP_DELTA_C));
        buc.setCoolingFactor(coolingFactor ?? 1);
        buc.setExcessCurrent(excessCurrentA ?? 0);
        if (!isReapply && event.params?.startTemperatureC !== undefined) {
          buc.setTemperature(event.params.startTemperatureC);
        }
        return true;
      }

      case 'gpsdo-gnss-loss': {
        const gpsdo = gs?.rfFrontEnds[event.rfFrontEndIndex ?? 0]?.gpsdoModule;
        if (!gpsdo) {
          return false;
        }
        gpsdo.setGnssSignalPresent(false);
        return true;
      }

      case 'crypto-key-mismatch': {
        CryptoModule.getInstance().injectKeyMismatch();
        return true;
      }

      default:
        return false;
    }
  }

  /** End a timed fault. tx-modem and crypto faults are cleared by the operator, not by time. */
  private clear_(event: HardwareFaultEventConfig): void {
    const gs = SimulationManager.getInstance().groundStations.find((g) => g.state.id === event.groundStationId);
    const rfFrontEnd = gs?.rfFrontEnds[event.rfFrontEndIndex ?? 0];

    switch (event.target ?? 'tx-modem') {
      case 'buc-overtemp':
        rfFrontEnd?.bucModule.setThermalOffset(0);
        rfFrontEnd?.bucModule.setCoolingFactor(1);
        rfFrontEnd?.bucModule.setExcessCurrent(0);
        break;
      case 'gpsdo-gnss-loss':
        rfFrontEnd?.gpsdoModule.setGnssSignalPresent(true);
        break;
      default:
        break;
    }
  }
}
