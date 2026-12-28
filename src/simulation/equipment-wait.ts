import type { AntennaCore } from '@app/equipment/antenna/antenna-core';
import type { LNBModuleCore } from '@app/equipment/rf-front-end/lnb-module/lnb-module-core';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { HardwareFaultManager } from '@app/faults/hardware-fault-manager';
import { InterferenceManager } from '@app/interference/interference-manager';
import { CountdownHold } from '@app/objectives/countdown-hold';
import type { SimulationSettings } from '@app/scenario-manager';
import { ScenarioDialogManager } from '@app/scenarios/scenario-dialog-manager';
import { DEFAULT_MAX_RATE_DEG_S } from '@klgs/equipment';
import { SimClock } from './sim-clock';

export function lnbRemainingMs(lnb: LNBModuleCore): number {
  if (!lnb.isLivePowered || lnb.isThermallyStable()) return 0;
  const { thermalStabilizationTime, noiseTemperatureStabilizationTime } = lnb.state;
  return Math.max(0, Math.max(thermalStabilizationTime, noiseTemperatureStabilizationTime) - lnb.secondsSincePowerOn) * 1000;
}

/** The axes move together. Use an estimate only for the offer and progress, never for deciding arrival. */
export function antennaRemainingMs(antenna: AntennaCore): number {
  const s = antenna.state;
  if (!antenna.isLivePowered || !s.isOperational || s.isAcuAutomationFaulted || !s.isSlewing || s.trackingMode !== 'program-track' || s.targetSatelliteId === null) return 0;
  const delta = Math.abs(s.targetAzimuth - s.azimuth) % 360;
  const travel = Math.max(Math.min(delta, 360 - delta), Math.abs(s.targetElevation - s.elevation));
  return (1000 * travel) / (antenna.config.maxRate_deg_s ?? DEFAULT_MAX_RATE_DEG_S);
}

export const LONG_MOVE_MS = 20_000;

const interruptions = [
  Events.SCENARIO_TIME_EXPIRED,
  Events.DIALOG_HISTORY_CHANGED,
  Events.QUIZ_SHOW,
  Events.WEATHER_EVENT_STARTED,
  Events.WEATHER_EVENT_ENDED,
  Events.FAULT_CHANGED,
  Events.OBJECTIVE_ACTIVATED,
] as const;

/** Stop at the next scheduled boundary even if the corresponding panel isn't open. */
function nextBoundary(settings: SimulationSettings): number {
  const now = SimClock.scenarioElapsedMs();
  let next = Infinity;
  const consider = (seconds?: number | null) => {
    if (seconds != null && seconds * 1000 > now) next = Math.min(next, seconds * 1000);
  };
  for (const contact of settings.contactSchedule?.contacts ?? []) {
    consider(contact.windowStartS);
    consider(contact.windowEndS);
  }
  consider(settings.commanding?.windowStartS);
  consider(settings.commanding?.windowEndS);
  for (const event of settings.spaceEvents ?? []) consider(event.maneuverAtS);
  for (const event of settings.security?.events ?? []) if (!event.startAfterObjectiveId) consider(event.timeS);

  for (const event of settings.weatherEvents ?? []) if (!event.startAfterObjectiveId) consider(event.startTime);
  for (const event of settings.hardwareFaultEvents ?? []) {
    const schedule = HardwareFaultManager.isInitialized() ? HardwareFaultManager.getInstance().getEventScheduleS(event.id) : null;
    consider(schedule?.startS ?? (event.startAfterObjectiveId ? null : event.startTime));
    consider(schedule?.endS);
  }
  if (InterferenceManager.isInitialized()) {
    const manager = InterferenceManager.getInstance();
    for (const event of manager.getEvents()) {
      consider(manager.startS(event));
      consider(manager.endS(event));
    }
  }
  return next;
}

export function equipmentBlocked(): boolean {
  return CountdownHold.isHeld() || ScenarioDialogManager.hasPendingClips() || SimClock.isPaused('quiz') || SimClock.isPaused('scenario');
}

export class EquipmentWait {
  private readonly boundary_: number;
  private interrupted_ = false;
  private readonly stop_ = () => {
    this.interrupted_ = true;
  };

  constructor(
    settings: SimulationSettings,
    readonly label: string,
    readonly ready: () => boolean,
    readonly running: () => boolean
  ) {
    this.boundary_ = nextBoundary(settings);
    for (const event of interruptions) EventBus.getInstance().on(event, this.stop_);
  }

  get interrupted(): boolean {
    return this.interrupted_ || equipmentBlocked() || SimClock.scenarioElapsedMs() >= this.boundary_;
  }

  dispose(): void {
    for (const event of interruptions) EventBus.getInstance().off(event, this.stop_);
  }
}
