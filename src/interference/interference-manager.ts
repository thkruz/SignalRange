/**
 * @file InterferenceManager - Scheduled, time-windowed RF interference
 * @description Two delivery paths, selected per event by `path`:
 * - 'transponder' (default): injects at the satellite's uplink
 *   (externalSignal), so the transponder relays the interferer to EVERY
 *   receiving station - uplink interference/jamming.
 * - 'terrestrial' (Campaign 3+): a ground-based emitter received directly by
 *   station antennas (bearing + off-axis pattern, no Doppler) - local RFI,
 *   fake beacons, GPS spoofers. Appears only at stations that can hear it.
 *
 * Scenarios configure via `settings.interferenceEvents`. The windowed on/off
 * pattern is the training signal: deliberate interference has a duty cycle;
 * accidents are continuous or random.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { ObjectiveAnchors } from '@app/objectives/objective-anchor';
import { ScenarioManager } from '@app/scenario-manager';
import { SignalOrigin } from '@app/signal-origin';
import { missionNowMs } from '@app/simulation/mission-clock';
import { SimulationManager } from '@app/simulation/simulation-manager';
import type { InterferenceSnapshot } from '@app/sync/manager-state-types';
import type { dBi, dBm, FECType, Hertz, ModulationType, RfFrequency, RfSignal } from '@app/types';
import type { Milliseconds } from 'ootk';

/**
 * Ground-truth location of a terrestrial interference source (Campaign 5+).
 * Never rendered to the player directly - it drives geolocation measurement
 * synthesis and objective grading only.
 */
export interface EmitterGroundTruth {
  /** WGS-84 latitude, degrees */
  latitude: number;
  /** WGS-84 longitude, degrees */
  longitude: number;
  /** Altitude above the WGS-84 ellipsoid, km. Default: 0 */
  altitudeKm?: number;
}

export interface InterferenceEventConfig {
  id: string;
  /**
   * NORAD ID of the satellite whose transponder relays the interferer.
   * Required for the (default) transponder path; ignored for terrestrial.
   */
  satelliteNoradId?: number;
  /** Interferer RF center frequency (uplink, Hz) */
  frequency: number;
  /** Interferer bandwidth (Hz) */
  bandwidth: number;
  /**
   * The interferer's EIRP, dBm, on both paths. Transponder path (since Phase
   * 19.3): uplinked over the satellite's reference slant range into the
   * transponder (was the power at the transponder input). Terrestrial path:
   * radiated toward the stations.
   */
  power: number;
  /** Polarization. Transponder path must match the victim transponder to route */
  polarization: 'H' | 'V' | 'RHCP' | 'LHCP';
  /** Seconds since mission start (or since startAfterObjectiveId is live) when the envelope opens */
  startTime: number;
  /** Anchor the envelope to an objective (see objective-anchor.ts) */
  startAfterObjectiveId?: string;
  /**
   * Close the envelope endOffsetS after this objective is live, instead of
   * after `duration` (see objective-anchor.ts). Until then it stays open.
   */
  endAfterObjectiveId?: string;
  /** Seconds after endAfterObjectiveId is live that the envelope closes (default 0) */
  endOffsetS?: number;
  /** Total envelope duration (s); on/off windows repeat inside it */
  duration: number;
  /** Window cycle period (s) */
  periodSeconds: number;
  /** Transmit-on time per period (s) */
  onSeconds: number;
  /**
   * Opt-in (Campaign 3+): how the interferer reaches the player.
   * - 'transponder' (default, and the behavior when absent): injected at the
   *   satellite's uplink and relayed to every receiving station.
   * - 'terrestrial': a ground-based emitter received DIRECTLY by station
   *   antennas via great-circle bearing and the antenna's off-axis pattern.
   *   No Doppler is applied - that absence is a diagnostic tell (a "satellite"
   *   signal that never drifts is transmitting from the ground). Requires
   *   `emitter`; `satelliteNoradId` is ignored.
   */
  path?: 'transponder' | 'terrestrial';
  /**
   * Opt-in (Campaign 5+): where on Earth the interferer transmits from.
   * For 'transponder' events it only drives geolocation observables; for
   * 'terrestrial' events it is REQUIRED - it is the physical signal source.
   */
  emitter?: EmitterGroundTruth;
}

/** A terrestrial event currently on the air (consumed by AntennaCore) */
export interface ActiveTerrestrialEmission {
  signalId: string;
  frequencyHz: number;
  bandwidthHz: number;
  polarization: 'H' | 'V' | 'RHCP' | 'LHCP';
  /** Emitter EIRP, dBm */
  eirpDbm: number;
  emitter: EmitterGroundTruth;
}

export class InterferenceManager {
  private static instance_: InterferenceManager | null = null;

  private events_: InterferenceEventConfig[] = [];
  private missionStartTime_ = 0;
  private anchors_: ObjectiveAnchors;
  /** Currently-injected signalIds (subset of events) */
  private readonly activeSignalIds_ = new Set<string>();
  /** Schedule overrides by event id (see forceEvent) */
  private readonly forced_ = new Map<string, boolean>();
  private readonly boundUpdateHandler_: (dt: Milliseconds) => void;

  private constructor() {
    this.missionStartTime_ = missionNowMs();
    this.boundUpdateHandler_ = this.update_.bind(this);
    this.events_ = ScenarioManager.getInstance().settings.interferenceEvents ?? [];
    this.anchors_ = new ObjectiveAnchors(this.events_.flatMap((e) => [e.startAfterObjectiveId, e.endAfterObjectiveId]));
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
  }

  static getInstance(): InterferenceManager {
    this.instance_ ??= new InterferenceManager();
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

  /** Whether the event's interferer is currently transmitting */
  isEventActive(eventId: string): boolean {
    return this.activeSignalIds_.has(InterferenceManager.signalIdFor(eventId));
  }

  /** Whether any declared interference event is transmitting right now */
  isAnyEventActive(): boolean {
    return this.activeSignalIds_.size > 0;
  }

  /**
   * Whether an event's envelope contains the current mission time - the
   * interferer is "in progress" even in the off phase of its duty cycle. A
   * forced event counts while forced on. This, not the instantaneous
   * radiating state, is what a decision about interference is graded on: a
   * jammer that cycles 60 s on / 30 s off is one incident, not thirty.
   */
  isEventInEnvelope(eventId: string): boolean {
    const event = this.events_.find((e) => e.id === eventId);
    if (!event) return false;
    const forced = this.forced_.get(event.id);
    if (forced !== undefined) return forced;
    const elapsed = this.elapsedS_();
    return elapsed >= this.startS(event) && elapsed < this.endS(event);
  }

  /**
   * Whether an event's envelope has closed: it opened at some point and the
   * mission clock is now past its end. A forced-on event has not ended.
   */
  hasEventEnded(eventId: string): boolean {
    const event = this.events_.find((e) => e.id === eventId);
    if (!event) return false;
    if (this.forced_.get(event.id) === true) return false;
    return this.elapsedS_() >= this.endS(event);
  }

  isAnyEventInEnvelope(): boolean {
    return this.events_.some((event) => this.isEventInEnvelope(event.id));
  }

  /**
   * Whether any event reaching the player by `path` is in its envelope. The
   * transponder / terrestrial split is the uplink-versus-downlink call: a
   * carrier relayed by the bird is heard by every station under it and the
   * correlator can fix it; one arriving at the dish directly is a problem
   * at the receive site and no satellite pair will ever correlate on it.
   */
  isAnyEventInEnvelopeVia(path: 'transponder' | 'terrestrial'): boolean {
    return this.events_.some((event) => (event.path ?? 'transponder') === path && this.isEventInEnvelope(event.id));
  }

  /** Every event the scenario declares */
  getEvents(): readonly InterferenceEventConfig[] {
    return this.events_;
  }

  /**
   * Override an event's schedule: `true` keeps it radiating, `false` keeps it
   * silent, `null` returns it to its scripted duty cycle. Used by decision
   * consequences; the next update applies it.
   */
  forceEvent(eventId: string, active: boolean | null): void {
    if (active === null) {
      this.forced_.delete(eventId);
    } else {
      this.forced_.set(eventId, active);
    }
  }

  /** Snapshot for a checkpoint: decision-forced overrides and when each anchor went live. */
  getState(): InterferenceSnapshot {
    return { forced: [...this.forced_], anchors: this.anchors_.getState() };
  }

  /** Restore a snapshot (checkpoint path only); event ids this scenario does not define are ignored. */
  restoreState(snapshot: InterferenceSnapshot | undefined): void {
    if (!snapshot) {
      return;
    }
    this.forced_.clear();
    for (const entry of snapshot.forced ?? []) {
      if (Array.isArray(entry) && typeof entry[1] === 'boolean' && this.events_.some((e) => e.id === entry[0])) {
        this.forced_.set(entry[0], entry[1]);
      }
    }
    this.anchors_.restoreState(snapshot.anchors);
  }

  isEventForced(eventId: string): boolean {
    return this.forced_.has(eventId);
  }

  /** Event config by id (undefined when the scenario doesn't declare it) */
  getEvent(eventId: string): InterferenceEventConfig | undefined {
    return this.events_.find((event) => event.id === eventId);
  }

  /** All events carrying geolocatable emitter ground truth (Campaign 5+) */
  getEventsWithEmitters(): InterferenceEventConfig[] {
    return this.events_.filter((event) => event.emitter !== undefined);
  }

  /**
   * Terrestrial events currently on the air (Campaign 3+). AntennaCore sums
   * these into each station's received spectrum using bearing, distance, and
   * its own off-axis pattern - so a directional antenna can DF the emitter.
   */
  getActiveTerrestrialEmissions(): ActiveTerrestrialEmission[] {
    return this.events_
      .filter((event) => (event.path ?? 'transponder') === 'terrestrial' && event.emitter !== undefined && this.activeSignalIds_.has(InterferenceManager.signalIdFor(event.id)))
      .map((event) => ({
        signalId: InterferenceManager.signalIdFor(event.id),
        frequencyHz: event.frequency,
        bandwidthHz: event.bandwidth,
        polarization: event.polarization,
        eirpDbm: event.power,
        emitter: event.emitter!,
      }));
  }

  static signalIdFor(eventId: string): string {
    return `INTERFERER-${eventId}`;
  }

  /** Mission-elapsed second the event's envelope opens (Infinity while its anchor waits) */
  startS(event: InterferenceEventConfig): number {
    return this.anchors_.atS(event.startTime, event.startAfterObjectiveId);
  }

  /** Mission-elapsed second the envelope closes (Infinity while an anchor waits) */
  endS(event: InterferenceEventConfig): number {
    if (event.endAfterObjectiveId !== undefined) {
      return this.anchors_.atS(event.endOffsetS ?? 0, event.endAfterObjectiveId);
    }
    return this.startS(event) + event.duration;
  }

  private elapsedS_(): number {
    return (missionNowMs() - this.missionStartTime_) / 1000;
  }

  private update_(): void {
    const elapsed = this.elapsedS_();
    this.anchors_.poll(elapsed);
    const sim = SimulationManager.getInstance();

    for (const event of this.events_) {
      const signalId = InterferenceManager.signalIdFor(event.id);
      const start = this.startS(event);
      const inEnvelope = elapsed >= start && elapsed < this.endS(event);
      const phase = (elapsed - start) % event.periodSeconds;
      const shouldTransmit = this.forced_.get(event.id) ?? (inEnvelope && phase < event.onSeconds);
      const isInjected = this.activeSignalIds_.has(signalId);

      if (shouldTransmit === isInjected) continue;

      // Terrestrial events never touch a satellite - the active set alone
      // drives reception (AntennaCore polls getActiveTerrestrialEmissions)
      if ((event.path ?? 'transponder') === 'terrestrial') {
        if (shouldTransmit) {
          this.activeSignalIds_.add(signalId);
        } else {
          this.activeSignalIds_.delete(signalId);
        }
        continue;
      }

      const satellite = sim.registry.get(event.satelliteNoradId);
      if (!satellite) continue;

      if (shouldTransmit) {
        const signal: RfSignal = {
          signalId,
          serverId: 1,
          noradId: satellite.noradId,
          frequency: event.frequency as RfFrequency,
          polarization: event.polarization,
          power: event.power as dBm,
          bandwidth: event.bandwidth as Hertz,
          modulation: 'null' as ModulationType, // Noise-like, unmodulated blob
          fec: 'null' as FECType,
          feed: '',
          isDegraded: false,
          origin: SignalOrigin.SATELLITE_RX,
          noiseFloor: null,
          gainInPath: 0 as dBi,
          ...(event.emitter && { emitterSite: { latitude: event.emitter.latitude, longitude: event.emitter.longitude } }),
        };
        satellite.externalSignal.push(signal);
        this.activeSignalIds_.add(signalId);
      } else {
        satellite.externalSignal = satellite.externalSignal.filter((s) => s.signalId !== signalId);
        this.activeSignalIds_.delete(signalId);
      }
    }
  }
}
