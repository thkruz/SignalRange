import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { Gpsdo, GpsdoCondition, GpsdoReferenceCondition } from '@klgs/equipment';
import type { GPSDOState } from './gpsdo-state';
import { ReferenceDisturbances } from './reference-disturbance';

/** UTC accuracy a locked receiver reports for itself, ns */
const LOCKED_UTC_ACCURACY_NS = 30;

/** GPS disciplined 10 MHz reference. The klgs Gpsdo does warm-up, lock, holdover and drift. */
export abstract class GPSDOModuleCore extends RFFrontEndModule<GPSDOState> {
  /** Panels waiting for the GNSS receiver to finish acquiring */
  private readonly gnssCallbacks_: ((state: GPSDOState) => void)[] = [];
  /** Skipped time not yet counted as a whole second */
  private skippedMs_ = 0;

  constructor(state: GPSDOState, rfFrontEnd: RFFrontEndCore, unit: number) {
    super(state, rfFrontEnd, 'rf-fe-gpsdo', unit);
  }

  protected get device_(): Gpsdo {
    return this.rfFrontEnd_.device.gpsdo;
  }

  /** The device with the current GNSS spoofing offset, for readings taken between steps */
  private get live_(): Gpsdo {
    const device = this.device_;
    device.resume({ disturbance: ReferenceDisturbances.forStation(this.rfFrontEnd_.groundStationId) });
    return device;
  }

  afterStep(): void {
    if (this.gnssCallbacks_.length > 0 && !this.state.isGnssAcquiringLock) {
      for (const callback of this.gnssCallbacks_.splice(0)) callback(this.state);
    }
  }

  /**
   * A skip to a pass moves the scenario clock but not the run time that the device counts in. The hours and the
   * drift of the reference went by all the same, so add them here.
   */
  applyTimeSkip(skippedMs: number): void {
    this.skippedMs_ += skippedMs;
    const seconds = Math.floor(this.skippedMs_ / 1000);
    if (seconds <= 0) return;
    this.skippedMs_ -= seconds * 1000;
    const { state } = this;
    if (!state.isPowered) return;
    if (state.isInHoldover) {
      state.holdoverDuration += seconds;
      state.holdoverError += this.device_.fractionalFrequencyError() * 1e6 * seconds;
    } else if (state.isLocked) {
      state.lockDuration += seconds;
    } else {
      return;
    }
    state.operatingHours += seconds / 3600;
  }

  /** Whether a false GNSS signal steers the locked reference. The unit has no means to know it. */
  private get isMisled_(): boolean {
    return this.referenceCondition() === 'locked' && ReferenceDisturbances.forStation(this.rfFrontEnd_.groundStationId) !== null;
  }

  /** UTC accuracy as the unit reports it, ns. A receiver that trusts a false signal still reports a good figure. */
  get reportedUtcAccuracyNs(): number {
    return this.isMisled_ && this.state.gnssSignalPresent ? LOCKED_UTC_ACCURACY_NS : this.state.utcAccuracy;
  }

  /** Frequency accuracy as the unit reports it, x10^-11, without the pull of a false signal */
  get reportedFrequencyAccuracy(): number {
    if (!this.isMisled_) return this.state.frequencyAccuracy;
    const pull = ReferenceDisturbances.forStation(this.rfFrontEnd_.groundStationId)?.fractionalFrequencyError ?? 0;
    return Math.abs(this.fractionalFrequencyError() - pull) * 1e11;
  }

  referenceCondition(): GpsdoReferenceCondition {
    return this.device_.referenceCondition();
  }

  /** Fractional error of the 10 MHz output, shared by every LO locked to it */
  fractionalFrequencyError(): number {
    return this.live_.fractionalFrequencyError();
  }

  timeErrorUs(): number {
    return this.live_.timeErrorUs();
  }

  /** Satellites tracked under a clear sky at this station */
  get nominalSatelliteCount(): number {
    return this.device_.snapshot().memory.nominalSatelliteCount;
  }

  get isGnssOutage(): boolean {
    return this.device_.isGnssOutage;
  }

  getAlarms(): string[] {
    return this.device_.conditions().map(alarmText);
  }

  isOutputStable(): boolean {
    return this.device_.outputs.isStable;
  }

  /** Fractional frequency accuracy as last measured */
  getFrequencyAccuracy(): number {
    return this.device_.outputs.accuracy;
  }

  get10MhzOutput(): { isPresent: boolean; isWarmedUp: boolean } {
    const { isPresent, isWarmedUp } = this.device_.outputs;
    return { isPresent, isWarmedUp };
  }

  getReferenceStatus(): { isPresent: boolean; isLocked: boolean; accuracy: number; phaseNoise: number } {
    const { isPresent, isStable, accuracy, phaseNoise } = this.device_.outputs;
    return { isPresent, isLocked: isStable, accuracy, phaseNoise };
  }

  handlePowerToggle(isPowered: boolean): void {
    this.device_.setPower(isPowered);
  }

  /** Antenna GNSS coverage, set by scenario events. The switch position is separate. */
  setGnssSignalPresent(present: boolean): void {
    this.device_.setGnssSignalPresent(present);
  }

  /** @param callback Called when the receiver has finished acquiring, with or without a signal */
  handleGnssToggle(isGnssSwitchUp: boolean, callback: (state: GPSDOState) => void): void {
    this.device_.setGnssSwitch(isGnssSwitchUp);
    if (isGnssSwitchUp && this.state.isPowered) this.gnssCallbacks_.push(callback);
  }

  // Panel text and lamps

  formatWarmupTime_(): string {
    const remainingS = this.state.warmupTimeRemaining;
    return remainingS === 0 ? 'READY' : `${Math.floor(remainingS / 60)}:${(remainingS % 60).toString().padStart(2, '0')}`;
  }

  getLockLedStatus_(): string {
    if (!this.state.isPowered) return 'led-off';
    if (this.state.isGnssAcquiringLock) return 'led-amber';
    return this.state.isLocked ? 'led-green' : 'led-red';
  }

  getGnssLedStatus_(): string {
    if (!this.state.isPowered) return 'led-off';
    if (!this.state.gnssSignalPresent) return 'led-red';
    return this.state.satelliteCount < 4 ? 'led-amber' : 'led-green';
  }

  getWarmupLedStatus_(): string {
    if (!this.state.isPowered) return 'led-off';
    return this.state.warmupTimeRemaining > 0 ? 'led-amber' : 'led-green';
  }
}

export function alarmText(condition: GpsdoCondition): string {
  switch (condition.code) {
    case 'gpsdo.no-supply':
      return 'GPSDO has no power';
    case 'gpsdo.not-locked':
      return 'GPSDO not locked';
    case 'gpsdo.gnss-lost':
      return 'GNSS signal lost';
    case 'gpsdo.holdover':
      return `GPSDO in holdover (${condition.errorUs.toFixed(1)} μs error)`;
    case 'gpsdo.holdover-near-limit':
      return 'GPSDO holdover approaching limit (>30 μs)';
    case 'gpsdo.oven-temperature':
      return `GPSDO oven temperature out of range (${condition.temperatureC.toFixed(1)} °C)`;
    case 'gpsdo.self-test-failed':
      return 'GPSDO self-test failed';
  }
}
