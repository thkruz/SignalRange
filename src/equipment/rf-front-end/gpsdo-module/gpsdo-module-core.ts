import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { Gpsdo, GpsdoCondition, GpsdoReferenceCondition } from '@klgs/equipment';
import type { GPSDOState } from './gpsdo-state';
import { ReferenceDisturbances } from './reference-disturbance';

/** GPS disciplined 10 MHz reference. The klgs Gpsdo does warm-up, lock, holdover and drift. */
export abstract class GPSDOModuleCore extends RFFrontEndModule<GPSDOState> {
  /** Panels waiting for the GNSS receiver to finish acquiring */
  private readonly gnssCallbacks_: ((state: GPSDOState) => void)[] = [];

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
