import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { SimClock } from '@app/simulation/sim-clock';
/**
 * @file TrafficControlManager - Manages traffic ownership and handover between ground stations
 * @description Tracks which ground station "owns" traffic to each satellite,
 * manages explicit handover flow with readiness checks, and emits handover events.
 */

import { GroundStation } from '@app/assets/ground-station/ground-station';
import { OrbitalSatellite, observerFromLocation } from '@app/equipment/satellite/orbital-satellite';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { EventAutoLogger } from '@app/ops-log/event-auto-logger';
import { ScenarioManager } from '@app/scenario-manager';
import { SimulationManager } from '@app/simulation/simulation-manager';
import type { Milliseconds } from 'ootk';
import { findCarrierOverlap, type UplinkCarrier, uplinkCarriers } from './uplink-carriers';

/** Tolerance in degrees for determining if antenna is pointing at satellite */
const POINTING_TOLERANCE_DEG = 2;

/** Traffic ownership state for a satellite */
export interface TrafficOwnership {
  /** Satellite NORAD ID */
  satelliteNoradId: number;
  /** Current owner ground station ID */
  owningGroundStationId: string;
  /** Is a handover currently in progress */
  isHandoverInProgress: boolean;
  /** Target station for handover (null if no handover) */
  handoverTargetStationId: string | null;
  /** Is the source station ready for handover */
  sourceStationReady: boolean;
  /** Is the target station ready for handover */
  targetStationReady: boolean;
}

/** Readiness check result for a ground station */
export interface HandoverReadiness {
  /** Ground station ID */
  groundStationId: string;
  /** Is the station ready for handover */
  isReady: boolean;
  /** Current link margin above threshold in dB */
  linkMargin_dB: number;
  /** Does the receiver have carrier lock */
  hasCarrierLock: boolean;
  /** Current C/N ratio in dB (null if not locked) */
  cnRatio_dB: number | null;
  /** What is not ready, for the operator. Null when ready, and at stations whose amplifier has no warm-up. */
  notReadyReason?: string | null;
}

/**
 * What keeps a station's transmit chain from taking traffic. The transfer itself unmutes the converter and enables the
 * amplifier, so those may still be off. Only stations whose amplifier has a warm-up are held to this.
 */
function getTransmitNotReadyReasons(gs: GroundStation): string[] {
  const frontEnd = gs.rfFrontEnds[0];
  if (!frontEnd?.hpaWarmupS) return [];

  const reasons: string[] = [];
  const { buc } = frontEnd.state;
  const hpaReason = frontEnd.hpaModule.getNotReadyReason();
  if (hpaReason) reasons.push(hpaReason);
  if (!buc.isPowered) reasons.push('BUC power is off');
  else if (!buc.isExtRefLocked) reasons.push('BUC is not locked to the reference');
  if (frontEnd.modemCarriers(false).length === 0) reasons.push('TX modem is not transmitting');

  return reasons;
}

/**
 * TrafficControlManager singleton - manages traffic ownership and handover
 *
 * State Machine:
 *   IDLE → [initiateHandover] → IN_PROGRESS
 *                                    ↓
 *                         [both stations ready]
 *                                    ↓
 *                   READY → [executeHandover] → COMPLETE
 */
export class TrafficControlManager {
  private static instance_: TrafficControlManager | null = null;
  private readonly trafficOwnership_: Map<number, TrafficOwnership> = new Map();

  /** Minimum C/N ratio required for handover (dB) */
  static readonly MIN_HANDOVER_CN_RATIO_DB = 8;

  /** Bound handler for cleanup */
  private readonly boundUpdateHandler_: (dt: Milliseconds) => void;

  /** Flag to prevent repeated dual transmission violation events */
  private dualTransmissionViolationEmitted_: boolean = false;

  private constructor() {
    this.boundUpdateHandler_ = this.update_.bind(this);
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);

    // Initialize from scenario data
    this.loadTrafficOwnership_();
  }

  static getInstance(): TrafficControlManager {
    this.instance_ ??= new TrafficControlManager();
    return this.instance_;
  }

  static destroy(): void {
    if (this.instance_) {
      EventBus.getInstance().off(Events.UPDATE, this.instance_.boundUpdateHandler_);
      this.instance_ = null;
    }
  }

  /** Load initial traffic ownership from scenario configuration */
  private loadTrafficOwnership_(): void {
    const settings = ScenarioManager.getInstance().settings;
    const ownership = settings.trafficOwnership;

    if (ownership) {
      for (const o of ownership) {
        this.initializeOwnership(o.satelliteNoradId, o.initialOwnerId);
      }
    }
  }

  /**
   * Initialize traffic ownership for a satellite
   * @param satelliteId - Satellite NORAD ID
   * @param initialOwnerId - Initial owner ground station ID
   */
  initializeOwnership(satelliteId: number, initialOwnerId: string): void {
    this.trafficOwnership_.set(satelliteId, {
      satelliteNoradId: satelliteId,
      owningGroundStationId: initialOwnerId,
      isHandoverInProgress: false,
      handoverTargetStationId: null,
      sourceStationReady: true,
      targetStationReady: false,
    });
  }

  /**
   * Get current owner of satellite traffic
   * @param satelliteId - Satellite NORAD ID
   * @returns Ground station ID or null if not tracked
   */
  getOwner(satelliteId: number): string | null {
    return this.trafficOwnership_.get(satelliteId)?.owningGroundStationId ?? null;
  }

  /**
   * Get traffic ownership state for a satellite
   * @param satelliteId - Satellite NORAD ID
   */
  getOwnershipState(satelliteId: number): TrafficOwnership | null {
    return this.trafficOwnership_.get(satelliteId) ?? null;
  }

  /**
   * Initiate handover process
   * @param satelliteId - Satellite NORAD ID
   * @param targetStationId - Target ground station ID
   * @returns true if handover was initiated
   */
  initiateHandover(satelliteId: number, targetStationId: string): boolean {
    const ownership = this.trafficOwnership_.get(satelliteId);
    if (!ownership) return false;
    if (ownership.isHandoverInProgress) return false;
    if (ownership.owningGroundStationId === targetStationId) return false;

    ownership.isHandoverInProgress = true;
    ownership.handoverTargetStationId = targetStationId;
    ownership.targetStationReady = false;

    EventBus.getInstance().emit(Events.HANDOVER_INITIATED, {
      satelliteId,
      sourceStationId: ownership.owningGroundStationId,
      targetStationId,
    });

    const { notReadyReason } = this.checkStationReadiness(targetStationId, satelliteId);
    if (notReadyReason) this.logHandover_(`Handover not available yet, ${notReadyReason}`);

    return true;
  }

  /**
   * Mark a station as ready for handover
   * @param satelliteId - Satellite NORAD ID
   * @param stationId - Ground station ID
   * @param isReady - Whether the station is ready
   */
  setStationReady(satelliteId: number, stationId: string, isReady: boolean): void {
    const ownership = this.trafficOwnership_.get(satelliteId);
    if (!ownership?.isHandoverInProgress) return;

    if (stationId === ownership.owningGroundStationId) {
      ownership.sourceStationReady = isReady;
    } else if (stationId === ownership.handoverTargetStationId) {
      ownership.targetStationReady = isReady;
    }

    // Check if both stations are ready
    if (ownership.sourceStationReady && ownership.targetStationReady) {
      EventBus.getInstance().emit(Events.HANDOVER_READY, {
        satelliteId,
        sourceStationId: ownership.owningGroundStationId,
        targetStationId: ownership.handoverTargetStationId,
      });
    }
  }

  /**
   * Execute the handover (requires both stations ready)
   * Automatically controls HPA and BUC on both ground stations:
   * - Source station: HPA off, BUC muted
   * - Target station: BUC unmuted, HPA on
   *
   * Break-before-make in one step (phase 27, DEV-XPDR-07 closed): the
   * transponder no longer merges two sites radiating the same carrier, so a
   * moment with both up is real co-channel interference (two copies at about
   * equal level put C/(N+I) near 0 dB). The source drops first and the target
   * comes up in the same tick, so the carrier is never doubled; the remote
   * modems see the new site's carrier at the same frequency and level.
   * @param satelliteId - Satellite NORAD ID
   * @returns true if handover was executed
   */
  executeHandover(satelliteId: number): boolean {
    const ownership = this.trafficOwnership_.get(satelliteId);
    if (!ownership) return false;
    if (!ownership.isHandoverInProgress) return false;
    // The equipment decides now: the ready flag is as old as the last step
    const target = ownership.handoverTargetStationId ? this.findStation_(ownership.handoverTargetStationId) : undefined;
    const reasons = target ? getTransmitNotReadyReasons(target) : [];
    if (reasons.length > 0) {
      this.logHandover_(`Handover refused, ${ownership.handoverTargetStationId}: ${reasons.join('; ')}`);

      return false;
    }
    if (!ownership.sourceStationReady || !ownership.targetStationReady) return false;

    const previousOwner = ownership.owningGroundStationId;
    const newOwner = ownership.handoverTargetStationId;

    const satName = SimulationManager.getInstance().registry.get(satelliteId)?.name ?? `NORAD ${satelliteId}`;
    this.logHandover_(`Handover ${previousOwner} -> ${newOwner} executed (${satName})`);

    // Disable transmission on source station FIRST (HPA off, BUC mute, its
    // modems for this satellite stopped)
    ObjectivesManager.runScriptedEvent(() => this.disableTransmission_(previousOwner, satelliteId));

    // Update ownership state
    ownership.owningGroundStationId = newOwner;
    ownership.isHandoverInProgress = false;
    ownership.handoverTargetStationId = null;
    ownership.sourceStationReady = true;
    ownership.targetStationReady = false;

    // Enable transmission on target station (BUC unmute, HPA on)
    ObjectivesManager.runScriptedEvent(() => this.enableTransmission_(newOwner));

    EventBus.getInstance().emit(Events.HANDOVER_COMPLETE, {
      satelliteId,
      previousOwnerId: previousOwner,
      newOwnerId: newOwner,
    });

    return true;
  }

  /**
   * Cancel in-progress handover
   * @param satelliteId - Satellite NORAD ID
   */
  cancelHandover(satelliteId: number): void {
    const ownership = this.trafficOwnership_.get(satelliteId);
    if (!ownership?.isHandoverInProgress) return;

    ownership.isHandoverInProgress = false;
    ownership.handoverTargetStationId = null;
    ownership.targetStationReady = false;

    EventBus.getInstance().emit(Events.HANDOVER_CANCELLED, { satelliteId });
  }

  /**
   * Check handover readiness for a ground station
   * @param groundStationId - Ground station ID
   * @param _satelliteId - Satellite NORAD ID (for future use)
   */
  checkStationReadiness(groundStationId: string, _satelliteId: number): HandoverReadiness {
    const sim = SimulationManager.getInstance();
    const gs = sim.groundStations.find((g) => g.state.id === groundStationId);

    if (!gs) {
      return {
        groundStationId,
        isReady: false,
        linkMargin_dB: -Infinity,
        hasCarrierLock: false,
        cnRatio_dB: null,
      };
    }

    // Check receiver lock and C/N ratio
    const receiver = gs.receivers[0];
    if (!receiver) {
      return {
        groundStationId,
        isReady: false,
        linkMargin_dB: -Infinity,
        hasCarrierLock: false,
        cnRatio_dB: null,
      };
    }

    const activeModem = receiver.state.modems.find((m) => m.modemNumber === receiver.state.activeModem);
    if (!activeModem) {
      return {
        groundStationId,
        isReady: false,
        linkMargin_dB: -Infinity,
        hasCarrierLock: false,
        cnRatio_dB: null,
      };
    }

    const signalInfo = receiver.getSignalsInBandwidth(activeModem);
    const cnRatio = receiver.getSnrForModem(activeModem);

    const hasCarrierLock = signalInfo?.hasLock ?? false;
    const linkMargin = (cnRatio ?? -Infinity) - TrafficControlManager.MIN_HANDOVER_CN_RATIO_DB;

    const hasMargin = (cnRatio ?? 0) >= TrafficControlManager.MIN_HANDOVER_CN_RATIO_DB;
    const hasWarmup = Boolean(gs.rfFrontEnds[0]?.hpaWarmupS);
    const reasons = getTransmitNotReadyReasons(gs);
    if (!hasCarrierLock) reasons.push('no receive carrier lock');
    else if (!hasMargin) reasons.push(`receive C/N is under ${TrafficControlManager.MIN_HANDOVER_CN_RATIO_DB} dB`);

    return {
      groundStationId,
      isReady: reasons.length === 0,
      notReadyReason: hasWarmup && reasons.length > 0 ? `${groundStationId}: ${reasons.join('; ')}` : null,
      linkMargin_dB: linkMargin,
      hasCarrierLock,
      cnRatio_dB: cnRatio,
    };
  }

  /**
   * Check if a ground station is actively transmitting to a satellite
   * Requires: HPA enabled, BUC unmuted, antenna pointing at satellite
   */
  private isTransmittingToSatellite_(gs: GroundStation, satelliteAz: number, satelliteEl: number): boolean {
    const antenna = gs.antennas[0];
    const rfFrontEnd = gs.rfFrontEnds[0];

    if (!antenna || !rfFrontEnd) return false;

    // Check HPA is enabled
    if (!rfFrontEnd.hpaModule.state.isHpaEnabled) return false;

    // Check BUC is not muted
    if (rfFrontEnd.bucModule.state.isMuted) return false;

    // Check antenna is pointing at satellite (within tolerance)
    const azDiff = Math.abs(antenna.state.azimuth - satelliteAz);
    const elDiff = Math.abs(antenna.state.elevation - satelliteEl);

    // Handle azimuth wraparound (0/360 degrees)
    const normalizedAzDiff = azDiff > 180 ? 360 - azDiff : azDiff;

    return normalizedAzDiff <= POINTING_TOLERANCE_DEG && elDiff <= POINTING_TOLERANCE_DEG;
  }

  /**
   * Check for dual transmission violation: two ground stations whose carriers overlap in frequency at the same satellite,
   * on the same polarization. Separate frequencies or opposite polarizations are normal shared use.
   * Emits DUAL_TRANSMISSION_VIOLATION event if detected (only once per violation)
   */
  private checkDualTransmission_(): void {
    // Skip if we've already emitted a violation
    if (this.dualTransmissionViolationEmitted_) return;

    const sim = SimulationManager.getInstance();

    // Check each tracked satellite
    for (const satId of this.trafficOwnership_.keys()) {
      const satellite = sim.registry.get(satId);
      if (!satellite) continue;

      // Find all ground stations transmitting to this satellite
      const transmitting: { id: string; carriers: UplinkCarrier[] }[] = [];

      for (const gs of sim.groundStations) {
        // A LEO sits at a different az/el from each site
        const view = satellite instanceof OrbitalSatellite ? satellite.geometryFor(observerFromLocation(gs.state.location)) : satellite;
        if (this.isTransmittingToSatellite_(gs, view.az, view.el)) {
          transmitting.push({ id: gs.state.id, carriers: uplinkCarriers(gs) });
        }
      }

      const pairs = transmitting.flatMap((second, i) => transmitting.slice(0, i).map((first) => ({ first, second })));
      for (const { first, second } of pairs) {
        const overlap = findCarrierOverlap(first.carriers, second.carriers);
        if (!overlap) continue;
        this.dualTransmissionViolationEmitted_ = true;

        EventBus.getInstance().emit(Events.DUAL_TRANSMISSION_VIOLATION, {
          satelliteNoradId: satId,
          groundStation1Id: first.id,
          groundStation2Id: second.id,
          overlap,
          detectedAt: SimClock.nowMs(),
        });

        return; // Only emit once
      }
    }
  }

  /**
   * Disable transmission on a ground station (turn off HPA, mute BUC, stop
   * the modems carrying the satellite's traffic). Order: HPA off first, then
   * BUC mute, then the modems: a safed station no longer reads
   * "Transmitting" on its TX modem (nats-s11-F6)
   */
  private disableTransmission_(groundStationId: string, satelliteId?: number): void {
    const sim = SimulationManager.getInstance();
    const gs = sim.groundStations.find((g) => g.state.id === groundStationId);
    if (!gs) return;

    const rfFrontEnd = gs.rfFrontEnds[0];
    if (!rfFrontEnd) return;

    rfFrontEnd.hpaModule.withdrawEnableRequest?.();
    // Turn off HPA first
    if (rfFrontEnd.hpaModule.state.isHpaEnabled) {
      rfFrontEnd.hpaModule.handleHpaToggle();
      // An amplifier without power refuses the toggle; clear its enable, or the output returns with the power
      if (!rfFrontEnd.hpaModule.state.isPowered) {
        rfFrontEnd.hpaModule.state.isHpaEnabled = false;
        rfFrontEnd.hpaModule.state.isHpaSwitchEnabled = false;
      }
      if (rfFrontEnd.hpaModule.state.isHpaEnabled) {
        this.logHandover_('HPA disable refused (handover): the amplifier is in Local', groundStationId, 'RF FE');
      } else {
        this.logHandover_('HPA disabled (handover)', groundStationId, 'RF FE');
      }
    }

    // Then mute BUC
    if (!rfFrontEnd.bucModule.state.isMuted) {
      rfFrontEnd.bucModule.handleMuteToggle(true);
      this.logHandover_('BUC output MUTED (handover)', groundStationId, 'RF FE');
    }

    // Each stopped modem logs its own "Transmission STOPPED (handover)" line
    // (TX event), marked like the HPA and BUC lines above (nats-r4-s11-F3)

    if (satelliteId !== undefined) {
      for (const transmitter of gs.transmitters ?? []) {
        transmitter.stopTransmittingFor?.(satelliteId, 'handover');
      }
    }
  }

  /**
   * Enable transmission on a ground station (unmute BUC, turn on HPA)
   * Order: BUC unmute first, then HPA on (order matters for signal chain)
   */
  private enableTransmission_(groundStationId: string): void {
    const sim = SimulationManager.getInstance();
    const gs = sim.groundStations.find((g) => g.state.id === groundStationId);
    if (!gs) return;

    const rfFrontEnd = gs.rfFrontEnds[0];
    if (!rfFrontEnd) return;

    // Unmute BUC first
    if (rfFrontEnd.bucModule.state.isMuted) {
      rfFrontEnd.bucModule.handleMuteToggle(false);
      this.logHandover_('BUC output UNMUTED (handover)', groundStationId, 'RF FE');
    }

    // Then turn on HPA, unless the rack has control of it or it has tripped
    const refusal = (rfFrontEnd.isHpaLocal ? rfFrontEnd.hpaModule.getControlBlockReason() : null) ?? rfFrontEnd.hpaModule.tripBlockReason;
    if (refusal) {
      this.logHandover_(`HPA enable refused (handover): ${refusal}`, groundStationId, 'RF FE');
    } else if (!rfFrontEnd.hpaModule.state.isHpaEnabled) {
      rfFrontEnd.hpaModule.state.isHpaSwitchEnabled = false; // Ensure switch is off before toggling
      rfFrontEnd.hpaModule.handleHpaToggle();
      if (rfFrontEnd.hpaModule.state.isHpaEnabled) {
        this.logHandover_('HPA enabled (handover)', groundStationId, 'RF FE');
      }
    }
  }

  /**
   * Ops Log line for the handover and each automatic action it takes, logged
   * like the manual action and tagged with its station (nats-r3-s11-F1)
   */
  private logHandover_(message: string, stationId?: string, system = 'HANDOVER'): void {
    EventAutoLogger.getInstance().logAction(message, system, stationId);
  }

  private findStation_(stationId: string): GroundStation | undefined {
    return SimulationManager.getInstance().groundStations.find((g) => g.state.id === stationId);
  }

  /** Main update loop - monitors link quality during handover */
  private update_(): void {
    // Check for dual transmission violation (causes scenario failure)
    this.checkDualTransmission_();

    // Monitor link margins during handover
    for (const [satId, ownership] of this.trafficOwnership_) {
      if (!ownership.isHandoverInProgress) continue;
      if (!ownership.handoverTargetStationId) continue;

      // Auto-update target station readiness based on link quality
      const targetReadiness = this.checkStationReadiness(ownership.handoverTargetStationId, satId);

      // Update readiness state
      if (targetReadiness.isReady !== ownership.targetStationReady) {
        this.setStationReady(satId, ownership.handoverTargetStationId, targetReadiness.isReady);
      }
    }
  }

  /** Get all satellites with traffic ownership tracking */
  getTrackedSatellites(): number[] {
    return Array.from(this.trafficOwnership_.keys());
  }
}
