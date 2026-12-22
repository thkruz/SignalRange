import { plantPowers } from '@app/physical/plant-bridge';
import type { PedestalConfig, PedestalState, PedestalStepTrack, StepTrackState, TravelFault } from '@klgs/equipment';
import type { Degrees } from 'ootk';
import type { AntennaConfig } from './antenna-configs';
import type { AntennaState } from './antenna-core';
import type { StepTrackController } from './step-track-controller';

/** Share of each new beacon C/N reading in the readout's moving average */
const BEACON_SMOOTHING = 0.3;

/** An antenna config seen as a klgs pedestal config. A live view, like `dishConfigView`. */
export function pedestalConfigView(config: () => AntennaConfig): Readonly<PedestalConfig> {
  return {
    get elRangeDeg() {
      return config().elRange_deg;
    },
    get azContinuous() {
      return config().azContinuous;
    },
    get azRangeDeg() {
      return config().azRange_deg;
    },
    get maxRateDegS() {
      return config().maxRate_deg_s;
    },
    get maxAccelDegS2() {
      return config().maxAccel_deg_s2;
    },
    get windDePointingDegPerMps() {
      return config().windDePointingCoef_deg_per_mps;
    },
    get pointingSigmaDeg() {
      return config().pointingSigma_deg;
    },
    get polType() {
      return config().polType;
    },
  };
}

/** A fault carried in a save: the message is all there is of it */
const SAVED_FAULT: TravelFault = { code: 'pedestal.azimuth-limit', valueDeg: Number.NaN, minDeg: Number.NaN, maxDeg: Number.NaN };

const faultMessage = (fault: TravelFault): string =>
  `${fault.code === 'pedestal.azimuth-limit' ? 'Azimuth' : 'Elevation'} ${fault.valueDeg.toFixed(1)}° exceeds limit [${fault.minDeg}°, ${fault.maxDeg}°]`;

/**
 * The antenna's state seen as a klgs pedestal state. The pedestal works on it directly, so `AntennaState` stays the one
 * copy and the save format. `state` is read on each access: a sync replaces the object.
 */
export function pedestalStateView(state: () => AntennaState): PedestalState {
  return {
    get isPowered() {
      return state().isPowered;
    },
    set isPowered(value) {
      state().isPowered = value;
    },
    get hasSupply() {
      return plantPowers('antenna');
    },
    // The plant owns the supply; it is not saved with the antenna
    set hasSupply(_value) {},
    get isOperational() {
      return state().isOperational;
    },
    set isOperational(value) {
      state().isOperational = value;
    },
    get isAcuFaulted() {
      return state().isAcuAutomationFaulted;
    },
    set isAcuFaulted(value) {
      state().isAcuAutomationFaulted = value;
    },
    get azimuthDeg() {
      return state().azimuth;
    },
    set azimuthDeg(value) {
      state().azimuth = value as Degrees;
    },
    get elevationDeg() {
      return state().elevation;
    },
    set elevationDeg(value) {
      state().elevation = value as Degrees;
    },
    get polarizationDeg() {
      return state().polarization;
    },
    set polarizationDeg(value) {
      state().polarization = value as Degrees;
    },
    get targetAzimuthDeg() {
      return state().targetAzimuth;
    },
    set targetAzimuthDeg(value) {
      state().targetAzimuth = value as Degrees;
    },
    get targetElevationDeg() {
      return state().targetElevation;
    },
    set targetElevationDeg(value) {
      state().targetElevation = value as Degrees;
    },
    get targetPolarizationDeg() {
      return state().targetPolarization;
    },
    set targetPolarizationDeg(value) {
      state().targetPolarization = value as Degrees;
    },
    get isSlewing() {
      return state().isSlewing;
    },
    set isSlewing(value) {
      state().isSlewing = value;
    },
    get trackingMode() {
      return state().trackingMode;
    },
    set trackingMode(value) {
      state().trackingMode = value;
    },
    get targetId() {
      return state().targetSatelliteId ?? null;
    },
    set targetId(value) {
      state().targetSatelliteId = value as number | null;
    },
    get isLocked() {
      return state().isLocked;
    },
    set isLocked(value) {
      state().isLocked = value;
    },
    get isBeaconLocked() {
      return state().isBeaconLocked;
    },
    set isBeaconLocked(value) {
      state().isBeaconLocked = value;
    },
    get isAutoTrackSwitchUp() {
      return state().isAutoTrackSwitchUp;
    },
    set isAutoTrackSwitchUp(value) {
      state().isAutoTrackSwitchUp = value;
    },
    get isAutoTrackEnabled() {
      return state().isAutoTrackEnabled;
    },
    set isAutoTrackEnabled(value) {
      state().isAutoTrackEnabled = value;
    },
    get stagedAzimuthDeg() {
      return state().stagedTargetAzimuth;
    },
    set stagedAzimuthDeg(value) {
      state().stagedTargetAzimuth = value as Degrees | null;
    },
    get stagedElevationDeg() {
      return state().stagedTargetElevation;
    },
    set stagedElevationDeg(value) {
      state().stagedTargetElevation = value as Degrees | null;
    },
    get stagedPolarizationDeg() {
      return state().stagedTargetPolarization;
    },
    set stagedPolarizationDeg(value) {
      state().stagedTargetPolarization = value as Degrees | null;
    },
    get stagedTrackingMode() {
      return state().stagedTrackingMode ?? null;
    },
    set stagedTrackingMode(value) {
      state().stagedTrackingMode = value;
    },
    get fault() {
      return state().hasFault ? SAVED_FAULT : null;
    },
    set fault(value) {
      if (value === null) {
        state().hasFault = false;
        state().faultMessage = null;
      } else if (Number.isFinite(value.valueDeg)) {
        state().hasFault = true;
        state().faultMessage = faultMessage(value);
      }
    },
    get windSpeedMps() {
      return state().windSpeed_mps;
    },
    set windSpeedMps(value) {
      state().windSpeed_mps = value;
    },
  };
}

/**
 * The step-track loop the pedestal drives: SignalRange's controller, with its offsets and the beacon readout in
 * `AntennaState`.
 */
export function stepTrackView(state: () => AntennaState, controller: () => StepTrackController): PedestalStepTrack {
  /** The readout's average; a saved `beaconCN` does not seed it */
  let smoothedCn: number | null = null;
  const view: StepTrackState = {
    get isEnabled() {
      return state().isStepTrackEnabled;
    },
    set isEnabled(value) {
      state().isStepTrackEnabled = value;
    },
    get azOffsetDeg() {
      return state().stepTrackAzOffset;
    },
    set azOffsetDeg(value) {
      state().stepTrackAzOffset = value as Degrees;
    },
    get elOffsetDeg() {
      return state().stepTrackElOffset;
    },
    set elOffsetDeg(value) {
      state().stepTrackElOffset = value as Degrees;
    },
    get beaconCnDb() {
      return state().beaconCN;
    },
    // The pedestal only ever clears the readout
    set beaconCnDb(value) {
      if (value === null) {
        smoothedCn = null;
        state().beaconCN = null;
        state().beaconPower = null;
      }
    },
  };
  const clearOffsets = () => {
    view.azOffsetDeg = 0;
    view.elOffsetDeg = 0;
  };

  return {
    state: view,
    start() {
      view.isEnabled = true;
      controller().start();
    },
    stop() {
      controller().stop();
      view.isEnabled = false;
      clearOffsets();
    },
    clearOffsets,
    readBeacon(cnDb) {
      const isFirst = cnDb === null || smoothedCn === null;
      smoothedCn = isFirst ? cnDb : BEACON_SMOOTHING * cnDb + (1 - BEACON_SMOOTHING) * smoothedCn!;
      state().beaconCN = smoothedCn;
      return smoothedCn;
    },
    update() {
      controller().update();
      // The controller writes the lock itself
      return null;
    },
  };
}
