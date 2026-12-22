import { AlarmStatus, BaseEquipment } from '@app/equipment/base-equipment';
import { TapPoint } from '@app/equipment/rf-front-end/coupler-module/tap-points';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { type ObserverGeometry, type OrbitalObserver, OrbitalSatellite, observerFromLocation } from '@app/equipment/satellite/orbital-satellite';
import { Satellite } from '@app/equipment/satellite/satellite';
import { Transmitter } from '@app/equipment/transmitter/transmitter';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { InterferenceManager } from '@app/interference/interference-manager';
import { plantPowers } from '@app/physical/plant-bridge';
import { SignalOrigin } from '@app/signal-origin';
import { clonePlainData } from '@app/simulation/clone-plain-data';
import { gasAttenuationDb } from '@app/simulation/gas-loss';
import { geoSlantRangeKm } from '@app/simulation/geo-geometry';
import { noiseFigureToK, noiseRiseDb, noiseRiseToK, type SystemNoise, systemNoiseTemperature, thermalNoiseDbm } from '@app/simulation/noise-model';
import { freeSpacePathLossDb, groundPath } from '@app/simulation/rf-geometry';
import { RfSelector } from '@app/simulation/rf-narrowing';
import { SimClock } from '@app/simulation/sim-clock';
import { candidateSatellites } from '@app/simulation/sim-queries';
import { getSimulatedNowMs } from '@app/simulation/sim-time';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { dB, dBm, Hertz, RfFrequency, RfSignal } from '@app/types';
import {
  angularSeparationDeg,
  apertureGainDbi,
  axialRatioFromOppositeHandLossDb,
  blockageEfficiency,
  circularPolarizationLossDb,
  dbToPowerRatio,
  dishMainLobeEdgeDeg,
  dishMainLobeGainDbi,
  dishPatternGainDbi,
  downconvertIfFrequencyHz,
  eirpDbw,
  firstSidelobeLevelDbi,
  gOverTDbPerK,
  halfPowerBeamwidthDeg,
  linearOnCircularLossDb,
  linearPolarizationLossWithXpdDb,
  powerRatioToDb,
  rainSlantPathLengthKmP618,
  ruzeEfficiency,
  SPEED_OF_LIGHT_M_PER_S,
  scaleLineLossDb,
} from '@rftk';
import { Degrees } from 'ootk';
import { rainTiltDeg, specificRainDbPerKm } from '../../simulation/rain-loss';
import { ANTENNA_CONFIG_KEYS } from './antenna-config-keys';
import { AntennaConfig } from './antenna-configs';
import { type AntennaConfigId, AntennaRegistry } from './antenna-registry';
import { usableBeaconCn } from './beacon-cn';
import { StepTrackController } from './step-track-controller';
import { isAntennaRepositioning } from './tracking-mode-label';

/** A satellite's geometry and downlink as seen from one antenna's station. */
export interface SatelliteView {
  az: Degrees;
  el: Degrees;
  rangeKm: number | null;
  predictedAz: Degrees;
  predictedEl: Degrees;
  txSignal: RfSignal[];
  /** Linear polarization angle of the satellite's downlink at this station, degrees (skew) */
  rotation: Degrees;
  /** Doppler factor for this station's range rate (observed = transmitted × factor); 1 for GEO */
  dopplerFactor: number;
}

/**
 * Slant range for path loss, km: the propagated range, or for a legacy GEO
 * satellite (authored az/el, no range) the geostationary slant range at the
 * elevation this station sees it (phase 19.3; was a fixed 38,000 km).
 */
function slantRangeKm(view: SatelliteView): number {
  return view.rangeKm ?? geoSlantRangeKm(view.el as number);
}

/**
 * ACU Tracking Modes
 * - stow: Safe storage position (El=90° at the current azimuth)
 * - maintenance: Feed access position (El=5°)
 * - manual: Operator controls Az/El/Pol directly
 * - program-track: Continuously follow TLE ephemeris with optional step-track optimization
 *
 * Note: Step-track is NOT a separate mode. It's an optimization layer that applies
 * small az/el offsets on top of program-track to maximize beacon signal strength.
 * Enable step-track via isStepTrackEnabled when in program-track mode.
 */
export type TrackingMode = 'stow' | 'maintenance' | 'manual' | 'program-track';

export interface AntennaState {
  /** Current pointing elevation angle */
  elevation: Degrees;
  /** Current pointing azimuth angle without normalization */
  azimuth: Degrees;
  /** Is antenna powered on */
  isPowered: boolean;
  /** Which antenna is this */
  uuid: string;
  /** If there are multiple teams, which team is this antenna part of */
  teamId: number;
  /** Which server is this antenna connected to */
  serverId: number;
  /** Antenna skew between -90 and 90 degrees */
  polarization: Degrees;
  /**
   * Feed handedness for circular-pol antennas with a switchable feed (e.g. a
   * crossed yagi). Opt-in: when undefined the legacy circular-pol behavior
   * applies (any circular signal treated as matched).
   */
  circularHandedness?: 'LHCP' | 'RHCP';
  /** is loopback enabled */
  isLoopback: boolean;
  /** is antenna locked on a satellite */
  isLocked: boolean;
  /** is auto-tracking switch up */
  isAutoTrackSwitchUp: boolean;
  /** is auto-tracking enabled */
  isAutoTrackEnabled: boolean;
  /** is antenna operational */
  isOperational: boolean;
  /** signals currently received */
  rxSignalsIn: RfSignal[];
  /** RF metrics for display (optional, computed on demand) */
  rfMetrics?: {
    gain_dBi: number;
    beamwidth_deg: number;
    gOverT_dBK: number;
    /** System noise temperature at the LNA input, K (sky, feed, LNB; weather and sun included) */
    tsys_K?: number;
    polLoss_dB: number;
    atmosLoss_dB: number;
    skyTemp_K: number;
    frequency_GHz: number;
    /** EIRP in dBW when transmitting (undefined when not transmitting) */
    eirp_dBW?: number;
  };

  // === ACU Tracking Mode ===
  /** Current tracking mode */
  trackingMode: TrackingMode;
  /** Target satellite NORAD ID for program track */
  targetSatelliteId: number | null;

  // === Beacon Tracking ===
  /** Beacon frequency in Hz */
  beaconFrequencyHz: number;
  /** Beacon search bandwidth in Hz (where to LOOK for the beacon - wider) */
  beaconSearchBwHz: number;
  /** Beacon tracking bandwidth in Hz (beacon receiver integration bandwidth for C/N - narrow) */
  beaconTrackingBwHz: number;
  /** Current beacon power measurement in dBm, null if not tracking */
  beaconPower: number | null;
  /** Current beacon C/N ratio in dB, null if not tracking */
  beaconCN: number | null;
  /** Is beacon locked */
  isBeaconLocked: boolean;

  // === Step-Track Optimization (within program-track mode) ===
  /** Is step-track optimization enabled (only applies in program-track mode) */
  isStepTrackEnabled: boolean;
  /** Step-track azimuth offset from program-track predicted position (degrees) */
  stepTrackAzOffset: Degrees;
  /** Step-track elevation offset from program-track predicted position (degrees) */
  stepTrackElOffset: Degrees;

  // === Environmental Controls ===
  /** Is feed heater enabled */
  isHeaterEnabled: boolean;
  /** Is rain blower enabled */
  isRainBlowerEnabled: boolean;
  /** Is precipitation detected (read-only sensor) */
  precipitationDetected: boolean;
  /** Ice accumulation on feed horn in dB (0 = no ice) */
  iceAccumulation_dB: number;
  /** Sky-noise rise in dB on the receive path (sun transit): raises the system noise, not a carrier loss. 0 = nominal sky. */
  skyNoiseDegradation_dB: number;
  /**
   * Rain rate over the site in mm/h (WeatherManager rain/storm events). The
   * antenna turns it into a frequency- and elevation-dependent path loss, so
   * Ku/Ka links fade in rain and C-band barely notices. 0 = dry.
   */
  rainRate_mmh: number;
  /**
   * Wind speed over the site in m/s (WeatherManager wind and storm events).
   * De-points the beam by `windDePointingCoef_deg_per_mps` per m/s (phase
   * 19.4). 0 = calm.
   */
  windSpeed_mps: number;
  /** ACU automation controller fault: program-track, step-track, and target
   *  slewing are unavailable; manual/stow/maintenance servo control still works. */
  isAcuAutomationFaulted: boolean;

  // === ACU Identification ===
  /** ACU model number */
  acuModel: string;
  /** ACU serial number */
  acuSerialNumber: string;

  // === Target Position (for slew simulation) ===
  /** Target azimuth - antenna slews toward this */
  targetAzimuth: Degrees;
  /** Target elevation - antenna slews toward this */
  targetElevation: Degrees;
  /** Target polarization - antenna slews toward this */
  targetPolarization: Degrees;
  /** Is antenna currently slewing (actual != target) */
  isSlewing: boolean;

  // === Staged Changes (pending Apply button) ===
  /** Staged target azimuth - pending user approval */
  stagedTargetAzimuth: Degrees | null;
  /** Staged target elevation - pending user approval */
  stagedTargetElevation: Degrees | null;
  /** Staged target polarization - pending user approval */
  stagedTargetPolarization: Degrees | null;
  /** Staged beacon frequency - pending user approval */
  stagedBeaconFrequencyHz: number | null;
  /** Staged beacon search bandwidth - pending user approval */
  stagedBeaconSearchBwHz: number | null;
  /**
   * STOW or MAINT picked on the ACU and waiting for APPLY (phase 29 D4,
   * nats-r3-s11-F2). The applied `trackingMode` keeps running until APPLY
   * commits this mode and the park elevation together.
   */
  stagedTrackingMode?: TrackingMode | null;
  /** Are there pending changes to apply */
  hasStagedChanges: boolean;

  // === Fault State ===
  /** Has a fault condition */
  hasFault: boolean;
  /** Fault message for display */
  faultMessage: string | null;
}

/**
 * AntennaCore - Abstract base class for antenna implementations
 * Contains all business logic: RF physics, state management, signal processing
 * UI implementations extend this class and implement DOM-specific methods
 */
export abstract class AntennaCore extends BaseEquipment {
  /** Mean rain height above the station for the mid/high-latitude sites in play, km */
  private static readonly RAIN_HEIGHT_KM = 2.5;
  private static readonly RAIN_MAX_FREQUENCY_GHZ = 55;
  private static readonly RAIN_MIN_FREQUENCY_GHZ = 1;
  /** Representative frequency per band for the rain-fade alarm */
  /** Current antenna state */
  state: AntennaState;
  protected lastRenderState: AntennaState;
  protected rfFrontEnd_: RFFrontEndCore | null = null;

  /**
   * WGS-84 location of the station this antenna belongs to. Attached by
   * GroundStation; required only for terrestrial-emitter reception (E1) -
   * without it the antenna simply hears no ground emitters, as before.
   */
  protected stationLocation_: { latitude: number; longitude: number; elevationM: number; surfaceWaterVapourGm3?: number } | null = null;
  /** Same location as an orbital observer; null until the station attaches */
  protected stationObserver_: OrbitalObserver | null = null;
  /** Phase 29 D8: the feed has been set to its target's skew once (seedPolarizationFromSlot_) */
  private isPolarizationSeeded_ = false;

  /**
   * Uplinks this antenna pushed onto each satellite last frame (the objects)
   * (fixed-gain TX path only). Lets updateTxSignals_ remove exactly its own
   * stale signals when a satellite leaves the beam, without touching other
   * stations' uplinks or injected interference.
   */
  private readonly txFedSignalIds_ = new Map<number, Set<RfSignal>>();
  /** Beam-cone candidate selection for constellation scenarios (P3-WP5); null when not narrowing */
  private rfSelector_: RfSelector | null = null;

  /** Get the attached RF front-end (for signal path calculations) */
  get rfFrontEnd(): RFFrontEndCore | null {
    return this.rfFrontEnd_;
  }

  transmitters: Transmitter[] = [];

  /** Antenna physical configuration */
  config: AntennaConfig;

  /**
   * A clock jump this much beyond the frame time is a time skip (operator
   * skip, checkpoint restore, E2E hook), not a slow frame.
   */
  private static readonly SKIP_DETECT_MS = 250;
  /** Simulated time at the last update, to detect clock jumps. */
  private lastSimNowMs_: number | null = null;
  /**
   * Skipped simulated time the pedestal still has to spend slewing (ms). A
   * program-track pedestal was tracking for the whole of a skip, so it must
   * arrive with the bird rather than chase it at the rate limit afterwards.
   * Carried for two frames: satellites and antennas share the update event,
   * so the target may only move after this antenna's own jump-frame update.
   */
  private skipSlewBudgetMs_ = 0;
  private skipSlewFramesLeft_ = 0;

  /** Pedestal axis rates, deg/s (phase 19.4 servo: rate and acceleration limits) */
  private azRate_ = 0;
  private elRate_ = 0;
  /** Commanded targets last update, to feed the target's own rate forward */
  private lastTargetAz_: number | null = null;
  private lastTargetEl_: number | null = null;
  /**
   * Step-track offsets inside the commanded target last update (Phase 32 D1,
   * nats-r7-s06-F1): a dither step moves the target by the offset alone, so
   * the commanded-step test measures the target net of them
   */
  private lastOffsetAz_: number | null = null;
  private lastOffsetEl_: number | null = null;
  /**
   * A commanded move (a new target position, not a tracker following its
   * bird) is under way and its arrival not yet reported (nats-r6-s11-F1)
   */
  private slewArrivalPending_ = false;
  /**
   * The scenario authored this dish locked on its program-track target
   * (Phase 32 D2): the first update puts it on the target's current
   * position instead of slewing the last degrees to it (one-shot, like the
   * BUC's thermalPrimed_). An authored off-target start without the lock
   * flag still slews.
   */
  private snapToAuthoredTargetPending_ = false;

  /** Pointing error under which a moving program track counts as on target, deg */
  private static readonly ON_TARGET_DEG = 0.01;
  /** Smallest target change outside program-track that counts as a command, deg (float noise below it) */
  private static readonly COMMAND_STEP_EPSILON_DEG_ = 1e-6;

  /**
   * Program-track reads LOCKED while the beam costs the satellite less than
   * this much gain (phase 19.4; was a 1.5 deg box, three beamwidths wide on a
   * 9 m C-band dish)
   */
  static readonly PROGRAM_TRACK_LOCK_LOSS_DB = 1;

  /**
   * A satellite carrier is received when it clears the receive noise in its
   * own bandwidth by this much (C/N, dB; phase 19.4). Below it a carrier is
   * invisible on every instrument, so it is not carried at all. Above it a
   * satellite in the sidelobes is heard: adjacent-satellite interference.
   */
  static readonly RX_DETECTION_FLOOR_DB = -10;

  /** Timeout ID for lock acquisition to prevent memory leaks */
  private lockAcquisitionTimeout_: number | null = null;

  /** Step track controller for beacon signal maximization */
  protected stepTrackController_: StepTrackController;

  /** Smoothed C/N for beacon display (EMA) */
  private smoothedBeaconCN_: number | null = null;

  /** Smoothing factor for beacon C/N display */
  private readonly beaconCNSmoothingAlpha_: number = 0.3;

  /** C/N threshold to acquire beacon lock */
  private readonly beaconLockAcquireCN_: number = 6.5;

  constructor(configId: AntennaConfigId = ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, initialState: Partial<AntennaState> = {}, teamId: number = 1, serverId: number = 1) {
    super(teamId);

    // Set antenna configuration. Resolved through the registry so plugin
    // antennas work everywhere a built-in does.
    this.config = AntennaRegistry.getInstance().get(configId);

    // Initialize state with defaults
    this.state = {
      uuid: this.uuid,
      teamId: this.teamId,
      serverId: serverId,
      polarization: 0 as Degrees,
      elevation: 0 as Degrees,
      azimuth: 0 as Degrees,
      isLoopback: false,
      isLocked: false,
      isAutoTrackSwitchUp: false,
      isAutoTrackEnabled: false,
      isOperational: true,
      isPowered: true,
      rxSignalsIn: [],
      // ACU Tracking Mode
      trackingMode: 'manual',
      targetSatelliteId: null,
      // Beacon Tracking
      beaconFrequencyHz: 3_948_000_000, // Default 3.948 GHz C-band beacon
      beaconSearchBwHz: 500_000, // Default 500 kHz search bandwidth
      beaconTrackingBwHz: 1_000, // 1 kHz tracking bandwidth (typical CW beacon receiver; the UI labels beacon C/N with it)
      beaconPower: null,
      beaconCN: null,
      isBeaconLocked: false,
      // Step-Track Optimization
      isStepTrackEnabled: false,
      stepTrackAzOffset: 0 as Degrees,
      stepTrackElOffset: 0 as Degrees,
      // Environmental Controls
      isHeaterEnabled: false,
      isRainBlowerEnabled: false,
      precipitationDetected: false,
      iceAccumulation_dB: 0,
      skyNoiseDegradation_dB: 0,
      rainRate_mmh: 0,
      windSpeed_mps: 0,
      isAcuAutomationFaulted: false,
      // ACU Identification
      acuModel: this.config.acuModel ?? 'Kratos NGC-2200',
      acuSerialNumber: this.config.acuSerialNumber ?? 'ACU-01',
      // Target Position (for slew simulation)
      targetAzimuth: 0 as Degrees,
      targetElevation: 0 as Degrees,
      targetPolarization: 0 as Degrees,
      isSlewing: false,
      // Staged Changes (pending Apply button)
      stagedTargetAzimuth: null,
      stagedTargetElevation: null,
      stagedTargetPolarization: null,
      stagedBeaconFrequencyHz: null,
      stagedBeaconSearchBwHz: null,
      stagedTrackingMode: null,
      hasStagedChanges: false,
      // Fault State
      hasFault: false,
      faultMessage: null,
    };
    // Override with any provided initial state
    // A deep copy, so the antenna never writes into the authored scenario state (phase 51, #256 follow-up)
    this.state = { ...this.state, ...clonePlainData(initialState) };

    // In manual mode, ensure targets match actual position to prevent unintended slewing
    // This handles cases where initialState provides position without matching targets
    if (this.state.trackingMode === 'manual') {
      this.state.targetAzimuth = this.state.azimuth;
      this.state.targetElevation = this.state.elevation;
      this.state.targetPolarization = this.state.polarization;
    } else {
      // Any other mode: an unauthored target is where the dish already is. A
      // dish authored stowed at El 90 used to slew straight to the default
      // target El 0 and load reading El 0.00 (nats-s12-F2).
      if (initialState.targetAzimuth === undefined) this.state.targetAzimuth = this.state.azimuth;
      if (initialState.targetElevation === undefined) this.state.targetElevation = this.state.elevation;
      if (initialState.targetPolarization === undefined) this.state.targetPolarization = this.state.polarization;
    }

    this.snapToAuthoredTargetPending_ =
      this.state.trackingMode === 'program-track' && initialState.isBeaconLocked === true && this.state.targetSatelliteId !== null && this.state.targetSatelliteId !== undefined;

    this.lastRenderState = structuredClone(this.state);

    // Initialize step track controller
    this.stepTrackController_ = new StepTrackController(this);

    EventBus.getInstance().on(Events.UPDATE, this.update.bind(this));
    EventBus.getInstance().on(Events.SYNC, this.syncDomWithState.bind(this));
    EventBus.getInstance().on(Events.DRAW, this.draw.bind(this));
  }

  set configId(configId: AntennaConfigId) {
    this.config = AntennaRegistry.getInstance().get(configId);
  }

  // ========================================================================
  // ABSTRACT UI METHODS - Must be implemented by UI classes
  // ========================================================================

  /**
   * Initialize DOM elements for the antenna UI
   * Must be implemented by UI subclasses
   */
  protected initializeDom(parentId: string): HTMLElement {
    return super.initializeDom(parentId);
  }

  /**
   * Add event listeners to UI components
   * Must be implemented by UI subclasses
   */
  protected abstract override addListeners_(): void;

  /**
   * Sync DOM with current state
   * Must be implemented by UI subclasses
   */
  abstract syncDomWithState(): void;

  /**
   * Draw visual elements (e.g., polar plot)
   * Must be implemented by UI subclasses
   */
  abstract draw(): void;

  // ========================================================================
  // LIFECYCLE METHODS
  // ========================================================================

  protected initialize_(): void {
    // Start in operational state
    this.updateSignals_();
    this.syncDomWithState();
  }

  update(dtMs?: number): void {
    this.noteClockJump_(dtMs);

    // ACU automation fault: the automation processor (program-track,
    // step-track, lock logic) is offline. Servos and manual control still
    // work - updateSlew_ keeps running so manual/stow/maintenance moves do.
    const automationAvailable = !this.state.isAcuAutomationFaulted;

    if (!this.isPolarizationSeeded_) {
      this.seedPolarizationFromSlot_();
    }

    // Update program-track position continuously when tracking a satellite
    // This is the base tracking - always follows ephemeris
    if (automationAvailable && this.state.trackingMode === 'program-track' && this.state.targetSatelliteId !== null && this.isLivePowered && this.state.isOperational) {
      this.updateProgramTrackPosition_();
      if (this.snapToAuthoredTargetPending_) {
        this.snapToTarget_();
      }
    }
    this.snapToAuthoredTargetPending_ = false;
    // The offsets this frame's target was built with: the controller below
    // may step them, but the target only follows on the next frame
    const targetOffsets = this.targetOffsets_();

    // Update step-track controller if step-track optimization is enabled (within program-track)
    if (automationAvailable && this.state.isStepTrackEnabled && this.isLivePowered && this.state.isOperational) {
      this.stepTrackController_.update();
    }

    // Slew actual position toward target at maxRate_deg_s
    this.updateSlew_(dtMs, targetOffsets);

    // Check for program-track lock whenever a target is being tracked. The
    // tolerance test decides, not the slew flag: a LEO tracker is slewing for
    // the whole pass (the target moves every second), so gating on !isSlewing
    // meant a moving bird could never read LOCKED (phase 16).
    if (automationAvailable && this.state.trackingMode === 'program-track' && this.state.targetSatelliteId !== null) {
      this.checkProgramTrackLock_();
      this.checkProgramTrackArrival_();
    }

    // Update beacon metrics for all modes
    // Step-track controller handles its own beacon measurement with specialized smoothing,
    // but we still update the display metrics here
    this.updateBeaconMetrics_();

    this.updateSignals_();
    this.computeRfMetrics_();
    this.syncDomWithState();
  }

  /**
   * Put the pedestal on the program-track target at once (Phase 32 D2, the
   * S10 pull-in): the scenario says the dish is already locked there, so a
   * 2-3 deg slew at load would take the own carrier out of the beam and
   * write an UNLOCKED line nobody commanded. Nothing is reported: the target
   * did not step and the pedestal never moved.
   */
  private snapToTarget_(): void {
    this.state.azimuth = this.state.targetAzimuth;
    this.state.elevation = this.state.targetElevation;
    this.state.polarization = this.state.targetPolarization;
    this.azRate_ = 0;
    this.elRate_ = 0;
  }

  /** Step-track offsets the commanded target carries, deg (zero unless program-track with step-track on) */
  private targetOffsets_(): { az: number; el: number } {
    if (this.state.trackingMode !== 'program-track' || !this.state.isStepTrackEnabled) {
      return { az: 0, el: 0 };
    }

    return { az: this.state.stepTrackAzOffset as number, el: this.state.stepTrackElOffset as number };
  }

  /** Bank any simulated time that jumped past this frame as slew budget. */
  private noteClockJump_(dtMs?: number): void {
    const simNow = getSimulatedNowMs();
    if (this.lastSimNowMs_ !== null) {
      const simDeltaMs = simNow - this.lastSimNowMs_;
      const frameMs = dtMs !== undefined && Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 1000 / 60;
      if (simDeltaMs > frameMs + AntennaCore.SKIP_DETECT_MS) {
        this.skipSlewBudgetMs_ += simDeltaMs;
        this.skipSlewFramesLeft_ = 2;
      }
    }
    this.lastSimNowMs_ = simNow;
  }

  /**
   * Update slew - move the pedestal toward its target under the configured
   * rate and acceleration limits (phase 19.4; was constant-rate). Each axis
   * feeds the target's own rate forward, so a tracking pedestal follows a
   * moving bird without a standing lag, and brakes so it does not overshoot.
   */
  private updateSlew_(dtMs?: number, offsets: { az: number; el: number } = this.targetOffsets_()): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      this.azRate_ = 0;
      this.elRate_ = 0;
      this.lastTargetAz_ = null;
      this.lastTargetEl_ = null;
      this.lastOffsetAz_ = null;
      this.lastOffsetEl_ = null;
      return;
    }

    const maxRate = this.config.maxRate_deg_s ?? 3.0;
    const maxAccel = this.config.maxAccel_deg_s2 ?? maxRate;
    // Real frame time when the simulation loop supplies it: the clock and the
    // satellites advanced by the same dt, so the pedestal must too, or one
    // long frame leaves it a degree behind a LEO target and off-beam for the
    // frames it takes to catch up. Assume 60 Hz when called without one
    // (tests and direct callers); cap a stalled tab at a few seconds.
    const frameDt = dtMs !== undefined && Number.isFinite(dtMs) && dtMs > 0 ? Math.min(dtMs, 5000) / 1000 : 1 / 60;
    let budget = 0;
    const isClockSkip = this.skipSlewFramesLeft_ > 0;
    if (this.skipSlewFramesLeft_ > 0) {
      budget = this.skipSlewBudgetMs_ / 1000; // the skip's worth of tracking, spent now
      this.skipSlewFramesLeft_ -= 1;
      if (this.skipSlewFramesLeft_ === 0) {
        this.skipSlewBudgetMs_ = 0;
      }
    }

    // Target rates (deg/s) for feed-forward; a jump in the target (a new
    // satellite, a mode change) is not a rate
    const targetAzRate = this.targetRate_(this.lastTargetAz_, this.state.targetAzimuth, frameDt, maxRate);
    const targetElRate = this.targetRate_(this.lastTargetEl_, this.state.targetElevation, frameDt, maxRate);
    if (this.isCommandedStep_(frameDt, maxRate, isClockSkip, offsets)) {
      this.slewArrivalPending_ = true;
    }
    this.lastTargetAz_ = this.state.targetAzimuth;
    this.lastTargetEl_ = this.state.targetElevation;
    this.lastOffsetAz_ = offsets.az;
    this.lastOffsetEl_ = offsets.el;

    let isMoving = false;

    if (budget > 0) {
      // A clock jump: the pedestal had the whole skip to get there. Spend it
      // at the rate limit (acceleration is noise on that scale) and arrive at
      // rest on the target's own rate.
      const reach = maxRate * (budget + frameDt);
      const azDiff = this.state.targetAzimuth - this.state.azimuth;
      const elDiff = this.state.targetElevation - this.state.elevation;
      isMoving = Math.abs(azDiff) > 0.001 || Math.abs(elDiff) > 0.001;
      this.state.azimuth = (this.state.azimuth + Math.sign(azDiff) * Math.min(Math.abs(azDiff), reach)) as Degrees;
      this.state.elevation = (this.state.elevation + Math.sign(elDiff) * Math.min(Math.abs(elDiff), reach)) as Degrees;
      this.azRate_ = Math.abs(azDiff) <= reach ? targetAzRate : Math.sign(azDiff) * maxRate;
      this.elRate_ = Math.abs(elDiff) <= reach ? targetElRate : Math.sign(elDiff) * maxRate;
    } else {
      const az = AntennaCore.servoAxisStep_(this.state.azimuth, this.state.targetAzimuth, this.azRate_, targetAzRate, maxRate, maxAccel, frameDt);
      const el = AntennaCore.servoAxisStep_(this.state.elevation, this.state.targetElevation, this.elRate_, targetElRate, maxRate, maxAccel, frameDt);
      isMoving = az.moving || el.moving;
      this.state.azimuth = az.position as Degrees;
      this.state.elevation = el.position as Degrees;
      this.azRate_ = az.rate;
      this.elRate_ = el.rate;
    }

    // Polarization: the feed rotator, typically faster than the main axes and
    // too light for its acceleration to matter
    const polDiff = this.state.targetPolarization - this.state.polarization;
    if (Math.abs(polDiff) > 0.001) {
      const polStep = Math.sign(polDiff) * Math.min(Math.abs(polDiff), maxRate * 2 * (frameDt + budget));
      this.state.polarization = (this.state.polarization + polStep) as Degrees;
      isMoving = true;
    }

    const wasSlewing = this.state.isSlewing;
    this.state.isSlewing = isMoving;
    if (!isMoving) {
      if (wasSlewing) {
        this.reportSlewArrival_();
      }
      // A command that needed no move (already there) has no arrival
      this.slewArrivalPending_ = false;
    }
  }

  /**
   * The commanded target stepped this frame: an operator or mode command (a
   * new position, STOW, MAINT, Move to Target), not a tracker following its
   * bird. Outside program-track the target only moves on command, so any
   * change above float noise counts (Phase 33 D8); in
   * program-track only a jump faster than the pedestal could follow counts,
   * and never during a clock skip (the bird itself jumped). In program-track
   * the step is measured net of the step-track offsets (Phase 32 D1,
   * nats-r7-s06-F1): a dither probe or a held offset coming off moves the
   * target by a tenth of a beamwidth in one frame, but it is the tracker
   * climbing, not a command, so it never arms the arrival line.
   */
  private isCommandedStep_(frameDt: number, maxRate: number, isClockSkip: boolean, offsets: { az: number; el: number }): boolean {
    if (this.lastTargetAz_ === null || this.lastTargetEl_ === null) {
      return false;
    }
    const dAz = this.state.targetAzimuth - this.lastTargetAz_;
    const dEl = this.state.targetElevation - this.lastTargetEl_;
    if (this.state.trackingMode !== 'program-track') {
      // Any operator input counts, a 0.01 deg nudge included (Phase 33 D8,
      // nats-r8-s23-F2): the target only moves on command here, so the floor
      // is float noise, not the on-target window
      return Math.max(Math.abs(dAz), Math.abs(dEl)) > AntennaCore.COMMAND_STEP_EPSILON_DEG_;
    }

    const step = Math.max(Math.abs(dAz - (offsets.az - (this.lastOffsetAz_ ?? 0))), Math.abs(dEl - (offsets.el - (this.lastOffsetEl_ ?? 0))));
    if (step <= AntennaCore.ON_TARGET_DEG) {
      return false;
    }

    return !isClockSkip && step / frameDt > maxRate * 3;
  }

  /**
   * A program track that pulled in and now follows a moving bird never stops
   * slewing (a LEO pass): it has arrived once it holds lock on the target.
   */
  private checkProgramTrackArrival_(): void {
    if (!this.slewArrivalPending_ || !this.state.isSlewing || this.state.trackingMode !== 'program-track' || !this.state.isLocked) {
      return;
    }
    const error = Math.max(Math.abs(this.state.targetAzimuth - this.state.azimuth), Math.abs(this.state.targetElevation - this.state.elevation));
    if (error <= AntennaCore.ON_TARGET_DEG) {
      this.reportSlewArrival_();
    }
  }

  /** Report a commanded move's arrival once (Ops Log arrival line, nats-r6-s11-F1) */
  private reportSlewArrival_(): void {
    if (!this.slewArrivalPending_) {
      return;
    }
    this.slewArrivalPending_ = false;
    const targetSatelliteId = this.state.trackingMode === 'program-track' ? this.state.targetSatelliteId : null;
    const targetSatelliteName = targetSatelliteId === null ? null : (SimulationManager.getInstance().getSatByNoradId(targetSatelliteId)?.name ?? `NORAD ${targetSatelliteId}`);
    this.emit(Events.ANTENNA_SLEW_COMPLETE, {
      state: this.state,
      mode: this.state.trackingMode,
      azimuth: this.state.azimuth as number,
      elevation: this.state.elevation as number,
      targetSatelliteId,
      targetSatelliteName,
    });
  }

  /** Rate of a commanded target between updates, deg/s; 0 for a jump the pedestal could not follow anyway */
  private targetRate_(last: number | null, now: number, dt: number, maxRate: number): number {
    if (last === null) {
      return 0;
    }
    const rate = (now - last) / dt;
    return Math.abs(rate) > maxRate * 3 ? 0 : rate;
  }

  /**
   * One servo step on one axis: chase the target with the target's rate fed
   * forward, a braking curve sqrt(2 a |error|) toward it, and the rate and
   * acceleration limits. Snaps onto the target when it would cross it.
   */
  private static servoAxisStep_(
    position: number,
    target: number,
    rate: number,
    targetRate: number,
    maxRate: number,
    maxAccel: number,
    dt: number
  ): { position: number; rate: number; moving: boolean } {
    const error = target - position;
    if (Math.abs(error) <= 0.001 && Math.abs(rate - targetRate) <= maxAccel * dt) {
      return { position: target, rate: targetRate, moving: false };
    }

    const closing = Math.sign(error) * Math.min(maxRate, Math.sqrt(2 * maxAccel * Math.abs(error)));
    const desired = Math.max(-maxRate, Math.min(maxRate, targetRate + closing));
    const dv = Math.max(-maxAccel * dt, Math.min(maxAccel * dt, desired - rate));
    const newRate = rate + dv;
    const step = newRate * dt;

    // Crossing the target this step: land on it, moving with it
    if (Math.sign(error) !== 0 && Math.sign(error - step) !== Math.sign(error) && Math.abs(error) <= Math.abs(step)) {
      return { position: target, rate: targetRate, moving: true };
    }

    return { position: position + step, rate: newRate, moving: true };
  }

  /**
   * Program-track lock: LOCKED while the pedestal is on the commanded track,
   * judged as the beam's pattern loss between where the pedestal points and
   * where program-track (ephemeris prediction plus any step-track offset)
   * commands it, under PROGRAM_TRACK_LOCK_LOSS_DB (phase 19.4; was a 1.5 deg
   * az/el box around the true position). Like a real ACU's "on track" it knows
   * nothing of where the satellite really is: a stale ephemeris reads LOCKED
   * on the prediction while the beacon says otherwise (C2 S7, C1 S18).
   */
  private checkProgramTrackLock_(): void {
    // targetSatelliteId is guaranteed non-null by caller check
    const sat = SimulationManager.getInstance().getSatByNoradId(this.state.targetSatelliteId!);
    if (!sat) {
      if (this.state.isLocked) {
        this.state.isLocked = false;
        this.notifyStateChange_();
      }
      return;
    }

    const view = this.satView_(sat);
    const offsets = this.state.isStepTrackEnabled ? { az: this.state.stepTrackAzOffset as number, el: this.state.stepTrackElOffset as number } : { az: 0, el: 0 };
    const commandedAz = (view.predictedAz as number) + offsets.az;
    const commandedEl = Math.max(0, Math.min(90, (view.predictedEl as number) + offsets.el));
    // Servo error from the encoders: wind and jitter are invisible to the ACU
    const f = this.trackingFrequencyHz_();
    const servoErrorDeg = this.angularSeparationDeg_(commandedAz, commandedEl);
    const servoLossDb = this.antennaGain_dBi(f as Hertz) - this.patternGain_dBi_(servoErrorDeg, f);
    const withinTolerance = commandedEl > 0 && servoLossDb < AntennaCore.PROGRAM_TRACK_LOCK_LOSS_DB;

    if (withinTolerance && !this.state.isLocked) {
      this.state.isLocked = true;
      this.notifyStateChange_();
    } else if (!withinTolerance && this.state.isLocked) {
      this.state.isLocked = false;
      this.notifyStateChange_();
    }
  }

  /**
   * Gain the beam gives up toward (az, el) at the tracking frequency (the
   * beacon, else the receive band centre), dB: the pattern's drop from
   * boresight at the true great-circle off-axis angle, wind de-pointing
   * included.
   */
  pointingLossDb(az: number, el: number, frequencyHz: number = this.trackingFrequencyHz_()): number {
    const theta = this.effectiveOffAxisDeg_(az, el);
    return this.antennaGain_dBi(frequencyHz as Hertz) - this.patternGain_dBi_(theta, frequencyHz);
  }

  /** -3 dB beamwidth at the tracking frequency (the beacon, else the band centre), degrees: sizes step-track's steps */
  beamwidthAtTrackingDeg(): number {
    return this.beamwidth3dB_deg_(this.trackingFrequencyHz_());
  }

  /** Frequency the pointing is judged at: the beacon when it is in the receive band, else the band centre */
  private trackingFrequencyHz_(): number {
    const beacon = this.state.beaconFrequencyHz;
    return beacon >= this.config.minRxFrequency && beacon <= this.config.maxRxFrequency ? beacon : this.noiseReferenceHz;
  }

  /**
   * Phase 29 D8 (nats-r4-s04-F1): on the first update, a linear feed authored
   * on a GEO target that has a slot (Satellite.lookAnglesFrom) starts at that
   * satellite's skew at THIS station, whatever polarization the scenario
   * authored. The skew is geometry (geoPolarizationSkewDeg, east of the
   * station positive), so content never hand-writes it; program-track keeps
   * following it afterwards. Satellites without a slot keep the authored
   * angle (a deliberately misaligned feed elsewhere stays misaligned).
   */
  private seedPolarizationFromSlot_(): void {
    this.isPolarizationSeeded_ = true;
    const targetId = this.state.targetSatelliteId;
    if (targetId === null || targetId === undefined || (this.config.polType ?? 'linear') !== 'linear' || !this.stationLocation_) {
      return;
    }
    const sat = SimulationManager.getInstance().getSatByNoradId(targetId);
    if (!sat || sat instanceof OrbitalSatellite || sat.slotLongitudeDeg === null) {
      return;
    }
    const rotation = this.satView_(sat).rotation as number;
    if (!Number.isFinite(rotation)) {
      return;
    }
    const skew = Math.max(-90, Math.min(90, rotation)) as Degrees;
    this.state.polarization = skew;
    this.state.targetPolarization = skew;
  }

  /**
   * Update antenna target position continuously based on satellite ephemeris.
   * Called every update cycle when in program-track mode with a target satellite.
   * If step-track optimization is enabled, applies az/el offsets on top of predicted position.
   */
  private updateProgramTrackPosition_(): void {
    const sat = SimulationManager.getInstance().getSatByNoradId(this.state.targetSatelliteId!);
    if (!sat) {
      return;
    }

    // Use PREDICTED position (includes ephemeris error from TLE inaccuracy)
    // The beacon signal comes from the TRUE position (sat.az, sat.el),
    // but program-track points to where TLE predicts the satellite to be.
    const view = this.satView_(sat);
    let targetAz = view.predictedAz as number;
    let targetEl = view.predictedEl as number;

    // Step-track offsets correct the ephemeris error by finding the beacon peak
    if (this.state.isStepTrackEnabled) {
      targetAz += this.state.stepTrackAzOffset as number;
      targetEl += this.state.stepTrackElOffset as number;
    }

    // Clamp elevation to valid range
    targetEl = Math.max(0, Math.min(90, targetEl));

    // Use shortest path calculation for azimuth to avoid long slews
    this.state.targetAzimuth = this.calculateShortestPathTarget_(this.state.azimuth, targetAz as Degrees);
    this.state.targetElevation = targetEl as Degrees;

    // Polarization tracking: a linear feed follows the satellite's skew at
    // this station, as a program-tracking ACU does (phase 19.4: skew is
    // geometric now, so Maine and Vermont need different angles)
    if ((this.config.polType ?? 'linear') === 'linear' && Number.isFinite(view.rotation as number)) {
      this.state.targetPolarization = Math.max(-90, Math.min(90, view.rotation as number)) as Degrees;
    }
  }

  sync(data: Partial<AntennaState>): void {
    // A restored or synced pointing that moved the dish is where it really is: no load snap
    if ((data.azimuth !== undefined && data.azimuth !== this.state.azimuth) || (data.elevation !== undefined && data.elevation !== this.state.elevation)) {
      this.snapToAuthoredTargetPending_ = false;
    }
    this.state = { ...this.state, ...data };
    this.updateSignals_();
    this.computeRfMetrics_();
    this.notifyStateChange_();
    this.syncDomWithState();
  }

  // ========================================================================
  // HANDLERS FOR UI CLASSES AND ADAPTERS
  // ========================================================================

  handlePolarizationChange(value: number): void {
    if (!this.isLivePowered) {
      return;
    }
    this.state.polarization = value as Degrees;
    this.notifyStateChange_();
  }

  handleCircularHandednessChange(handedness: 'LHCP' | 'RHCP'): void {
    if (!this.isLivePowered) {
      return;
    }
    this.state.circularHandedness = handedness;
    this.notifyStateChange_();
  }

  handleAzimuthChange(value: number): void {
    if (!this.isLivePowered) {
      return;
    }
    if (value !== this.state.azimuth) {
      this.state.isLocked = false;
      this.state.isAutoTrackEnabled = false;
      this.state.azimuth = value as Degrees;
      // In manual mode, keep target in sync to prevent unintended slew-back
      if (this.state.trackingMode === 'manual') {
        this.state.targetAzimuth = value as Degrees;
      }
      this.notifyStateChange_();
    }
  }

  handleElevationChange(value: number): void {
    if (!this.isLivePowered) {
      return;
    }
    if (value !== this.state.elevation) {
      this.state.isLocked = false;
      this.state.isAutoTrackEnabled = false;
      this.state.elevation = value as Degrees;
      // In manual mode, keep target in sync to prevent unintended slew-back
      if (this.state.trackingMode === 'manual') {
        this.state.targetElevation = value as Degrees;
      }
      this.notifyStateChange_();
    }
  }

  handleLoopbackToggle(isSwitchUp: boolean): void {
    if (!this.state.isOperational || !this.isLivePowered) {
      return;
    }

    this.state.isLoopback = isSwitchUp;

    this.notifyStateChange_();

    this.updateSignals_();
    this.syncDomWithState();
  }

  handleAutoTrackToggle(isSwitchUp: boolean): void {
    if (!this.state.isOperational || !this.isLivePowered) {
      return;
    }

    // Clear any existing timeout to prevent memory leaks
    if (this.lockAcquisitionTimeout_) {
      SimClock.clearTimer(this.lockAcquisitionTimeout_);
      this.lockAcquisitionTimeout_ = null;
    }

    this.state.isAutoTrackSwitchUp = isSwitchUp;
    this.state.isAutoTrackEnabled = isSwitchUp;
    const sim = SimulationManager.getInstance();
    // Auto-track can only pull in a satellite whose carrier it is receiving
    // inside the main lobe (phase 19.4: was a +/-2 deg az/el box): the
    // strongest such carrier wins.
    const acquirable = this.state.rxSignalsIn.filter((sig) => {
      const sat = sig.noradId ? sim.getSatByNoradId(sig.noradId) : undefined;
      if (!sat) return false;
      const view = this.satView_(sat);
      return this.effectiveOffAxisDeg_(view.az, view.el) <= this.mainLobeEdgeDeg_(sig.frequency as number);
    });
    const strongestSignal = acquirable.reduce((prev, curr) => (prev.power > curr.power ? prev : curr), { power: -Infinity } as RfSignal);

    if (isSwitchUp && strongestSignal.power > -Infinity) {
      const sat = SimulationManager.getInstance().getSatByNoradId(strongestSignal.noradId);
      const view = this.satView_(sat!);

      // Set target position - actual position will slew in update loop
      // Use shortest path calculation to avoid rotating the long way around
      this.state.targetAzimuth = this.calculateShortestPathTarget_(this.state.azimuth, view.az);
      this.state.targetElevation = view.el;

      // Simulate lock acquisition delay with timeout tracking
      this.lockAcquisitionTimeout_ = SimClock.setTimeout(() => {
        this.state.isLocked = true;
        this.lockAcquisitionTimeout_ = null;
        this.updateSignals_();
        this.notifyStateChange_();
        this.syncDomWithState();
      }, 3000); // 3 second delay to acquire lock
    } else {
      this.state.isAutoTrackEnabled = false;
      this.state.isLocked = false;
    }

    this.updateSignals_();
    this.notifyStateChange_();
    this.syncDomWithState();
  }

  /** The operator's power switch AND the physical plant's supply (read time only; the switch state is never rewritten) */
  get isLivePowered(): boolean {
    return this.state.isPowered && plantPowers('antenna');
  }

  handlePowerToggle(isPowered?: boolean): void {
    this.state.isPowered = isPowered ?? !this.state.isPowered;

    // Clear lock acquisition timeout when powering off
    if (!this.state.isPowered && this.lockAcquisitionTimeout_) {
      SimClock.clearTimer(this.lockAcquisitionTimeout_);
      this.lockAcquisitionTimeout_ = null;
    }

    // If turning off, also turn off track and locked
    if (this.state.isPowered) {
      // If turning on, ensure operational
      SimClock.setTimeout(() => {
        this.state.isOperational = true;
        this.notifyStateChange_();
        this.updateSignals_();
        this.syncDomWithState();
      }, 3000); // 3 second power-up delay
    } else {
      this.state.isLocked = false;
      this.state.isAutoTrackEnabled = false;
      this.state.isAutoTrackSwitchUp = false;
      // Power off drops the step-track receiver: the operator re-arms it after
      // power-up (phase 27, r2-s06-F2)
      this.stepTrackController_.stop();
      this.state.isStepTrackEnabled = false;
      this.state.stepTrackAzOffset = 0 as Degrees;
      this.state.stepTrackElOffset = 0 as Degrees;
      this.state.isBeaconLocked = false;
      this.state.trackingMode = 'manual';
      // Sync targets to prevent movement when power is restored
      this.state.targetAzimuth = this.state.azimuth;
      this.state.targetElevation = this.state.elevation;
      this.state.targetPolarization = this.state.polarization;
      this.state.stagedTargetAzimuth = null;
      this.state.stagedTargetElevation = null;
      this.state.stagedTargetPolarization = null;
      this.state.stagedTrackingMode = null;
      this.state.hasStagedChanges = false;
      this.notifyStateChange_();
      this.updateSignals_();
      this.syncDomWithState();
    }
  }

  // ========================================================================
  // TRACKING MODE HANDLERS
  // ========================================================================

  /**
   * Handle tracking mode change
   * Stow: Move to El=90° at the current azimuth (safe storage)
   * Maintenance: Move to El=5° for feed access
   * Manual: Operator controls Az/El/Pol directly
   * Program Track: Continuously follow TLE ephemeris (with optional step-track optimization)
   */
  /**
   * The ACU mode buttons. STOW and MAINT stage the mode with its park
   * elevation: the applied mode keeps running (and the card keeps showing it)
   * until APPLY commits both (phase 29 D4, nats-r3-s11-F2). MANUAL and
   * PROGRAM switch at once, dropping any staged park mode.
   */
  stageTrackingModeChange(mode: TrackingMode): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    const isParkMode = mode === 'stow' || mode === 'maintenance';
    if (!isParkMode || mode === this.state.trackingMode) {
      this.handleTrackingModeChange(mode);
      return;
    }

    this.state.stagedTrackingMode = mode;
    // Zenith for STOW (at the current azimuth), 5 deg for feed access
    this.state.stagedTargetElevation = (mode === 'stow' ? 90 : 5) as Degrees;
    this.state.hasStagedChanges = true;
    this.notifyStateChange_();
    this.syncDomWithState();
  }

  handleTrackingModeChange(mode: TrackingMode): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }

    this.switchTrackingMode_(mode);
    this.updateSignals_();
    this.notifyStateChange_();
    this.syncDomWithState();
  }

  /** The mode switch itself, without notifying (APPLY notifies once for all it commits) */
  private switchTrackingMode_(mode: TrackingMode): void {
    this.state.stagedTrackingMode = null;

    // Clear any existing lock acquisition timeout
    if (this.lockAcquisitionTimeout_) {
      SimClock.clearTimer(this.lockAcquisitionTimeout_);
      this.lockAcquisitionTimeout_ = null;
    }

    // Stop step-track controller if step-track was enabled
    if (this.state.isStepTrackEnabled) {
      this.stepTrackController_.stop();
    }

    this.state.trackingMode = mode;

    // Reset tracking state when changing modes
    this.state.isLocked = false;
    this.state.isBeaconLocked = false;
    this.state.isAutoTrackEnabled = false;
    this.state.isAutoTrackSwitchUp = false;
    this.state.beaconPower = null;
    this.state.beaconCN = null;
    this.smoothedBeaconCN_ = null;
    this.state.targetSatelliteId = null;

    // Clear step-track optimization state
    this.state.isStepTrackEnabled = false;
    this.state.stepTrackAzOffset = 0 as Degrees;
    this.state.stepTrackElOffset = 0 as Degrees;

    switch (mode) {
      case 'stow':
        // Stage target to the safe storage position: zenith, at the current
        // azimuth (phase 19.4: driving to Az 0 first cost a 9 m pedestal up to
        // six minutes for nothing). Requires Apply before the antenna moves.
        this.state.stagedTargetElevation = 90 as Degrees;
        this.state.hasStagedChanges = true;
        break;

      case 'maintenance':
        // Stage target to maintenance position (low elevation for feed access)
        // Requires Apply button before antenna moves
        this.state.stagedTargetElevation = 5 as Degrees;
        this.state.hasStagedChanges = true;
        break;

      case 'manual':
      case 'program-track':
        // Set target to current position to prevent unintended movement
        // Clear any staged position changes from previous modes (e.g., stow → manual)
        this.state.targetAzimuth = this.state.azimuth;
        this.state.targetElevation = this.state.elevation;
        this.state.targetPolarization = this.state.polarization;
        this.state.stagedTargetAzimuth = null;
        this.state.stagedTargetElevation = null;
        this.state.stagedTargetPolarization = null;
        this.state.hasStagedChanges = false;
        break;
    }
  }

  /**
   * Set target satellite for program track mode
   * Also sets beacon frequency from the satellite's transponder configuration
   */
  handleTargetSatelliteChange(noradId: number | null): void {
    const isNewTarget = noradId !== this.state.targetSatelliteId;
    this.state.targetSatelliteId = noradId;

    // Set beacon frequency from satellite's transponder beacon (if available)
    if (noradId !== null) {
      const sat = SimulationManager.getInstance().getSatByNoradId(noradId);
      const beacon = sat?.transponders[0]?.beacon;
      if (beacon?.frequency) {
        this.state.beaconFrequencyHz = beacon.frequency as number;
      }
      // A program track on a new bird pulls in from the next frame: this
      // emission is the command-time line and carries the new beacon, so it
      // must read UNLOCKED too (Phase 32 D2; the logger writes the mode line
      // on the first beacon change, not on Move to Target's emission)
      if (sat && isNewTarget && this.state.trackingMode === 'program-track' && this.isLivePowered && this.state.isOperational) {
        const view = this.satView_(sat);
        this.markRepositioningIfAway_(this.calculateShortestPathTarget_(this.state.azimuth, view.az), view.el as number);
      }
    }

    // Offsets climbed on the old satellite mean nothing on the new one
    if (isNewTarget) {
      this.rearmStepTrack_();
    }

    this.notifyStateChange_();
  }

  /**
   * Restart an armed step-track from the program-track pointing (phase 27,
   * r2-s06-F2): on a new target or a Move to Target the old offsets are
   * stale. Nothing happens if step-track is off.
   */
  private rearmStepTrack_(): void {
    if (!this.state.isStepTrackEnabled || !this.isLivePowered) {
      return;
    }
    this.state.stepTrackAzOffset = 0 as Degrees;
    this.state.stepTrackElOffset = 0 as Degrees;
    this.state.isAutoTrackEnabled = true;
    this.state.isAutoTrackSwitchUp = true;
    this.stepTrackController_.start();
  }

  /** Step-track armed but no beacon to climb yet (the ACU shows SEARCHING) */
  get isStepTrackSearching(): boolean {
    return this.state.isStepTrackEnabled && this.stepTrackController_.isSearching;
  }

  /**
   * Move antenna to target satellite position (for program track)
   */
  moveToTargetSatellite(): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    if (this.state.targetSatelliteId === null) {
      return;
    }
    this.moveToTargetSatellite_();
    this.rearmStepTrack_();
  }

  private moveToTargetSatellite_(): void {
    if (this.state.targetSatelliteId === null) {
      return;
    }
    const sat = SimulationManager.getInstance().getSatByNoradId(this.state.targetSatelliteId);
    if (!sat) {
      return;
    }

    // Set target position - actual position will slew in update loop
    // Use shortest path calculation to avoid rotating the long way around
    const view = this.satView_(sat);
    this.state.targetAzimuth = this.calculateShortestPathTarget_(this.state.azimuth, view.az);
    this.state.targetElevation = view.el;

    this.markRepositioningIfAway_(this.state.targetAzimuth, this.state.targetElevation);

    // Set beacon frequency from satellite's transponder beacon (if available)
    const beacon = sat.transponders[0]?.beacon;
    if (beacon?.frequency) {
      this.state.beaconFrequencyHz = beacon.frequency as number;
    }

    this.updateSignals_();
    this.notifyStateChange_();
    this.syncDomWithState();
  }

  /**
   * A real move starts now (Phase 32 D2, nats-r7-s04-F1): when the commanded
   * pointing is more than ON_TARGET_DEG from where the dish is, the
   * command-time state change already reads slewing and UNLOCKED, not the
   * lock the dish held on the old pointing until the next frame catches up.
   */
  private markRepositioningIfAway_(az: number, el: number): void {
    const travelDeg = Math.max(Math.abs(az - (this.state.azimuth as number)), Math.abs(el - (this.state.elevation as number)));
    if (travelDeg <= AntennaCore.ON_TARGET_DEG) {
      return;
    }
    this.state.isSlewing = true;
    this.state.isLocked = false;
    this.state.isBeaconLocked = false;
  }

  // ========================================================================
  // BEACON TRACKING HANDLERS
  // ========================================================================

  handleBeaconFrequencyChange(frequencyHz: number): void {
    this.state.beaconFrequencyHz = frequencyHz;
    this.notifyStateChange_();
  }

  handleBeaconSearchBwChange(bandwidthHz: number): void {
    this.state.beaconSearchBwHz = bandwidthHz;
    this.notifyStateChange_();
  }

  /**
   * Measure beacon metrics and update state
   * Called on each update cycle when antenna is powered and in active mode
   * This is mode-independent - works in manual, program-track, and step-track
   */
  updateBeaconMetrics_(): void {
    // Only measure if powered and operational. Under an ACU automation fault
    // the tracking receiver's readout and lock logic are the dead processor's:
    // the ACU and Dashboard show no beacon C/N and lock UNKNOWN (nats-s23-F5);
    // the spectrum analyzer and modem are the RF truth.
    if (!this.isLivePowered || !this.state.isOperational || this.state.isAcuAutomationFaulted) {
      this.state.beaconPower = null;
      this.state.beaconCN = null;
      this.smoothedBeaconCN_ = null;
      if (this.state.isAcuAutomationFaulted) {
        this.state.isBeaconLocked = false;
        this.state.isLocked = false;
      }
      return;
    }

    // No beacon receiver without a front end (bench antennas): leave the state alone
    if (!this.rfFrontEnd_) {
      return;
    }

    // Measure beacon metrics
    const { power, cn } = this.measureBeaconMetrics();

    // Update raw power state
    this.state.beaconPower = power;

    // Apply EMA smoothing to C/N for stable display
    if (cn !== null) {
      if (this.smoothedBeaconCN_ === null) {
        this.smoothedBeaconCN_ = cn;
      } else {
        this.smoothedBeaconCN_ = this.beaconCNSmoothingAlpha_ * cn + (1 - this.beaconCNSmoothingAlpha_) * this.smoothedBeaconCN_;
      }
      this.state.beaconCN = this.smoothedBeaconCN_;

      // Update lock state based on C/N threshold (only when step-track is not enabled)
      // Step-track manages its own lock state with different thresholds
      if (!this.state.isStepTrackEnabled) {
        const wasLocked = this.state.isBeaconLocked;
        if (this.isRepositioning) {
          // Moving off the bird on purpose (STOW, MAINT, a manual move, a
          // program track pulling in): the tracking receiver does not
          // re-acquire mid-slew, so a STOW that starts on the satellite does
          // not read LOCKED (nats-r6-s03-F1, r6-s11-F1)
          this.state.isBeaconLocked = false;
        } else if (!wasLocked && this.smoothedBeaconCN_ >= this.beaconLockAcquireCN_) {
          this.state.isBeaconLocked = true;
        } else if (wasLocked && this.smoothedBeaconCN_ < this.beaconLockAcquireCN_) {
          this.state.isBeaconLocked = false;
        }
      }
    } else {
      // No beacon in the search window: the readout says so. (Phase 19.2
      // removed the scenario-seeded beaconCN that used to stand in until a
      // measurement arrived: it showed a second C/N scale beside the live one.)
      this.smoothedBeaconCN_ = null;
      this.state.beaconCN = null;
      if (!this.state.isStepTrackEnabled) {
        this.state.isBeaconLocked = false;
      }
    }
  }

  /**
   * Measure current beacon power and C/N ratio
   * Filters received signals to find beacon within configured frequency range
   * @returns Object with power (dBm) and cn (dB), both null if no signal
   */
  measureBeaconMetrics(): { power: number | null; cn: number | null } {
    // Need RF front-end attached to measure beacon
    if (!this.rfFrontEnd_) {
      return { power: null, cn: null };
    }

    // The beacon receiver is tuned in RF; find it at the IF the LNB puts it
    // (its own LO, drift and direct-sampling mode included)
    const lnb = this.rfFrontEnd_.lnbModule;
    const loHz = lnb.state.loFrequency * 1e6;
    const beaconHz = this.state.beaconFrequencyHz;
    let beaconFreq: number;
    if (typeof lnb.calculateIfFrequency === 'function') {
      beaconFreq = lnb.calculateIfFrequency(beaconHz as RfFrequency) as number;
    } else {
      beaconFreq = beaconHz > 0 && loHz > 0 ? downconvertIfFrequencyHz({ rfHz: beaconHz, loHz }) : Math.abs(loHz - beaconHz);
    }
    const searchBw = this.state.beaconSearchBwHz;

    // Find signals within beacon search bandwidth (use AGC output for consistency with spectrum analyzer)
    const beaconSignals = this.rfFrontEnd_.agcModule.outputSignals.filter((sig) => {
      const freqDiff = Math.abs((sig.frequency as number) - beaconFreq);
      return freqDiff <= searchBw / 2;
    });

    if (beaconSignals.length === 0) {
      return { power: null, cn: null };
    }

    // Get strongest signal power in beacon range (includes full RX chain gain)
    const strongestPower = beaconSignals.reduce((max, sig) => Math.max(max, sig.power as number), -Infinity);

    if (strongestPower === -Infinity) {
      return { power: null, cn: null };
    }

    // Get noise floor using TRACKING bandwidth (narrow beacon receiver)
    const trackingBw = this.state.beaconTrackingBwHz;
    const { noiseFloorNoGain, shouldApplyGain } = this.rfFrontEnd_.couplerModule.signalPathManager.getNoiseFloorAt(TapPoint.RX_IF, trackingBw as Hertz);

    // Apply gain to noise floor to match signal reference frame
    const noiseFloor = shouldApplyGain ? noiseFloorNoGain + this.rfFrontEnd_.couplerModule.signalPathManager.getTotalRxGain() : noiseFloorNoGain;

    // C/N = Signal Power - Noise Floor (both with full RX chain gain applied).
    // An unpowered LNB or a carrier far under the floor is no beacon at all.
    const cn = usableBeaconCn(strongestPower - noiseFloor, this.rfFrontEnd_.lnbModule.isLivePowered);
    if (cn === null) {
      return { power: null, cn: null };
    }

    return { power: strongestPower, cn };
  }

  // ========================================================================
  // ENVIRONMENTAL CONTROL HANDLERS
  // ========================================================================

  handleHeaterToggle(enabled: boolean): void {
    if (!this.isLivePowered) {
      return;
    }
    this.state.isHeaterEnabled = enabled;
    this.notifyStateChange_();
  }

  handleRainBlowerToggle(enabled: boolean): void {
    if (!this.isLivePowered) {
      return;
    }
    this.state.isRainBlowerEnabled = enabled;
    this.notifyStateChange_();
  }

  /**
   * Update ice accumulation on the feed horn (called by WeatherManager)
   * @param degradation_dB - Current ice degradation in dB (0 = no ice)
   */
  updateIceAccumulation(degradation_dB: number): void {
    this.state.iceAccumulation_dB = degradation_dB;
    this.notifyStateChange_();
  }

  /**
   * Update elevated sky-noise degradation on the receive path (called by
   * WeatherManager for sun-transit events). RX-only: the uplink is unaffected.
   * A noise rise, not a loss: `systemNoise` turns it into the solar antenna
   * temperature that raises the system noise by this many dB (Phase 19.2).
   * @param degradation_dB - Current sky-noise rise in dB (0 = nominal)
   */
  updateSkyNoiseDegradation(degradation_dB: number): void {
    this.state.skyNoiseDegradation_dB = degradation_dB;
    this.notifyStateChange_();
  }

  /**
   * Update the rain rate over the site (called by WeatherManager for rain and
   * storm events). Both link directions see the loss, at their own frequency.
   * @param rainRate_mmh - Rain rate in mm/h (0 = dry)
   */
  updateRainRate(rainRate_mmh: number): void {
    this.state.rainRate_mmh = Math.max(0, rainRate_mmh);
    this.notifyStateChange_();
  }

  /**
   * Update the wind speed over the site (called by WeatherManager for wind and
   * storm events). Wind load de-points the beam (`windDePointingDeg`).
   * @param windSpeed_mps - Sustained wind in m/s (0 = calm)
   */
  updateWindSpeed(windSpeed_mps: number): void {
    this.state.windSpeed_mps = Math.max(0, windSpeed_mps);
    this.notifyStateChange_();
  }

  /**
   * Beam de-pointing from wind load, degrees: the config's coefficient times
   * the wind speed (phase 19.4). The direction relative to the target is
   * random, so it is combined with the off-axis angle in quadrature.
   */
  get windDePointingDeg(): number {
    return (this.config.windDePointingCoef_deg_per_mps ?? 0) * this.state.windSpeed_mps;
  }

  /**
   * Rain attenuation (dB) along the current slant path at frequency `f_Hz`.
   *
   * Instantaneous scenario rain cell: P.838-3 specific loss and the authored
   * weather model's finite-cell path factor. The rain rate comes from the
   * mission clock. Annual exceedance predictions use annualRainLossDb.
   */
  rainAttenuation_dB(f_Hz: number, elevation_deg: number = this.state.elevation, tilt_deg: number = this.feedRainTiltDeg_()): number {
    const R = this.state.rainRate_mmh;
    if (!(R > 0)) {
      return 0;
    }

    // Below the horizon no signal is received (orbital satellites return no view, legacy ones are skipped at
    // el <= 0), so there is no path to attenuate: 0 dB, not a clamp to some low elevation.
    if (!(elevation_deg > 0)) {
      return 0;
    }

    // P.618 slant-path method is valid to 55 GHz (ANT-RAIN-01); no carrier in the repo is above it.
    if (f_Hz / 1e9 > AntennaCore.RAIN_MAX_FREQUENCY_GHZ) {
      throw new RangeError(`rain attenuation is defined to ${AntennaCore.RAIN_MAX_FREQUENCY_GHZ} GHz, got ${f_Hz / 1e9} GHz`);
    }
    // Below the P.838-3 1 GHz floor the loss is taken as 0 (DEV-PROP-03 treats gas the same way; rftk stays strict).
    if (f_Hz > 0 && f_Hz / 1e9 < AntennaCore.RAIN_MIN_FREQUENCY_GHZ) {
      return 0;
    }
    const fGHz = f_Hz / 1e9;
    const gamma_dB_km = specificRainDbPerKm(fGHz, R, elevation_deg, tilt_deg);
    // P.618-14 step 2 slant length (flat earth from 5 deg, curved earth below), at the authored rain height.
    const slantKm = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: AntennaCore.RAIN_HEIGHT_KM, elevationDeg: elevation_deg });
    const groundKm = slantKm * Math.cos((elevation_deg * Math.PI) / 180);
    // Authored rain-cell model. Origin: ITU-R P.530-12 section 2.4.1 eqs (32)-(33), the terrestrial distance factor
    // r = 1/(1 + d/d0), d0 = 35 exp(-0.015 R0.01) with R0.01 capped at 100 mm/h, for long-term statistics at 0.01 % of
    // time (later P.530 revisions replace it). Departures: R is the instantaneous rate, not R0.01, and is not capped;
    // the factor is applied to a slant path's ground projection; the result is one rain cell's attenuation. rftk
    // excludes this adaptation (matrix row PROP-RAIN-03b, owner decision 2026-12-16) and offers only the published
    // statistical methods (terrestrialRainAttenuationP530, rainAttenuationP618).
    const reduction = 1 / (1 + groundKm / (35 * Math.exp(-0.015 * R)));

    return gamma_dB_km * slantKm * reduction;
  }

  /**
   * P.838-3 polarization tilt of the wave this feed is set up to receive, for rain figures that are not tied to
   * one carrier (alarms, displays, sky noise): circular feeds 45 degrees, linear feeds their skew from horizontal.
   */
  private feedRainTiltDeg_(): number {
    return this.config.polType === 'circular' ? 45 : (this.state.polarization as number);
  }

  /** P.838-3 tilt for one carrier; a carrier with no polarization recorded uses the feed's. */
  private carrierRainTiltDeg_(polarization: string | null | undefined, rotation_deg: number | undefined): number {
    return polarization === 'H' || polarization === 'V' || polarization === 'RHCP' || polarization === 'LHCP'
      ? rainTiltDeg(polarization, rotation_deg ?? 0)
      : this.feedRainTiltDeg_();
  }

  /**
   * Rain attenuation at the middle of this antenna's receive band and its current elevation (for alarms and
   * displays). Phase 51 FUND-FREQ-01: was a band-letter table (V at 40 GHz, Ka at 20 GHz) that ignored what the
   * antenna actually receives.
   */
  get rainAttenuationDb(): number {
    return this.rainAttenuation_dB(this.noiseReferenceHz);
  }

  // ========================================================================
  // FINE ADJUSTMENT METHODS
  // ========================================================================

  /**
   * Adjust azimuth by delta degrees
   * Used by fine adjustment buttons (+/- 0.01, 1, 10 degrees)
   */
  adjustAzimuth(delta: number): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    if (this.state.trackingMode !== 'manual') {
      return; // Only allow in manual mode
    }
    const newValue = this.state.azimuth + delta;
    this.handleAzimuthChange(newValue);
  }

  /**
   * Adjust elevation by delta degrees
   * Used by fine adjustment buttons (+/- 0.01, 1, 10 degrees)
   */
  adjustElevation(delta: number): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    if (this.state.trackingMode !== 'manual') {
      return; // Only allow in manual mode
    }
    // Clamp elevation between 0 and 90 degrees
    const newValue = Math.max(0, Math.min(90, this.state.elevation + delta));
    this.handleElevationChange(newValue);
  }

  /**
   * Adjust polarization by delta degrees
   * Used by fine adjustment buttons (+/- 0.01, 1, 10 degrees)
   */
  adjustPolarization(delta: number): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    // Clamp polarization between -90 and 90 degrees
    const newValue = Math.max(-90, Math.min(90, this.state.polarization + delta));
    this.handlePolarizationChange(newValue);
  }

  // ========================================================================
  // STAGED CHANGES METHODS (Apply Button Pattern)
  // ========================================================================

  /**
   * Stage azimuth change - does not apply until applyChanges() is called
   */
  stageAzimuthChange(delta: number): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    if (this.state.trackingMode !== 'manual') {
      return; // Only allow in manual mode
    }

    const base = this.state.stagedTargetAzimuth ?? this.state.targetAzimuth;
    let newAz = base + delta;

    // Normalize for continuous azimuth antennas
    if (this.config.azContinuous) {
      newAz = this.normalizeAzimuth_(newAz);
    }

    this.state.stagedTargetAzimuth = newAz as Degrees;
    this.state.hasStagedChanges = true;
    this.notifyStateChange_();
  }

  /**
   * Stage elevation change - does not apply until applyChanges() is called
   */
  stageElevationChange(delta: number): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    if (this.state.trackingMode !== 'manual') {
      return; // Only allow in manual mode
    }

    const base = this.state.stagedTargetElevation ?? this.state.targetElevation;
    // Clamp elevation between configured range or default 0-90
    const [minEl, maxEl] = this.config.elRange_deg ?? [0, 90];
    const newEl = Math.max(minEl, Math.min(maxEl, base + delta));

    this.state.stagedTargetElevation = newEl as Degrees;
    this.state.hasStagedChanges = true;
    this.notifyStateChange_();
  }

  /**
   * Stage polarization change - does not apply until applyChanges() is called
   */
  stagePolarizationChange(delta: number): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }

    const base = this.state.stagedTargetPolarization ?? this.state.targetPolarization;
    // Clamp polarization between -90 and 90 degrees
    const newPol = Math.max(-90, Math.min(90, base + delta));

    this.state.stagedTargetPolarization = newPol as Degrees;
    this.state.hasStagedChanges = true;
    this.notifyStateChange_();
  }

  /**
   * Stage beacon frequency change - does not apply until applyChanges() is called
   */
  stageBeaconFrequencyChange(frequencyHz: number): void {
    this.state.stagedBeaconFrequencyHz = frequencyHz;
    this.state.hasStagedChanges = true;
    this.notifyStateChange_();
  }

  /**
   * Stage beacon search bandwidth change - does not apply until applyChanges() is called
   */
  stageBeaconSearchBwChange(bandwidthHz: number): void {
    this.state.stagedBeaconSearchBwHz = bandwidthHz;
    this.state.hasStagedChanges = true;
    this.notifyStateChange_();
  }

  /**
   * Toggle step-track optimization on/off within program-track mode.
   * Step-track applies small az/el offsets on top of the program-track position
   * to maximize beacon signal strength.
   */
  handleStepTrackToggle(enabled: boolean): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    if (this.state.trackingMode !== 'program-track') {
      return;
    }

    if (enabled) {
      this.startStepTrack();
    } else {
      this.stopStepTrack();
    }
  }

  /**
   * Start step tracking optimization - begins the hill-climbing algorithm.
   * Step-track applies small az/el offsets on top of the program-track position.
   * Should be called after beacon frequency is configured and in program-track mode.
   */
  startStepTrack(): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }
    if (this.state.trackingMode !== 'program-track') {
      return;
    }

    // Apply any staged beacon settings first
    if (this.state.stagedBeaconFrequencyHz !== null) {
      this.state.beaconFrequencyHz = this.state.stagedBeaconFrequencyHz;
      this.state.stagedBeaconFrequencyHz = null;
    }
    if (this.state.stagedBeaconSearchBwHz !== null) {
      this.state.beaconSearchBwHz = this.state.stagedBeaconSearchBwHz;
      this.state.stagedBeaconSearchBwHz = null;
    }
    this.state.hasStagedChanges = false;

    this.state.isStepTrackEnabled = true;
    this.stepTrackController_.start();
    this.state.isAutoTrackEnabled = true;
    this.state.isAutoTrackSwitchUp = true;
    this.notifyStateChange_();
  }

  /**
   * Stop step tracking optimization.
   * Clears the az/el offsets and returns to pure program-track following.
   */
  stopStepTrack(): void {
    this.stepTrackController_.stop();
    this.state.isStepTrackEnabled = false;
    this.state.stepTrackAzOffset = 0 as Degrees;
    this.state.stepTrackElOffset = 0 as Degrees;
    this.state.isAutoTrackEnabled = false;
    this.state.isAutoTrackSwitchUp = false;
    this.state.isBeaconLocked = false;
    this.notifyStateChange_();
  }

  /**
   * Clear step-track offsets without stopping the optimization.
   * Useful for resetting to the pure program-track position while keeping step-track active.
   */
  clearStepTrackOffsets(): void {
    this.state.stepTrackAzOffset = 0 as Degrees;
    this.state.stepTrackElOffset = 0 as Degrees;
    this.notifyStateChange_();
  }

  /**
   * Apply all staged changes
   * Validates limits before applying and triggers FAULT if exceeded
   */
  applyChanges(): void {
    if (!this.isLivePowered || !this.state.isOperational) {
      return;
    }

    // A staged STOW/MAINT commits first: the mode switch (lock and tracking
    // dropped) re-stages its park elevation, which is applied below
    const stagedMode = this.state.stagedTrackingMode;
    if (stagedMode) {
      this.switchTrackingMode_(stagedMode);
      this.updateSignals_();
    }

    // Clear any previous fault
    this.state.hasFault = false;
    this.state.faultMessage = null;

    // Apply staged azimuth with limit checking
    if (this.state.stagedTargetAzimuth !== null) {
      const az = this.state.stagedTargetAzimuth;

      // Check limits for non-continuous antennas
      if (!this.config.azContinuous) {
        const [minAz, maxAz] = this.config.azRange_deg ?? [-180, 540];
        if (az < minAz || az > maxAz) {
          // FAULT - azimuth limit exceeded
          this.state.hasFault = true;
          this.state.faultMessage = `Azimuth ${az.toFixed(1)}° exceeds limit [${minAz}°, ${maxAz}°]`;
          this.notifyStateChange_();
          return;
        }
      }

      this.state.targetAzimuth = az;
      this.state.stagedTargetAzimuth = null;

      // Break lock when moving in manual mode
      this.state.isLocked = false;
      this.state.isAutoTrackEnabled = false;
    }

    // Apply staged elevation with limit checking
    if (this.state.stagedTargetElevation !== null) {
      const el = this.state.stagedTargetElevation;
      const [minEl, maxEl] = this.config.elRange_deg ?? [0, 90];

      if (el < minEl || el > maxEl) {
        // FAULT - elevation limit exceeded
        this.state.hasFault = true;
        this.state.faultMessage = `Elevation ${el.toFixed(1)}° exceeds limit [${minEl}°, ${maxEl}°]`;
        this.notifyStateChange_();
        return;
      }

      this.state.targetElevation = el;
      this.state.stagedTargetElevation = null;

      // Break lock when moving in manual mode
      this.state.isLocked = false;
      this.state.isAutoTrackEnabled = false;
    }

    // Apply staged polarization
    if (this.state.stagedTargetPolarization !== null) {
      this.state.targetPolarization = this.state.stagedTargetPolarization;
      this.state.stagedTargetPolarization = null;
    }

    // Apply staged beacon frequency
    if (this.state.stagedBeaconFrequencyHz !== null) {
      this.state.beaconFrequencyHz = this.state.stagedBeaconFrequencyHz;
      this.state.stagedBeaconFrequencyHz = null;
    }

    // Apply staged beacon search bandwidth
    if (this.state.stagedBeaconSearchBwHz !== null) {
      this.state.beaconSearchBwHz = this.state.stagedBeaconSearchBwHz;
      this.state.stagedBeaconSearchBwHz = null;
    }

    this.state.hasStagedChanges = false;
    this.notifyStateChange_();
  }

  /**
   * Discard all staged changes without applying
   */
  discardChanges(): void {
    this.state.stagedTargetAzimuth = null;
    this.state.stagedTargetElevation = null;
    this.state.stagedTargetPolarization = null;
    this.state.stagedBeaconFrequencyHz = null;
    this.state.stagedBeaconSearchBwHz = null;
    this.state.stagedTrackingMode = null;
    this.state.hasStagedChanges = false;
    this.state.hasFault = false;
    this.state.faultMessage = null;
    this.notifyStateChange_();
  }

  /**
   * Normalize azimuth to 0-359.999° range
   * Used for continuous rotation antennas
   */
  private normalizeAzimuth_(az: number): number {
    return ((az % 360) + 360) % 360;
  }

  /**
   * Calculate target azimuth for shortest path rotation to a satellite
   * Returns a target that may be outside 0-360 range to ensure shortest rotation
   */
  private calculateShortestPathTarget_(currentAz: Degrees, satAz: Degrees): Degrees {
    const signedDiff = satAz - currentAz;
    // Normalize difference to [-180, 180] for shortest path
    const shortestDiff = signedDiff > 180 ? signedDiff - 360 : signedDiff < -180 ? signedDiff + 360 : signedDiff;
    return (currentAz + shortestDiff) as Degrees;
  }

  // ========================================================================
  // GETTERS
  // ========================================================================

  get normalizedAzimuth(): Degrees {
    // Normalize azimuth between 0 and 359.9999 degrees
    return (((this.state.azimuth % 360) + 360) % 360) as Degrees;
  }

  get txSignalsIn(): RfSignal[] {
    return this.rfFrontEnd_?.omtModule.txSignalsOut ?? [];
  }

  get txSignalsOut(): RfSignal[] {
    if (!this.rfFrontEnd_) {
      return [];
    }

    return this.rfFrontEnd_.omtModule.txSignalsOut.map((sig: RfSignal) => {
      const f_Hz = sig.frequency as number;

      // A linear carrier leaves the feed at the feed angle (its H or V label
      // adds the 90 deg of the V port) and is charged no polarization loss
      // here: the satellite couples it into its own ports from the angle. A
      // circular carrier keeps the handedness model.
      const isLinear = this.isLinearCarrier_(sig);
      const polLoss = isLinear
        ? 0
        : this.polMismatchLoss_dB_(
            sig.polarization as 'H' | 'V' | 'RHCP' | 'LHCP',
            this.config.polType ?? 'linear',
            Math.abs((sig.rotation ?? 0) - this.state.polarization) as Degrees
          );

      // Frequency-dependent feed loss + ice accumulation on feed horn + rain
      // on the uplink path (Ku/Ka uplinks fade harder than the downlink)
      const feedLoss =
        this.feedLossAt_(f_Hz) + this.state.iceAccumulation_dB + this.rainAttenuation_dB(f_Hz, this.state.elevation, this.carrierRainTiltDeg_(sig.polarization, sig.rotation));

      // Antenna gain with Ruze + blockage
      const antennaGain = this.antennaGain_dBi(sig.frequency);

      // Calculate transmitted power
      const txPower = (sig.power - polLoss - feedLoss + antennaGain) as dBm;

      return {
        ...sig,
        power: txPower,
        ...(isLinear ? { rotation: this.state.polarization } : {}),
      };
    });
  }

  /**
   * The polarization loss the tracked carrier actually gets: for a linear
   * feed, the OMT's receive-port coupling of the target satellite's carrier
   * nearest the metrics frequency (its beacon), at that carrier's angle.
   * Without a target satellite the carrier is taken as aligned to the feed,
   * leaving only the leakage floor. A circular feed keeps the handedness model.
   */
  private trackedPolLoss_dB_(frequency: Hertz): dB {
    const omt = this.rfFrontEnd_?.omtModule;
    if (!omt || (this.config.polType ?? 'linear') !== 'linear' || omt.state.rxPolarization === 'LHCP' || omt.state.rxPolarization === 'RHCP') {
      return this.polMismatchLoss_dB_('H', this.config.polType ?? 'linear', this.state.polarization);
    }
    const sat =
      this.state.targetSatelliteId === null || this.state.targetSatelliteId === undefined
        ? undefined
        : SimulationManager.getInstance().getSatByNoradId(this.state.targetSatelliteId);
    let carrier: { polarization: RfSignal['polarization']; rotation?: number } = { polarization: 'V' };
    if (sat) {
      const view = this.satView_(sat);
      const nearest = [...view.txSignal].sort((a, b) => Math.abs((a.frequency as number) - frequency) - Math.abs((b.frequency as number) - frequency))[0];
      carrier = nearest
        ? { polarization: nearest.polarization, rotation: nearest.rotation ?? (view.rotation as number) }
        : { polarization: 'V', rotation: view.rotation as number };
    }
    if (carrier.polarization !== 'H' && carrier.polarization !== 'V') {
      return this.polMismatchLoss_dB_('H', this.config.polType ?? 'linear', this.state.polarization);
    }
    const coupling = omt.rxLinearCoupling(carrier);
    return (Number.isNaN(coupling) ? Number.NaN : -powerRatioToDb(coupling)) as dB;
  }

  /** True for an H or V carrier on a linear feed: its polarization is handled by angle, once, at the receiving port */
  private isLinearCarrier_(sig: { polarization: RfSignal['polarization'] }): boolean {
    return (this.config.polType ?? 'linear') === 'linear' && (sig.polarization === 'H' || sig.polarization === 'V');
  }

  /**
   * Every satellite carrier that reaches this antenna: any satellite above
   * the horizon, inside the receive band (phase 19.4). Whether a carrier is
   * actually heard is the pattern's business: `updateRxSignals_` charges the
   * off-axis gain and drops what stays under RX_DETECTION_FLOOR_DB. (Was a
   * +/-1 deg az/el box for dishes, so no satellite outside the main lobe
   * could ever interfere.)
   */
  get rxSignals(): {
    sat: Satellite;
    signal: RfSignal;
    /** Satellite geometry as seen from this antenna's station */
    view: SatelliteView;
  }[] {
    const out: { sat: Satellite; signal: RfSignal; view: SatelliteView }[] = [];
    for (const sat of this.rfCandidates_()) {
      const view = this.satView_(sat);
      // Orbital satellites already return nothing below the station's horizon
      if (!(sat instanceof OrbitalSatellite) && view.el <= 0) {
        continue;
      }
      for (const signal of view.txSignal) {
        const f = signal.frequency as number;
        if (f >= this.config.minRxFrequency && f <= this.config.maxRxFrequency) {
          out.push({ sat, signal, view });
        }
      }
    }

    return out;
  }

  /**
   * Satellites this antenna considers: every hot satellite, or, in a scenario
   * with constellation members, the authored ones plus the members inside the
   * beam cone (P3-WP5, src/simulation/rf-narrowing.ts).
   */
  private rfCandidates_(): readonly Satellite[] {
    const selector = this.rfSelectorFor_();

    return selector ? selector.candidates() : candidateSatellites(SimulationManager.getInstance());
  }

  /** Narrowing selector for the current scenario, or null (authored-only scenario, no station match, flag off). */
  private rfSelectorFor_(): RfSelector | null {
    const scheduler = SimulationManager.getInstance().scheduler;
    if (!scheduler?.rfNarrowingActive || !this.stationLocation_) {
      this.rfSelector_ = null;

      return null;
    }
    if (this.rfSelector_?.scheduler === scheduler) {
      return this.rfSelector_;
    }
    const { latitude, longitude, elevationM } = this.stationLocation_;
    const stationIndex = scheduler.stationIndexOf(latitude, longitude);
    if (stationIndex < 0 && scheduler.isTiered) {
      return null;
    }
    this.rfSelector_ = new RfSelector(scheduler, stationIndex, {
      latDeg: latitude,
      lonDeg: longitude,
      altKm: elevationM / 1000,
      rxBand: [this.config.minRxFrequency, this.config.maxRxFrequency],
      txBand: [this.config.minTxFrequency, this.config.maxTxFrequency],
      boresight: () => ({ az: this.state.azimuth as number, el: this.state.elevation as number }),
      patternGainDbi: (theta, f) => this.patternGain_dBi_(theta, f),
      beamwidth3dBDeg: (f) => this.beamwidth3dB_deg_(f),
      fsplDb: (f, km) => this.calculateFreeSpacePathLoss_(f, km),
      atmosphericLossDb: (f, el) => this.calculateAtmosphericLoss_(f, el),
      feedLossDb: (f) => this.feedLossAt_(f),
      clearSkyNoiseK: (f) => this.clearSkySystemNoiseK(f),
      offAxisDeg: (az, el) => this.effectiveOffAxisDeg_(az, el),
      viewOf: (sat) => this.satView_(sat),
    });

    return this.rfSelector_;
  }

  /** Aggregate sidelobe noise rise from constellation members outside the beam cone, K (P3-D3). */
  aggregateNoiseK(frequency: number): number {
    return this.rfSelector_ && this.rfSelector_.scheduler.rfAggregate ? this.rfSelector_.aggregateK(frequency) : 0;
  }

  attachRfFrontEnd(rfFrontEnd: RFFrontEndCore): void {
    this.rfFrontEnd_ = rfFrontEnd;
  }

  /**
   * Give the antenna its station's geodetic position. Needed for terrestrial
   * emitter reception (E1, Campaign 3) and, for orbital satellites, to see the
   * sky from this site rather than from the satellite's canonical observer
   * (phase 16, multi-station LEO work).
   */
  /**
   * The dish is off its operating point on purpose (phase 27, r2-s03-F2):
   * stowed, or moving to a new position (a stow, a manual move, a program
   * track still pulling in). Carriers sliding through the beam then are not a
   * receive fault, so RX limit alarms (AGC at max/min gain) are inhibited, as
   * an ACU inhibits them while the pedestal is in motion. A program track that
   * holds its lock is not repositioning even though it moves (a LEO pass).
   */
  get isRepositioning(): boolean {
    return isAntennaRepositioning(this.state);
  }

  attachStationLocation(latitude: number, longitude: number, elevationM = 0, surfaceWaterVapourGm3?: number): void {
    this.stationLocation_ = { latitude, longitude, elevationM, surfaceWaterVapourGm3 };
    this.stationObserver_ = observerFromLocation({ latitude, longitude, elevation: elevationM });
  }

  /**
   * A satellite as seen from THIS antenna. Orbital satellites are propagated
   * per observer once a station location is attached: two sites see one LEO at
   * different az/el/range/Doppler, and its signals rise and set on each site's
   * own horizon. A legacy GEO satellite that names the station its authored
   * az/el belong to (`lookAnglesFrom`) is seen here at those angles shifted by
   * the geometric difference between the two sites, and its linear downlinks
   * arrive at this site's polarization skew (phase 19.4, nats-s03-F2).
   * Everything else (no station attached, no reference) is the satellite's
   * canonical view, unchanged.
   */
  protected satView_(sat: Satellite): SatelliteView {
    if (this.stationObserver_ && sat instanceof OrbitalSatellite) {
      const g: ObserverGeometry = sat.geometryFor(this.stationObserver_);
      const predicted = sat.predictedFor(this.stationObserver_);
      return {
        az: g.az,
        el: g.el,
        rangeKm: g.rangeKm,
        predictedAz: predicted.az,
        predictedEl: predicted.el,
        txSignal: sat.txSignalsFor(this.stationObserver_),
        rotation: sat.rotation,
        dopplerFactor: g.dopplerFactor,
      };
    }

    const offsets = this.stationLocation_ ? sat.stationOffsets(this.stationLocation_) : null;
    if (offsets) {
      const az = ((((sat.az as number) + offsets.dAz) % 360) + 360) % 360;
      const el = (sat.el as number) + offsets.dEl;
      return {
        az: az as Degrees,
        el: el as Degrees,
        rangeKm: sat.rangeKm,
        predictedAz: (az + (sat.ephemerisErrorAz as number)) as Degrees,
        predictedEl: (el + (sat.ephemerisErrorEl as number)) as Degrees,
        txSignal:
          offsets.dRotation === 0 ? sat.txSignal : sat.txSignal.map((sig) => ({ ...sig, rotation: (((sig.rotation ?? sat.rotation) as number) + offsets.dRotation) as Degrees })),
        rotation: ((sat.rotation as number) + offsets.dRotation) as Degrees,
        dopplerFactor: 1,
      };
    }

    return {
      az: sat.az,
      el: sat.el,
      rangeKm: sat.rangeKm,
      predictedAz: sat.predictedAz,
      predictedEl: sat.predictedEl,
      txSignal: sat.txSignal,
      rotation: sat.rotation,
      dopplerFactor: sat instanceof OrbitalSatellite ? sat.dopplerFactor : 1,
    };
  }

  /** A satellite's geometry and downlink as this antenna's station sees it (objectives, displays) */
  viewOf(sat: Satellite): SatelliteView {
    return this.satView_(sat);
  }

  /**
   * True angular separation (degrees) between the antenna boresight and a
   * target az/el, via the spherical law of cosines. Unlike the planar
   * hypot(dAz, dEl) approximation this stays correct near zenith and for
   * large angles (wide-beam Campaign 3 antennas).
   */
  protected angularSeparationDeg_(targetAz: number, targetEl: number): number {
    const el1 = this.state.elevation;
    const az1 = this.normalizedAzimuth;
    // rftk throws outside its domain (non-finite azimuth, elevation past +-90 deg); the plain law of cosines tolerated those
    if (Number.isFinite(az1) && Number.isFinite(targetAz) && Math.abs(el1) <= 90 && Math.abs(targetEl) <= 90) {
      return angularSeparationDeg({ azimuth1Deg: az1, elevation1Deg: el1, azimuth2Deg: targetAz, elevation2Deg: targetEl });
    }
    const d2r = Math.PI / 180;
    const cosSep = Math.sin(el1 * d2r) * Math.sin(targetEl * d2r) + Math.cos(el1 * d2r) * Math.cos(targetEl * d2r) * Math.cos((targetAz - az1) * d2r);
    return Math.acos(Math.max(-1, Math.min(1, cosSep))) / d2r;
  }

  /**
   * Off-axis angle the pattern sees toward (az, el), degrees: the true
   * great-circle separation from boresight (azimuth wrap and cos(el)
   * included; phase 19.4 for dishes, which used a planar hypot(dAz, dEl)),
   * combined in quadrature with the wind de-pointing and the servo's RMS
   * pointing jitter (both random in direction, so they cost their mean loss).
   */
  protected effectiveOffAxisDeg_(targetAz: number, targetEl: number): number {
    const theta = this.angularSeparationDeg_(targetAz, targetEl);
    return Math.hypot(theta, this.windDePointingDeg, this.config.pointingSigma_deg ?? 0);
  }

  /**
   * Where the main lobe ends, degrees off axis: the parabolic main lobe meets
   * the first-sidelobe plateau (Gmax - 12 (theta/theta3)^2 = G1). Wire
   * antennas: their 3 dB beamwidth.
   */
  protected mainLobeEdgeDeg_(f_Hz: number): number {
    const bw = this.beamwidth3dB_deg_(f_Hz);
    if (this.config.gainModel === 'fixed') {
      return bw;
    }
    const { g1 } = this.sidelobeParams_(f_Hz);
    const peak = this.antennaGain_dBi(f_Hz as Hertz);
    // The 3 dB minimum drop is SignalRange policy (rftk imposes none)
    return dishMainLobeEdgeDeg({ peakGainDbi: peak, firstSidelobeDbi: Math.min(g1, peak - 3), beamwidthDeg: bw });
  }

  // ========================================================================
  // PROTECTED STATUS ALARMS
  // ========================================================================

  /**
   * Get status alarms for status bar display
   * Returns array of alarm statuses with severity and message
   */
  getStatusAlarms(): AlarmStatus[] {
    const alarms: AlarmStatus[] = [];

    // Error conditions
    if (!this.isLivePowered) {
      alarms.push({ severity: 'off', message: '' });
      return alarms;
    }

    if (!this.state.isOperational) {
      alarms.push({ severity: 'error', message: 'ANTENNA NOT OPERATIONAL' });
    }

    // Warning conditions
    if (this.state.isAutoTrackEnabled && !this.state.isLocked && !this.state.isBeaconLocked) {
      // A step of every mode command, not a fault: info, so the ticker shows
      // it and the Ops Log writes nothing (nats-r6-s24-F1)
      alarms.push({ severity: 'info', message: 'ACQUIRING LOCK...' });
    }

    if (!this.state.rxSignalsIn && !this.state.isLocked && !this.state.isAutoTrackEnabled && !this.state.isLoopback) {
      alarms.push({ severity: 'warning', message: 'DISCONNECTED' });
    }

    // Extreme skew warning
    const absolutePolarization = Math.abs(this.state.polarization);
    if (absolutePolarization > 45) {
      alarms.push({ severity: 'warning', message: `HIGH POLARIZATION (${this.state.polarization}°)` });
    }

    // ACU automation controller fault
    if (this.state.isAcuAutomationFaulted) {
      alarms.push({ severity: 'error', message: 'ACU AUTOMATION FAULT - MANUAL CONTROL ONLY' });
    }

    // Weather alarms keep one label for their whole life; only the severity
    // (and the live dB) moves with the level. Relabelling "ELEVATED SKY NOISE"
    // to "SUN TRANSIT: ELEVATED SKY NOISE" and back read as three alarms
    // (nats-r4-s17-F3).
    // Elevated sky noise (only sun transit raises it)
    if (this.state.skyNoiseDegradation_dB > 0.5) {
      const sky = this.state.skyNoiseDegradation_dB;
      alarms.push({ severity: AntennaCore.levelSeverity_(sky, 2, 6), message: `SUN TRANSIT: ELEVATED SKY NOISE (${sky.toFixed(1)} dB)` });
    }

    // Rain fade: the C/N the rain costs (attenuation plus the sky-noise rise
    // it adds). At C-band the noise rise is most of it: 80 mm/h is 0.3 dB of
    // attenuation but about 1.1 dB of C/N (nats S24, Phase 29).
    if (this.state.rainRate_mmh > 0) {
      const rain = this.rainCnLossDb();
      if (rain >= 0.5) {
        alarms.push({ severity: AntennaCore.levelSeverity_(rain, 2, 6), message: `RAIN FADE (${rain.toFixed(1)} dB)` });
      }
    }

    // Ice accumulation on the feed
    if (this.state.iceAccumulation_dB > 0) {
      const ice = this.state.iceAccumulation_dB;
      alarms.push({ severity: AntennaCore.levelSeverity_(ice, 2, 5), message: `ICE ON FEED (${ice.toFixed(1)} dB)` });
    }

    // No signal reception warning
    if (!this.state.isLocked && this.state.isAutoTrackSwitchUp && !this.state.isAutoTrackEnabled) {
      alarms.push({ severity: 'warning', message: 'AUTO TRACK FAILED' });
    }

    if (this.state.isLocked && !this.state.isLoopback && this.state.rxSignalsIn.length === 0) {
      alarms.push({ severity: 'warning', message: 'NO SIGNALS RECEIVED' });
    }

    // Info conditions
    if (this.state.isLoopback) {
      alarms.push({ severity: 'info', message: 'LOOPBACK ENABLED' });
    }

    // Success conditions
    if (this.state.isLocked && !this.state.isLoopback) {
      const strongestSignal = this.state.rxSignalsIn.reduce((prev, curr) => (prev.power > curr.power ? prev : curr), { power: -Infinity } as RfSignal).noradId;

      alarms.push({ severity: 'success', message: `LOCKED ON SATELLITE ${SimulationManager.getInstance().isDeveloperMode ? strongestSignal : ''}`.trimEnd() });
    }

    // if (this.rxSignals.flatMap(sat => sat.signal).length > 0 && !this.state.isLoopback && !this.state.isAutoTrackEnabled) {
    //   alarms.push({ severity: 'info', message: `${this.rxSignals.flatMap(sat => sat.signal).length} SIGNAL(S) RECEIVED` });
    // }

    // isAutoTrackEnabled is only true under step-track, so testing it here
    // raised "Manual Tracking" during plain program-track (s01-F3).
    if (this.isLivePowered && this.state.isOperational && !this.state.isLoopback && this.state.trackingMode === 'manual') {
      alarms.push({ severity: 'info', message: `Manual Tracking Enabled` });
    }

    return alarms;
  }

  // ========================================================================
  // PRIVATE METHODS
  // ========================================================================

  /** Severity of a weather level in dB: info below `warnDb`, warning below `errorDb`, error above */
  private static levelSeverity_(levelDb: number, warnDb: number, errorDb: number): AlarmStatus['severity'] {
    if (levelDb >= errorDb) return 'error';
    return levelDb >= warnDb ? 'warning' : 'info';
  }

  private notifyStateChange_(): void {
    this.emit(Events.ANTENNA_STATE_CHANGED, this.state);
  }

  private updateSignals_(): void {
    // Can't receive signals if Not powered or Not operational
    if (!this.isLivePowered || !this.state.isOperational) {
      this.state.rxSignalsIn = [];
      return;
    }

    this.updateTxSignals_();
    this.updateRxSignals_();
  }

  /**
   * The carrier's C/N in its own bandwidth reaches the detection floor. A CW tone (zero bandwidth) has no noise
   * bandwidth to compare against: it is carried, as the receiver's carrier gate does, while it has power.
   */
  private static clearsDetectionFloor_(sig: RfSignal, noiseK: number): boolean {
    if (sig.bandwidth === 0) return (sig.power as number) > Number.NEGATIVE_INFINITY;

    return (sig.power as number) - thermalNoiseDbm(noiseK, sig.bandwidth as number) >= AntennaCore.RX_DETECTION_FLOOR_DB;
  }

  private updateRxSignals_() {
    // Get visible signals from the satellite and apply propagation effects,
    // then add any terrestrial emitters this antenna can hear (E1). Both go
    // through the same C/I blocking/degradation pass below, so a strong
    // ground emitter degrades wanted downlinks exactly like any interferer.
    const noiseK = this.systemNoise(this.noiseReferenceHz).systemK;
    let receivedSignals = this.rxSignals
      .map(({ sat, signal, view }) => this.applyPropagationEffects_(sat, signal, view))
      .filter((sig) => AntennaCore.clearsDetectionFloor_(sig, noiseK))
      .concat(this.terrestrialRxSignals_());

    // Apply interference and adjacency logic
    receivedSignals = receivedSignals.filter((signal) => {
      // Get the frequency bounds of this signal
      const halfBandwidth = signal.bandwidth * 0.5;
      const lowerBound = signal.frequency - halfBandwidth;
      const upperBound = signal.frequency + halfBandwidth;

      // Check for stronger interfering signals
      let isBlocked = false;

      for (const other of receivedSignals) {
        if (other.signalId === signal.signalId) continue;

        const otherHalfBandwidth = other.bandwidth * 0.5;
        const otherLowerBound = other.frequency - otherHalfBandwidth;
        const otherUpperBound = other.frequency + otherHalfBandwidth;

        // Calculate overlap
        const overlapLower = Math.max(lowerBound, otherLowerBound);
        const overlapUpper = Math.min(upperBound, otherUpperBound);
        const overlapBandwidth = Math.max(0, overlapUpper - overlapLower);
        const overlapPercent = (overlapBandwidth / signal.bandwidth) * 100;

        if (overlapPercent === 0) continue;

        // Carrier-to-interference ratio in the band they share: spectral
        // densities, not total powers (phase 19.5). A narrowband spike inside a
        // wideband carrier stands above it when its density is higher, however
        // much more total power the carrier has; for carriers of equal
        // bandwidth this is the total-power ratio, as before.
        const signalDensity = signal.power - powerRatioToDb(Math.max(1, signal.bandwidth));
        const otherDensity = other.power - powerRatioToDb(Math.max(1, other.bandwidth));
        const ci_ratio = signalDensity - otherDensity;

        // If C/I is less than 10 dB and overlap is significant, signal is degraded or blocked
        if (ci_ratio < 10 && overlapPercent >= 50) {
          // Only a carrier occupying the same slot (sharing at least half of
          // each one's band) can block another outright; a narrower carrier
          // inside a wider one always reaches the receiver, which adds it to
          // the wanted carrier's N + I (phase 19.5, DEV-ANT-09)
          const otherOverlapPercent = (overlapBandwidth / Math.max(1, other.bandwidth)) * 100;
          if (ci_ratio < 0 && otherOverlapPercent >= 50) {
            // A denser co-channel carrier blocks this one
            isBlocked = true;
            break;
          } else {
            // Similar strength causes degradation
            signal.isDegraded = true;
          }
        } else if (ci_ratio < 15 && overlapPercent >= 25) {
          // Partial overlap with marginal C/I causes degradation
          signal.isDegraded = true;
        }
      }

      return !isBlocked;
    });

    this.state.rxSignalsIn = receivedSignals;
  }

  /**
   * Terrestrial emitters received directly by this antenna (E1, Campaign 3+).
   * Each active terrestrial interference event is placed at its great-circle
   * bearing on the horizon (el 0) and charged FSPL over ground distance plus
   * this antenna's own off-axis pattern - so sweeping a directional antenna
   * changes the received power (DF gameplay), and NO Doppler ever applies
   * (the fake-beacon tell). Returns [] unless a scenario runs terrestrial
   * events AND the station location is attached - legacy paths unchanged.
   */
  private terrestrialRxSignals_(): RfSignal[] {
    if (!InterferenceManager.isInitialized() || !this.stationLocation_) {
      return [];
    }

    const emissions = InterferenceManager.getInstance().getActiveTerrestrialEmissions();
    if (emissions.length === 0) {
      return [];
    }

    const { latitude, longitude } = this.stationLocation_;

    // An antenna only hears emitters inside its own band: the 70cm yagi does
    // not meaningfully receive a 137 MHz fake beacon (S8 runs both stations
    // in one yard), and modeling it would also spam the out-of-range warning
    // in the gain model every frame.
    const inBand = emissions.filter((emission) => emission.frequencyHz >= this.config.minRxFrequency && emission.frequencyHz <= this.config.maxRxFrequency);

    return inBand.map((emission) => {
      const { bearingDeg, distanceKm } = AntennaCore.groundPath_(latitude, longitude, emission.emitter.latitude, emission.emitter.longitude);

      const f_Hz = emission.frequencyHz;
      // Great-circle angle to the emitter on the horizon (phase 19.4: dishes
      // used a planar hypot with no azimuth wrap)
      const offAxis_deg = this.effectiveOffAxisDeg_(bearingDeg, 0);

      const fspl = this.calculateFreeSpacePathLoss_(f_Hz, Math.max(0.01, distanceKm));
      const polarizationLoss = this.polMismatchLoss_dB_(emission.polarization, this.config.polType ?? 'linear', Math.abs(this.state.polarization) as Degrees);
      const Grx_dBi = this.patternGain_dBi_(offAxis_deg, f_Hz);
      const feedLoss = this.feedLossAt_(f_Hz) + this.state.iceAccumulation_dB;

      const receivedPower = emission.eirpDbm - fspl - polarizationLoss - feedLoss + Grx_dBi;

      return {
        signalId: emission.signalId,
        serverId: 1,
        noradId: 0,
        frequency: f_Hz,
        polarization: emission.polarization,
        power: receivedPower as dBm,
        bandwidth: emission.bandwidthHz as Hertz,
        modulation: 'null',
        fec: 'null',
        feed: '',
        isDegraded: false,
        origin: SignalOrigin.ANTENNA_RX,
        noiseFloor: null,
        gainInPath: 0,
      } as RfSignal;
    });
  }

  /** Great-circle initial bearing (deg true) and distance (km) between two WGS-84 points */
  private static groundPath_(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number): { bearingDeg: number; distanceKm: number } {
    return groundPath(lat1Deg, lon1Deg, lat2Deg, lon2Deg);
  }

  /** Carriers this antenna currently has on a satellite, as they arrive there (see updateTxSignals_) */
  uplinkArrivalsAt(noradId: number): RfSignal[] {
    return [...(this.txFedSignalIds_.get(noradId) ?? [])];
  }

  /**
   * Radiate this antenna's uplinks into every satellite that can hear them
   * (phase 19.3: one physical path for every antenna). What a satellite
   * receives is the power an isotropic antenna there would collect:
   * EIRP − FSPL over the slant range − gaseous loss on the path − the
   * pattern's off-axis drop toward it (rain on the uplink is already in
   * `txSignalsOut`), at the frequency the satellite sees (uplink Doppler for
   * a moving satellite). The transponder (`transponder-model.ts`) turns that
   * into flux against its SFD. Dishes radiate through the whole pattern, so a
   * neighbour in the sidelobes picks up the uplink at its real level (it was
   * main-lobe only while the uplink had no path loss, DEV-XPDR-01); wire
   * antennas keep their half-power beam gate.
   *
   * Each antenna withdraws only what it put on a satellite: a yard can hold a
   * receive-only rig beside a transmitting one, and other stations' carriers
   * and injected interference (`externalSignal`) are never touched.
   */
  private updateTxSignals_() {
    const txSignals = this.state.isLoopback ? [] : this.txSignalsOut;
    const fedIds = this.txFedSignalIds_;
    const isWire = this.config.gainModel === 'fixed';
    const beamwidth = this.config.fixedBeamwidth3dB_deg ?? 90;

    const candidates = this.rfCandidates_();
    const narrowed = this.rfSelector_ !== null && this.rfSelector_.scheduler === SimulationManager.getInstance().scheduler;
    // Members this antenna fed that dropped out of the candidate set: withdraw what it put on them
    if (narrowed && fedIds.size > 0) {
      const inSet = new Set<number>();
      for (const sat of candidates) inSet.add(sat.noradId);
      for (const [norad, prevIds] of [...fedIds]) {
        if (inSet.has(norad)) continue;
        const gone = this.rfSelector_?.scheduler.registry.peek(norad);
        if (gone) gone.rxSignal = gone.rxSignal.filter((s) => !prevIds.has(s));
        fedIds.delete(norad);
      }
    }

    for (const sat of candidates) {
      const view = this.satView_(sat);
      const offAxis_deg = this.effectiveOffAxisDeg_(view.az, view.el);
      const canHear = view.el > 0 && (!isWire || offAxis_deg <= beamwidth);
      const prevIds = fedIds.get(sat.noradId);

      if (!canHear || txSignals.length === 0) {
        if (prevIds) {
          sat.rxSignal = sat.rxSignal.filter((s) => !prevIds.has(s));
          fedIds.delete(sat.noradId);
        }
        continue;
      }

      // Replace this antenna's previous contribution, keep everything else
      // By object, not signalId: another station radiating the same carrier
      // id (a handover partner) is its own arrival (phase 27)
      sat.rxSignal = prevIds ? sat.rxSignal.filter((s) => !prevIds.has(s)) : sat.rxSignal;
      const pushedIds = new Set<RfSignal>();
      const rangeKm = slantRangeKm(view);
      const pathEl_deg = Math.max(1, view.el as number);

      for (const sig of txSignals) {
        const f_Hz = sig.frequency as number;
        const fspl = this.calculateFreeSpacePathLoss_(f_Hz, rangeKm);
        const atmosphericLoss = this.calculateAtmosphericLoss_(f_Hz, pathEl_deg);
        // txSignalsOut already includes boresight gain; charge only the
        // off-axis drop (capped at front-to-back for wire antennas)
        const offAxisDrop = this.antennaGain_dBi(sig.frequency) - this.patternGain_dBi_(offAxis_deg, f_Hz);

        const arrival: RfSignal = {
          ...sig,
          frequency: (f_Hz * view.dopplerFactor) as RfFrequency,
          power: (sig.power - fspl - atmosphericLoss - offAxisDrop) as dBm,
          polarization: isWire && this.config.polType === 'circular' ? (this.state.circularHandedness ?? sig.polarization) : sig.polarization,
          origin: SignalOrigin.ANTENNA_TX,
          // The feed angle is in this station's frame; the satellite's ports are
          // at its reference skew, so shift by the station's skew difference
          ...(sig.rotation !== undefined && Number.isFinite(view.rotation as number)
            ? { rotation: ((sig.rotation as number) - ((view.rotation as number) - (sat.rotation as number))) as Degrees }
            : {}),
        };
        sat.rxSignal.push(arrival);
        pushedIds.add(arrival);
      }

      if (pushedIds.size > 0) {
        fedIds.set(sat.noradId, pushedIds);
      } else {
        fedIds.delete(sat.noradId);
      }
    }
  }

  // ========================================================================
  // RF PHYSICS CALCULATIONS
  // ========================================================================

  /**
   * Calculate Free-Space Path Loss (FSPL) in dB
   * FSPL = 20*log10(d) + 20*log10(f) + 20*log10(4π/c)
   * where d = distance (m), f = frequency (Hz), c = speed of light (m/s)
   *
   * Simplified: FSPL (dB) = 32.45 + 20*log10(d_km) + 20*log10(f_MHz)
   */
  private calculateFreeSpacePathLoss_(frequencyHz: number, distanceKm: number): number {
    return freeSpacePathLossDb(frequencyHz, distanceKm);
  }

  /**
   * Clear-sky gaseous attenuation in dB: ITU-R P.676-13 Annex 1 slant path from the ground station's height above
   * mean sea level (0 km when no station location is attached) to space, P.835-6 reference atmosphere with the global
   * mean 7.5 g/m^3 surface water vapour unless the station sets `surfaceWaterVapourGm3`. Tabulated per (frequency, height) and interpolated in elevation, see
   * `src/simulation/gas-loss.ts`. Throws RangeError for elevations outside 0-90 degrees.
   */
  private calculateAtmosphericLoss_(frequencyHz: number, elevationAngleDeg: number = 45): number {
    return gasAttenuationDb(frequencyHz, elevationAngleDeg, (this.stationLocation_?.elevationM ?? 0) / 1000, this.stationLocation_?.surfaceWaterVapourGm3);
  }

  /**
   * The frequency the RF metrics are quoted at (phase 27, r2-s11-F2): the
   * tracked beacon of the target satellite, the frequency the ACU's tracking
   * receiver is tuned to, when it is in the receive band. Otherwise midband.
   * It used to be whichever carrier happened to be first in rxSignalsIn.
   */
  get rfMetricsFrequencyHz(): Hertz {
    const beacon = this.state.beaconFrequencyHz;
    if (beacon > 0 && beacon >= this.config.minRxFrequency && beacon <= this.config.maxRxFrequency) {
      return beacon as Hertz;
    }

    return ((this.config.minRxFrequency + this.config.maxRxFrequency) / 2) as Hertz;
  }

  /**
   * Compute current RF metrics for display, at the tracked beacon frequency
   * (or midband without one)
   */
  private computeRfMetrics_(): void {
    const frequency = this.rfMetricsFrequencyHz;

    // Quoted at the elevation the dish is actually pointing at (datasheets use 20 deg)
    const elevation = this.state.elevation;
    const noise = this.systemNoise(frequency, elevation);

    // Calculate EIRP if transmitting
    let eirp_dBW: number | undefined;
    const txSignals = this.txSignalsIn;
    if (txSignals.length > 0 && this.rfFrontEnd_) {
      const txSignal = txSignals[0];
      const txFreq = txSignal.frequency as Hertz;
      eirp_dBW = this.calculateEirp_(txSignal.power, txFreq);
    }

    this.state.rfMetrics = {
      gain_dBi: this.antennaGain_dBi(frequency),
      beamwidth_deg: this.beamwidth3dB_deg_(frequency),
      gOverT_dBK: this.gOverT_dB_perK_(frequency, elevation),
      tsys_K: noise.systemK,
      polLoss_dB: this.trackedPolLoss_dB_(frequency),
      atmosLoss_dB: this.calculateAtmosphericLoss_(frequency, Math.max(1, elevation)),
      // Antenna temperature at the aperture: sky (with any rain), spillover
      // and the sun during a transit, as the operator would read it
      skyTemp_K: noise.antennaK,
      frequency_GHz: frequency / 1e9,
      eirp_dBW,
    };
  }

  /**
   * Calculate EIRP (Effective Isotropic Radiated Power)
   *
   * EIRP = Pt (dBW) + Gt (dBi) - feed losses
   *
   * EIRP represents the power that would need to be radiated by an isotropic
   * antenna to produce the same power flux density in the direction of
   * maximum antenna gain.
   *
   * @param txPowerDbm Transmit power at antenna feed input in dBm
   * @param frequencyHz Transmit frequency in Hz
   * @returns EIRP in dBW
   */
  private calculateEirp_(txPowerDbm: dBm, frequencyHz: Hertz): number {
    const antennaGain = this.antennaGain_dBi(frequencyHz);
    const feedLoss = this.feedLossAt_(frequencyHz as number);

    // Convert dBm to dBW: dBW = dBm - 30
    const txPowerDbW = (txPowerDbm as number) - 30;

    // EIRP = Pt + Gt - feed-side losses, ice on the feed included as the radiated uplink charges it
    // (phase 51 ANT-EIRP-01). Rain is path loss and polarization a receive-side match: neither is in EIRP.
    const lossesDb = feedLoss + this.state.iceAccumulation_dB;
    // rftk eirpDbw needs finite inputs; a dead transmitter (-Infinity dBW) keeps -Infinity
    return Number.isFinite(txPowerDbW) && Number.isFinite(antennaGain) && lossesDb >= 0
      ? eirpDbw({ txPowerDbw: txPowerDbW, antennaGainDbi: antennaGain, lossesDb })
      : txPowerDbW + antennaGain - lossesDb;
  }

  /**
   * Frequency-dependent feed loss (dB)
   * Uses feedLossModel if available, otherwise falls back to static feedLoss
   */
  private feedLossAt_(f_Hz: number): number {
    const m = this.config.feedLossModel;
    if (!m) return this.config.feedLoss ?? 0;
    const fGHz = f_Hz / 1e9;
    // rftk requires a positive frequency and non-negative reference losses; other configs keep the plain sum
    if (f_Hz > 0 && m.b >= 0 && m.c >= 0) {
      return m.a + scaleLineLossDb({ frequencyHz: f_Hz, referenceFrequencyHz: 1e9, referenceConductorLossDb: m.b, referenceDielectricLossDb: m.c });
    }
    return m.a + m.b * Math.sqrt(fGHz) + m.c * fGHz;
  }

  /**
   * Aperture efficiency including surface (Ruze) & blockage
   * Base efficiency is illumination + spill only
   * Ruze formula accounts for surface RMS errors
   * Blockage accounts for subreflector/strut shadowing
   */
  private apertureEfficiency_(f_Hz: number): number {
    const base = Math.max(0.01, Math.min(0.95, this.config.efficiency ?? 0.65));

    // Ruze: η_surface = exp(-(4πσ/λ)²) (rftk)
    const eta_surface = ruzeEfficiency({ surfaceRmsM: this.config.surfaceRms_m ?? 0, frequencyHz: f_Hz });

    // Blockage: (1 - ε)² (rftk); the 0.3 area clamp is SignalRange policy
    const eps = Math.max(0, Math.min(0.3, this.config.blockageFraction ?? 0));
    const eta_block = blockageEfficiency({ blockedAreaFraction: eps });

    return base * eta_surface * eta_block;
  }

  /**
   * 3 dB beamwidth (degrees)
   * HPBW ≈ k*λ/D where k is typically 70 for parabolic dishes
   */
  protected beamwidth3dB_deg_(f_Hz: number): number {
    if (this.config.gainModel === 'fixed') {
      return this.config.fixedBeamwidth3dB_deg ?? 90;
    }

    // k = 70 is a documented approximation unless the config derives it from a datasheet (DEV-ANT-11)
    return halfPowerBeamwidthDeg({ diameterM: this.config.diameter, frequencyHz: f_Hz, kFactorDeg: this.config.kBeamConst ?? 70 });
  }

  /**
   * Sidelobe reference for a dish at f: the envelope model (config
   * `patternModel`, else ITU-R S.580-6 for D/lambda > 50 and S.465-6 below,
   * plan Q5) and the first-sidelobe level G1 = 2 + 15 log(D/lambda) of the
   * ITU-R RR Appendix 8 near-in pattern.
   */
  private sidelobeParams_(f_Hz: number): { model: 'S580' | 'S465'; dOverLambda: number; g1: number } {
    const dOverLambda = (this.config.diameter * f_Hz) / SPEED_OF_LIGHT_M_PER_S;
    const model = this.config.patternModel ?? (dOverLambda > 50 ? 'S580' : 'S465');
    // D/lambda below 1 is clamped (a dish smaller than a wavelength has no sidelobe plateau): SignalRange policy
    const g1 = dOverLambda >= 1 ? firstSidelobeLevelDbi({ diameterM: this.config.diameter, frequencyHz: f_Hz }) : 2;
    return { model, dOverLambda, g1 };
  }

  /**
   * Antenna gain (dBi) at theta degrees off boresight (phase 19.4, ITU-R).
   *
   * Dishes: main lobe Gmax - 12 (theta/theta3)^2 down to the first-sidelobe
   * level G1 (ITU-R RR Appendix 8), the G1 plateau until the sidelobe envelope
   * falls below it, then the envelope (S.580-6 or S.465-6, `patternModel`),
   * -10 dBi beyond 48 deg. Absolute dBi, so a satellite 10 deg off a 9 m
   * C-band dish is heard at 4 dBi, about 46 dB down. (Was a flat Gmax - 32 dB
   * floor beyond 1.2 theta3, mislabelled "ITU-R 465-type".)
   *
   * Wire antennas (fixed gain model): the main-lobe rolloff capped at the
   * config's front-to-back ratio; aperture sidelobe formulas do not apply.
   */
  protected patternGain_dBi_(theta_deg: number, f_Hz: number): number {
    const Gmax = this.antennaGain_dBi(f_Hz as Hertz);
    const bw = this.beamwidth3dB_deg_(f_Hz);

    if (this.config.gainModel === 'fixed') {
      const mainLobe =
        Number.isFinite(Gmax) && theta_deg >= 0 && bw > 0 ? dishMainLobeGainDbi({ peakGainDbi: Gmax, offAxisDeg: theta_deg, beamwidthDeg: bw }) : Gmax - 12 * (theta_deg / bw) ** 2;
      return Math.max(mainLobe, Gmax - (this.config.fixedFrontToBack_dB ?? 20));
    }

    const { model } = this.sidelobeParams_(f_Hz);
    // The 1e-3 deg floor on the envelope argument is SignalRange policy (rftk requires a positive angle)
    const theta = theta_deg === 0 ? 0 : Math.max(1e-3, theta_deg);

    return dishPatternGainDbi({
      peakGainDbi: Gmax,
      offAxisDeg: theta,
      beamwidthDeg: bw,
      diameterM: this.config.diameter,
      frequencyHz: f_Hz,
      envelope: model === 'S580' ? 's580' : 's465',
    });
  }

  /**
   * Polarization mismatch loss (dB) for linear pol & skew angle
   * Combines feed XPD floor and skew-dependent loss
   */
  private polMismatchLoss_dB_(signalPol: 'H' | 'V' | 'RHCP' | 'LHCP', _rxPol: 'linear' | 'circular', polarizationMismatch: Degrees): dB {
    const antennaCircular = this.config.polType === 'circular';
    const signalCircular = signalPol === 'RHCP' || signalPol === 'LHCP';
    if (antennaCircular && signalCircular) {
      // Phase 51 ANT-POL-01: matched and opposite-hand losses both follow from the feed's axial ratio, taken from
      // its configured opposite-hand loss (else its XPD). Was a fixed 0.5 dB matched and a 3 dB default.
      // Handedness unset is a dual-circular feed (a port per hand), so either hand arrives matched.
      const crossLossDb = this.config.circularCrossPolLoss_dB ?? this.config.xpd_dB ?? 30;
      // rftk throws below 3.0103 dB of rejection and returns Infinity at it; a feed that poor is linear (SignalRange policy)
      const r = crossLossDb > linearOnCircularLossDb() ? axialRatioFromOppositeHandLossDb(crossLossDb) : Number.POSITIVE_INFINITY;
      const handedness = this.state.circularHandedness;
      return circularPolarizationLossDb({ axialRatio: r, hand: handedness === undefined || handedness === signalPol ? 'matched' : 'opposite' }) as dB;
    }
    if (antennaCircular || signalCircular) {
      // Linear on circular: half the power, 10 log 2
      return linearOnCircularLossDb() as dB;
    }

    // Linear: loss ≈ 20*log10|cos(skew)| limited by XPD floor
    const xpd = this.config.xpd_dB ?? 30;
    // rftk's XPD form -10 log(cos^2 + L sin^2) never exceeds the XPD, so the old min(xpd, ideal) cap and the 1e-6 cos
    // floor are not needed (DEV-ANT-12: the old form was 20 log|cos| capped at the XPD, a hard knee at the null).
    return linearPolarizationLossWithXpdDb({ skewDeg: polarizationMismatch, xpdDb: xpd }) as dB;
  }

  // ========================================================================
  // RECEIVE NOISE (Phase 19.2: src/simulation/noise-model.ts)
  // ========================================================================

  /** Default ground pickup at the aperture, K (see AntennaConfig.spilloverK) */
  private static readonly DEFAULT_SPILLOVER_K = { parabolic: 5, fixed: 60 };

  /**
   * Frequency the receive noise is evaluated at: the middle of the RX band.
   * Sky and galactic noise change little across one band, and a fixed point
   * keeps the floor from jumping when a carrier enters the beam.
   */
  get noiseReferenceHz(): number {
    return (this.config.minRxFrequency + this.config.maxRxFrequency) / 2;
  }

  /** Receiver noise temperature: the attached LNB's (Friis over LNA and mixer) when powered, else the config LNA */
  protected receiverNoiseK_(): number {
    const lnb = this.rfFrontEnd_?.lnbModule;
    if (lnb?.isLivePowered) {
      return lnb.state.noiseTemperature;
    }

    return noiseFigureToK(this.config.lnaNF_dB ?? 1.0);
  }

  /**
   * System noise temperature at the LNA input (the plane carrier powers are
   * referred to: gain minus feed loss). Sky (gas, background, galactic) at
   * the pointing elevation, rain noise rise, spillover, sun-transit noise,
   * then the feed (with any ice) at its physical temperature, then the LNB.
   *
   * @param weather include rain and ice (false: clear-sky reference)
   * @param sun include sun-transit noise (defaults to `weather`)
   * @param ice include ice on the feed (defaults to `weather`)
   * @param aggregate include constellation sidelobe noise (defaults to `weather`; it is not weather, so the weather and
   *   rain loss readouts pass it to both sides)
   */
  systemNoise(frequency: number = this.noiseReferenceHz, elevation: number = this.state.elevation, weather = true, sun = weather, ice = weather, aggregate = weather): SystemNoise {
    const el = Math.max(1, elevation);
    const feedLossDb = this.feedLossAt_(frequency) + (ice ? this.state.iceAccumulation_dB : 0);
    const spilloverK = this.config.spilloverK ?? AntennaCore.DEFAULT_SPILLOVER_K[this.config.gainModel === 'fixed' ? 'fixed' : 'parabolic'];
    const inputs = {
      frequencyHz: frequency,
      gasAttenuationDb: this.calculateAtmosphericLoss_(frequency, el),
      rainAttenuationDb: weather ? this.rainAttenuation_dB(frequency, el) : 0,
      spilloverK,
      feedLossDb,
      feedPhysicalK: this.config.rxPhysTemp_K ?? 290,
      receiverK: this.receiverNoiseK_(),
    };
    // Constellation members outside the beam cone raise the noise (P3-D3); the clear-sky reference leaves them out
    const aggregateK = aggregate ? this.aggregateNoiseK(frequency) : 0;
    const base = AntennaCore.withAggregate_(systemNoiseTemperature(inputs), aggregateK);
    const sunRiseDb = sun ? this.state.skyNoiseDegradation_dB : 0;
    if (!(sunRiseDb > 0)) {
      return base;
    }

    // Sun transit (DEV-PROP-04): the authored rise in dB becomes the solar
    // antenna temperature that causes it, injected at the aperture so it
    // passes through the feed like any other sky noise.
    const sunK = noiseRiseToK(base.systemK, sunRiseDb) * dbToPowerRatio(feedLossDb);

    return AntennaCore.withAggregate_(systemNoiseTemperature({ ...inputs, sunK }), aggregateK);
  }

  private static withAggregate_(noise: SystemNoise, aggregateK: number): SystemNoise {
    return aggregateK > 0 ? { ...noise, antennaAtLnaK: noise.antennaAtLnaK + aggregateK, systemK: noise.systemK + aggregateK } : noise;
  }

  /** Clear-sky system noise temperature at the current elevation (no rain, ice or sun), K */
  clearSkySystemNoiseK(frequency: number = this.noiseReferenceHz): number {
    return this.systemNoise(frequency, this.state.elevation, false).systemK;
  }

  /**
   * C/N the weather is costing this antenna right now, dB: rain and ice
   * attenuation of the carrier plus the noise they add, at the band reference
   * frequency and the current elevation. Sun transit is not weather and is not
   * included. Feeds the `weather-attenuation-dominant` evidence fact.
   */
  weatherCnLossDb(frequency: number = this.noiseReferenceHz): number {
    const el = this.state.elevation;
    // Both sides carry the constellation's sidelobe noise: it is there in any weather and is not the weather's cost
    const clear = this.systemNoise(frequency, el, false, false, false, true).systemK;
    const wet = this.systemNoise(frequency, el, true, false, true, true).systemK;
    const attenuation = this.rainAttenuation_dB(frequency, el) + this.state.iceAccumulation_dB;

    return attenuation + noiseRiseDb(clear, wet);
  }

  /**
   * C/N the rain alone is costing this antenna right now, dB: rain attenuation
   * plus the sky-noise rise behind the rain layer (no ice, no sun), at the band
   * reference frequency and the current elevation. Keys the RAIN FADE alarm.
   */
  rainCnLossDb(frequency: number = this.noiseReferenceHz): number {
    const el = this.state.elevation;
    const clear = this.systemNoise(frequency, el, false, false, false, true).systemK;
    const wet = this.systemNoise(frequency, el, true, false, false, true).systemK;

    return this.rainAttenuation_dB(frequency, el) + noiseRiseDb(clear, wet);
  }

  /**
   * Antenna noise (no receiver) at the LNA input over `noiseBandwidth`, dBm:
   * what an ideal noiseless instrument would see at the antenna port.
   */
  antennaNoiseFloor(frequency: Hertz, noiseBandwidth: Hertz): dBm {
    return thermalNoiseDbm(this.systemNoise(frequency).antennaAtLnaK, noiseBandwidth) as dBm;
  }

  /** System noise temperature at the LNA input (K), weather included */
  private systemTempK_(frequency: Hertz | number, elevation: Degrees | number): number {
    return this.systemNoise(frequency, elevation).systemK;
  }

  /**
   * G/T (dB/K) at a frequency and elevation, current conditions: gain at the
   * LNA input (aperture gain less feed loss) over the system temperature at
   * the same plane. Equal to G_aperture - 10 log(T_sys referred to the flange).
   */
  private gOverT_dB_perK_(frequency: Hertz | number, elevation: Degrees | number): number {
    const gainAtLna = this.antennaGain_dBi(frequency as Hertz) - this.feedLossAt_(frequency) - this.state.iceAccumulation_dB;

    const systemK = this.systemTempK_(frequency, elevation);
    // rftk throws on a non-finite gain or a non-positive temperature, where the plain difference gives +/-Infinity or NaN
    if (Number.isFinite(gainAtLna) && Number.isFinite(systemK) && systemK > 0) {
      return gOverTDbPerK({ gainDbi: gainAtLna, systemTemperatureK: systemK });
    }

    // Edge inputs (infinite gain, zero or non-finite temperature) keep the plain difference
    return gainAtLna - 10 * Math.log10(systemK);
  }

  /**
   * Apply propagation effects to a received signal
   * Uses realistic RF physics including Ruze, blockage, polarization, and atmospheric effects
   */
  private applyPropagationEffects_(satellite: Satellite, signal: RfSignal, view: SatelliteView = this.satView_(satellite)): RfSignal {
    const f_Hz = signal.frequency as number;
    // The path's own elevation sets the atmosphere it crosses (the dish's
    // pointing is the same thing for the satellite it is on, not for one in
    // its sidelobes)
    const pathEl_deg = Math.max(1, view.el as number);

    // True great-circle angle between boresight and the satellite, with any
    // wind de-pointing (phase 19.4: dishes used a planar hypot(dAz, dEl))
    const offAxis_deg = this.effectiveOffAxisDeg_(view.az, view.el);

    // Calculate free-space path loss (downlink from satellite to ground).
    // Orbital satellites report true slant range; legacy fixed-telemetry
    // satellites fall back to the nominal GEO slant range.
    const fspl = this.calculateFreeSpacePathLoss_(signal.frequency, slantRangeKm(view));

    // Calculate atmospheric loss using realistic model
    const atmosphericLoss = this.calculateAtmosphericLoss_(signal.frequency, pathEl_deg);

    // Calculate polarization mismatch loss using new realistic model
    // A linear carrier is coupled into the OMT's receive port from its angle,
    // once, in OMTModule.update (cos^2 of the angle plus the XPD and
    // isolation leakage); charging it here too counted it twice.
    const polarizationLoss = this.isLinearCarrier_(signal)
      ? 0
      : this.polMismatchLoss_dB_(
          signal.polarization as 'H' | 'V' | 'RHCP' | 'LHCP',
          this.config.polType ?? 'linear',
          Math.abs((signal.rotation ?? 0) - this.state.polarization) as Degrees
        );

    // The pattern is the whole pointing story: gain at the off-axis angle.
    // (Phase 19.4 removed a second 12 (theta/theta3)^2 "pointing loss" that
    // charged the main-lobe error twice, DEV-ANT-02.)
    const Grx_dBi = this.patternGain_dBi_(offAxis_deg, f_Hz);

    // Feed loss (frequency-dependent) + ice accumulation on feed horn + rain
    // on the path. Sun transit is not a loss: it raises the system noise
    // temperature (systemNoise), which is what costs the C/N.
    const feedLoss =
      this.feedLossAt_(f_Hz) + this.state.iceAccumulation_dB + this.rainAttenuation_dB(f_Hz, pathEl_deg, this.carrierRainTiltDeg_(signal.polarization, signal.rotation));

    // Apply all losses to signal power
    const receivedPower = signal.power - fspl - atmosphericLoss - polarizationLoss - feedLoss + Grx_dBi;

    return {
      ...signal,
      power: receivedPower as dBm,
    };
  }

  /**
   * Calculate antenna gain in dBi with Ruze + blockage model
   * Uses aperture efficiency that includes:
   *   - Base illumination & spill efficiency
   *   - Surface RMS errors (Ruze formula)
   *   - Subreflector/strut blockage
   *
   * Formula: G = η * (πD/λ)²
   * In dB: G_dBi = 10*log10(η) + 20*log10(πD/λ)
   *
   * @param frequencyHz Operating frequency in Hz
   * @returns Antenna gain in dBi
   */
  protected antennaGain_dBi(frequencyHz: Hertz): number {
    const f_Hz = frequencyHz as number;

    // Check if frequency is within antenna's operating range
    if (
      (frequencyHz < this.config.minRxFrequency || frequencyHz > this.config.maxRxFrequency) &&
      (frequencyHz < this.config.minTxFrequency || frequencyHz > this.config.maxTxFrequency)
    ) {
      console.warn(
        `Warning: Frequency ${f_Hz / 1e9} GHz is outside antenna operating range ` +
          `(${this.config.minRxFrequency / 1e9} - ${this.config.maxRxFrequency / 1e9} GHz for Rx, ` +
          `${this.config.minTxFrequency / 1e9} - ${this.config.maxTxFrequency / 1e9} GHz for Tx). ` +
          `Gain calculation may be inaccurate.`
      );
    }

    // Fixed gain model (wire antennas): boresight gain comes straight from
    // config — aperture/Ruze/blockage math does not apply.
    if (this.config.gainModel === 'fixed') {
      return this.config.fixedGain_dBi ?? 0;
    }

    // Use new aperture efficiency model (includes Ruze + blockage)
    return apertureGainDbi({ diameterM: this.config.diameter, frequencyHz: f_Hz, efficiency: this.apertureEfficiency_(f_Hz) });
  }
}
