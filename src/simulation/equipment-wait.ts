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

/** What ends a wait early, in the words of the operations log */
const interruptions = [
  [Events.SCENARIO_TIME_EXPIRED, 'time is up'],
  [Events.DIALOG_HISTORY_CHANGED, 'a message came in'],
  [Events.QUIZ_SHOW, 'a question is waiting'],
  [Events.WEATHER_EVENT_STARTED, 'the weather changed'],
  [Events.WEATHER_EVENT_ENDED, 'the weather changed'],
  [Events.FAULT_CHANGED, 'the equipment status changed'],
  [Events.OBJECTIVE_ACTIVATED, 'a new task started'],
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
  private reason_: string | null = null;
  private readonly stops_ = interruptions.map(([event, words]) => ({
    event,
    stop: () => {
      this.reason_ ??= words;
    },
  }));

  constructor(
    settings: SimulationSettings,
    readonly label: string,
    readonly ready: () => boolean,
    readonly running: () => boolean
  ) {
    this.boundary_ = nextBoundary(settings);
    for (const { event, stop } of this.stops_) EventBus.getInstance().on(event, stop);
  }

  get interrupted(): boolean {
    return this.interruption !== null;
  }

  /** Why the wait has to stop now, for the operations log; null while it may go on */
  get interruption(): string | null {
    if (this.reason_) return this.reason_;
    if (equipmentBlocked()) return 'a message came in';

    return SimClock.scenarioElapsedMs() >= this.boundary_ ? 'a scheduled event is due' : null;
  }

  dispose(): void {
    for (const { event, stop } of this.stops_) EventBus.getInstance().off(event, stop);
  }
}
