import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { dBm, IfSignal, MHz, RfSignal } from '@app/types';
import { type AmplifierModel, Buc, type BucCondition, type BucState, outputPowerDbm, type ThermalTrendLog } from '@klgs/equipment';

export type { SpuriousOutput } from '@klgs/equipment';

export type BUCState = BucState;

/** Reported gain and power of a converter that is off or muted */
const OFF_DB = -120;

/** Block upconverter. The klgs Buc does conversion, compression, heating and lock. */
export abstract class BUCModuleCore extends RFFrontEndModule<BUCState> {
  static getDefaultState(): BUCState {
    return Buc.defaultState();
  }

  constructor(state: BUCState, rfFrontEnd: RFFrontEndCore, unit: number = 1) {
    super(state, rfFrontEnd, 'rf-fe-buc', unit);
  }

  protected get device_(): Buc {
    return this.rfFrontEnd_.device.buc;
  }

  /** What the transmitters are sending now, after the transmit IF cable */
  get inputSignals(): IfSignal[] {
    const cableLoss = this.rfFrontEnd_.cableLossDb('txIf');
    const signals = this.rfFrontEnd_.modemCarriers(false);
    return cableLoss === 0 ? signals : signals.map((sig) => ({ ...sig, power: (sig.power - cableLoss) as dBm }));
  }

  get outputSignals(): RfSignal[] {
    return this.device_.outputs as RfSignal[];
  }

  get model(): AmplifierModel {
    return this.device_.model;
  }

  get isAcquiringReference(): boolean {
    return this.device_.isAcquiringReference;
  }

  getAlarms(): string[] {
    return this.device_.conditions().map(alarmText);
  }

  /** Which mixer sideband the filter passes for the first input carrier */
  getActiveInjectionMode(): 'low' | 'high' | 'none' | 'no-input' {
    return this.device_.injectionMode();
  }

  hasRfOutput(): boolean {
    return this.device_.hasRfOutput();
  }

  protected override switchPower_(isPowered: boolean): void {
    this.device_.setPower(isPowered);
  }

  handlePowerToggle(isPowered?: boolean): void {
    if (isPowered !== undefined) this.switchPower_(isPowered);
  }

  handleGainChange(gain: number): void {
    const action = this.device_.setGain(gain);
    if (action) {
      this.logOperatorAction_(`BUC gain set to ${RFFrontEndModule.formatLevel_(action.gainDb, 'dB')} (was ${RFFrontEndModule.formatLevel_(action.previousGainDb, 'dB')})`);
    }
  }

  handleMuteToggle(isMuted: boolean): void {
    this.state.isMuted = isMuted;
  }

  handleLoFrequencyChange(frequency: number): void {
    this.state.loFrequency = frequency as MHz;
  }

  handleLoopbackToggle(isLoopback: boolean): void {
    this.state.isLoopback = isLoopback;
  }

  protected getLoopbackLedStatus(): string {
    return this.state.isLoopback ? 'led-blue' : 'led-off';
  }

  // Thermal faults, staged by scenarios

  setThermalOffset(deltaC: number): void {
    this.device_.setThermalOffset(deltaC);
  }

  setCoolingFactor(factor: number): void {
    this.device_.setCoolingFactor(factor);
  }

  setExcessCurrent(amps: number): void {
    this.device_.setExcessCurrent(amps);
  }

  setTemperature(celsius: number): void {
    this.device_.setTemperature(celsius);
  }

  get thermalOffsetC(): number {
    return this.device_.snapshot().memory.thermalOffsetC;
  }

  get coolingFactor(): number {
    return this.device_.snapshot().memory.coolingFactor;
  }

  get excessCurrentA(): number {
    return this.device_.snapshot().memory.excessCurrentA;
  }

  get temperatureLog(): ThermalTrendLog {
    return this.device_.temperatureLog;
  }

  temperatureTrendCPerMin(): number | null {
    return this.device_.temperatureLog.trendCPerMin();
  }

  equilibriumCurrentA(): number {
    return this.device_.equilibriumCurrentA();
  }

  equilibriumTemperatureC(): number {
    return this.device_.equilibriumTemperatureC();
  }

  // Readouts

  private get isPassing_(): boolean {
    return this.state.isPowered && !this.state.isMuted;
  }

  getTotalGain(): number {
    return this.isPassing_ ? this.state.gain : OFF_DB;
  }

  getOutputPower(inputPowerDbm: number): number {
    return this.isPassing_ ? outputPowerDbm(this.model, inputPowerDbm) : OFF_DB;
  }
}

export function alarmText(condition: BucCondition): string {
  switch (condition.code) {
    case 'buc.no-supply':
      return 'BUC has no power';
    case 'buc.acquiring-reference':
      return 'BUC acquiring 10 MHz reference';
    case 'buc.not-locked':
      return 'BUC not locked to reference';
    case 'buc.frequency-error':
      return `BUC frequency error: ${(condition.errorHz / 1000).toFixed(1)} kHz`;
    case 'buc.near-saturation':
      return `BUC approaching saturation (${condition.outputPowerDbm.toFixed(1)} dBm)`;
    case 'buc.over-temperature':
      return `BUC over-temperature (${condition.temperatureC.toFixed(1)} °C)`;
    case 'buc.cooling-fault':
      return 'BUC cooling fault - fan/heatsink degraded';
    case 'buc.high-current':
      return `BUC high current draw (${condition.currentA.toFixed(2)} A)`;
    case 'buc.phase-noise-degraded':
      return 'BUC phase noise degraded (unlocked)';
    case 'buc.loopback':
      return 'BUC in loopback mode';
  }
}
