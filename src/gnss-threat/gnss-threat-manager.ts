/**
 * @file GnssThreatManager - GNSS spoofing / timing attack (nats-eu M8)
 * @description Models a GNSS spoof against the station timing reference. The
 * diagnostic tell is that the GNSS timing solution walks off (a growing time
 * offset) while the satellite count stays healthy - unlike a normal outage where
 * satellites drop. The operator must recognize the signature and stop trusting
 * GNSS by forcing the GPSDO to holdover (or a manual reference), riding passes on
 * the disciplined oscillator until the all-clear. The gpsdo-reference-mode-set
 * condition reads the selected reference mode; recovery reuses the existing
 * gpsdo-* conditions.
 *
 * Started only when settings.gnssThreat is present. Subscribes to Events.UPDATE
 * to drive the spoof window + offset drift on the mission clock; tests can call
 * setSpoofActive()/advance() for determinism.
 */

import { ReferenceDisturbances } from '@app/equipment/rf-front-end/gpsdo-module/reference-disturbance';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { ObjectiveAnchors } from '@app/objectives/objective-anchor';
import { ScenarioManager } from '@app/scenario-manager';
import { EventTimeLedger } from '@app/scenarios/event-time-ledger';
import { missionNowMs } from '@app/simulation/mission-clock';
import type { GnssThreatSnapshot } from '@app/sync/manager-state-types';
import type { Milliseconds } from 'ootk';

export type GpsdoReferenceMode = 'gnss' | 'holdover' | 'manual';

/** settings.gnssThreat */
export interface GnssThreatConfig {
  /** Ground stations whose timing reference is targeted (for display) */
  groundStationIds?: string[];
  /** Elapsed second the spoof begins */
  spoofStartS: number;
  /** Elapsed second the spoof ends (omit = runs to scenario end) */
  spoofEndS?: number;
  /**
   * Anchor the spoof to an objective (see objective-anchor.ts): spoofStartS
   * and spoofEndS then count from the moment it is live, so the spoof keeps
   * its authored length.
   */
  startAfterObjectiveId?: string;
  /**
   * End the spoof endOffsetS after this objective is live, instead of at
   * spoofEndS (see objective-anchor.ts). Until then it keeps running.
   */
  endAfterObjectiveId?: string;
  /** Seconds after endAfterObjectiveId is live that the spoof ends (default 0) */
  endOffsetS?: number;
  /**
   * Set the reference's time right again once this objective is live, when the spoof is over and GNSS is selected:
   * a GPSDO steps its 1PPS back to the GNSS time. Without it the offset stays for the rest of the mission.
   */
  realignAfterObjectiveId?: string;
  /** Timing-offset drift rate while spoofed, microseconds per second (default 5) */
  offsetDriftUsPerS?: number;
}

interface GnssThreatState {
  spoofActive: boolean;
  /** Accumulated timing offset, microseconds (the tell that GNSS is being spoofed) */
  timeOffsetUs: number;
  referenceMode: GpsdoReferenceMode;
}

export class GnssThreatManager {
  private static instance_: GnssThreatManager | null = null;

  private readonly config_: GnssThreatConfig;
  private readonly state_: GnssThreatState = { spoofActive: false, timeOffsetUs: 0, referenceMode: 'gnss' };
  private readonly missionStartTime_ = missionNowMs();
  private lastElapsedS_ = 0;
  /** Elapsed second the timing offset last moved (for gpsdo-time-offset-stable) */
  private lastOffsetChangeElapsedS_ = 0;
  private readonly anchors_: ObjectiveAnchors;
  private readonly boundUpdateHandler_: (dt: Milliseconds) => void;

  private constructor() {
    this.config_ = (ScenarioManager.getInstance().settings.gnssThreat as GnssThreatConfig | undefined) ?? { spoofStartS: 0 };
    this.anchors_ = new ObjectiveAnchors([this.config_.startAfterObjectiveId, this.config_.endAfterObjectiveId, this.config_.realignAfterObjectiveId]);
    this.boundUpdateHandler_ = this.update_.bind(this);
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
    // Phase 19.6: the spoofed time walk drags each targeted GPSDO with it
    ReferenceDisturbances.register((groundStationId) => this.disturbanceFor_(groundStationId));
  }

  /**
   * What the spoof does to a station's disciplined reference while the
   * operator still trusts GNSS: time error = the offset so far, frequency
   * error = its rate (µs/s → parts in 10^6). After the operator forces holdover
   * the offset stays where it was (the oscillator coasts) and the rate is the
   * oscillator's own.
   */
  private disturbanceFor_(groundStationId: string | null): { timeOffsetUs: number; fractionalFrequencyError: number } | null {
    if (groundStationId !== null && !this.affectsStation(groundStationId)) {
      return null;
    }
    const timeOffsetUs = this.state_.timeOffsetUs;
    const rate = this.isExposedToSpoof ? (this.config_.offsetDriftUsPerS ?? 5) * 1e-6 : 0;
    if (timeOffsetUs === 0 && rate === 0) {
      return null;
    }

    return { timeOffsetUs, fractionalFrequencyError: rate };
  }

  static getInstance(): GnssThreatManager {
    this.instance_ ??= new GnssThreatManager();

    return this.instance_;
  }

  static isInitialized(): boolean {
    return this.instance_ !== null;
  }

  static destroy(): void {
    if (this.instance_) {
      EventBus.getInstance().off(Events.UPDATE, this.instance_.boundUpdateHandler_);
      ReferenceDisturbances.clear();
      this.instance_ = null;
    }
  }

  /** Snapshot for a checkpoint (Phase 35 rt-s24-F4). */
  getCheckpointState(): GnssThreatSnapshot {
    return {
      spoofActive: this.state_.spoofActive,
      timeOffsetUs: this.state_.timeOffsetUs,
      referenceMode: this.state_.referenceMode,
      lastElapsedS: this.lastElapsedS_,
      lastOffsetChangeElapsedS: this.lastOffsetChangeElapsedS_,
      anchors: this.anchors_.getState(),
    };
  }

  /**
   * Restore a snapshot. lastElapsedS_ is restored with the offset so the first
   * update after the clock jump advances by the real delta, not by the whole jump.
   */
  restoreCheckpointState(snapshot: GnssThreatSnapshot | undefined): void {
    if (!snapshot) {
      return;
    }
    if (Number.isFinite(snapshot.timeOffsetUs)) {
      this.state_.timeOffsetUs = snapshot.timeOffsetUs;
    }
    this.state_.spoofActive = snapshot.spoofActive === true;
    if (snapshot.referenceMode === 'gnss' || snapshot.referenceMode === 'holdover' || snapshot.referenceMode === 'manual') {
      this.state_.referenceMode = snapshot.referenceMode;
    }
    if (Number.isFinite(snapshot.lastElapsedS)) {
      this.lastElapsedS_ = snapshot.lastElapsedS;
    }
    if (Number.isFinite(snapshot.lastOffsetChangeElapsedS)) {
      this.lastOffsetChangeElapsedS_ = snapshot.lastOffsetChangeElapsedS;
    }
    this.anchors_.restoreState(snapshot.anchors);
  }

  get state(): Readonly<GnssThreatState> {
    return this.state_;
  }

  getConfig(): GnssThreatConfig {
    return this.config_;
  }

  /**
   * Whether a station's timing reference is inside the spoofer's footprint.
   * A spoofer is a local emitter: with groundStationIds set, only those
   * stations see the offset walk; a station outside the list reads 0.0 and is
   * the operator's cross-check. Omit the list and every station is targeted.
   */
  affectsStation(groundStationId: string): boolean {
    const ids = this.config_.groundStationIds;
    return !ids || ids.length === 0 || ids.includes(groundStationId);
  }

  /** The timing offset a station's GPSDO displays (0 outside the footprint). */
  timeOffsetUsFor(groundStationId: string): number {
    return this.affectsStation(groundStationId) ? this.state_.timeOffsetUs : 0;
  }

  /** Seconds since the timing offset last moved (mission time). */
  get secondsSinceOffsetChange(): number {
    return Math.max(0, this.lastElapsedS_ - this.lastOffsetChangeElapsedS_);
  }

  /**
   * Whether the timing reference is currently being spoofed AND the operator has
   * not defended against it (still trusting GNSS). This is the "exposed" state a
   * scenario penalizes; once the operator forces holdover/manual it clears.
   */
  get isExposedToSpoof(): boolean {
    return this.state_.spoofActive && this.state_.referenceMode === 'gnss';
  }

  /** Select the GPSDO reference/discipline mode (the defensive action). */
  setReferenceMode(mode: GpsdoReferenceMode): void {
    // A new mode restarts the stillness count: the offset has not been "stable"
    // since the player's change, whatever it did before (nats-eu r1 s20-F2)
    if (this.state_.referenceMode !== mode) {
      this.lastOffsetChangeElapsedS_ = this.lastElapsedS_;
    }
    this.state_.referenceMode = mode;
    // The offset that the switch froze, for the texts of the mission (first time only)
    if (mode === 'holdover' && this.state_.timeOffsetUs !== 0) {
      EventTimeLedger.record('event:gnss-holdover');
      EventTimeLedger.recordValue('gnss-holdover-offset', this.state_.timeOffsetUs);
    }
  }

  isReferenceModeSet(mode: GpsdoReferenceMode): boolean {
    return this.state_.referenceMode === mode;
  }

  /** Force the spoof state (used by the tick and by tests). */
  setSpoofActive(active: boolean): void {
    this.state_.spoofActive = active;
  }

  /**
   * Advance the timing-offset drift by a number of simulated seconds while
   * spoofed and still trusting GNSS. Exposed for deterministic tests; the tick
   * calls it from the mission clock in-app.
   */
  advance(seconds: number): void {
    // Tests drive advance() directly, so keep the elapsed clock consistent here too.
    this.lastElapsedS_ += seconds;
    if (this.isExposedToSpoof && seconds > 0) {
      this.state_.timeOffsetUs += (this.config_.offsetDriftUsPerS ?? 5) * seconds;
      this.lastOffsetChangeElapsedS_ = this.lastElapsedS_;
    }
  }

  /** Mission-elapsed second the spoof ends (Infinity = runs on, or an anchor waits) */
  private endS_(startS: number): number {
    const { spoofStartS, spoofEndS, endAfterObjectiveId, endOffsetS } = this.config_;
    if (endAfterObjectiveId !== undefined) {
      return this.anchors_.atS(endOffsetS ?? 0, endAfterObjectiveId);
    }
    return spoofEndS === undefined ? Number.POSITIVE_INFINITY : startS + (spoofEndS - spoofStartS);
  }

  private update_(): void {
    const elapsed = (missionNowMs() - this.missionStartTime_) / 1000;
    this.anchors_.poll(elapsed);
    const start = this.anchors_.atS(this.config_.spoofStartS, this.config_.startAfterObjectiveId);
    const inWindow = elapsed >= start && elapsed < this.endS_(start);
    this.state_.spoofActive = inWindow;

    const deltaS = Math.max(0, elapsed - this.lastElapsedS_);
    this.lastElapsedS_ = elapsed - deltaS; // advance() re-adds it
    this.advance(deltaS);

    const realignAfter = this.config_.realignAfterObjectiveId;
    if (realignAfter !== undefined && !inWindow && this.state_.referenceMode === 'gnss' && elapsed >= this.anchors_.atS(0, realignAfter)) {
      this.state_.timeOffsetUs = 0;
    }
  }
}
