import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import { plantPowers } from '@app/physical/plant-bridge';
import type { dB, Hertz, IfFrequency, IfSignal, MHz, RfFrequency, RfSignal } from '@app/types';
import { Lnb, type LnbAction, type LnbCondition, type LnbState } from '@klgs/equipment';

export {
  clampLnbLoFrequency,
  DIRECT_SAMPLING_PASSBAND_HIGH_HZ,
  DIRECT_SAMPLING_PASSBAND_LOW_HZ,
  LNB_FRONT_END_GAIN_DB,
  LNB_IF_PASSBAND_HIGH_HZ,
  LNB_IF_PASSBAND_LOW_HZ,
  LNB_LO_MAX_MHZ,
  LNB_LO_MIN_MHZ,
  LNB_OUTPUT_P1DB_DBM,
  LOOP_TRANSLATION_HZ,
  LOOPBACK_COUPLING_DB,
} from '@klgs/equipment';

export type LNBState = LnbState;

/** Low noise block. The klgs Lnb does the amplification, conversion, warm-up and drift. */
export abstract class LNBModuleCore extends RFFrontEndModule<LNBState> {
  static getDefaultState(): LNBState {
    return Lnb.defaultState();
  }

  constructor(state: LNBState, rfFrontEnd: RFFrontEndCore, unit: number) {
    super(state, rfFrontEnd, 'rf-fe-lnb', unit);
  }

  protected get device_(): Lnb {
    return this.rfFrontEnd_.device.lnb;
  }

  /** RF at the LNA output, before the mixer */
  get postLNASignals(): RfSignal[] {
    return this.device_.lnaOutputs as RfSignal[];
  }

  /** IF at the far end of the receive cable */
  get ifSignals(): IfSignal[] {
    return this.device_.outputs as IfSignal[];
  }

  /** RF at the LNA input: the OMT output, plus the BUC output while it is in loopback */
  get rxSignalsIn(): RfSignal[] {
    const { omt, buc } = this.rfFrontEnd_.device;
    return this.device_.rfInputs({ rfCarriers: omt.outputs.rx, loopbackCarriers: buc.state.isLoopback ? buc.outputs : [] }) as RfSignal[];
  }

  /** Switched on and the station plant is feeding it */
  get isLivePowered(): boolean {
    return this.state.isPowered && plantPowers('lnb');
  }

  get isAcquiringReference(): boolean {
    return this.device_.isAcquiringReference;
  }

  get compressionDb(): number {
    return this.device_.compressionDb;
  }

  get loPhaseNoiseDbcHz(): number {
    return this.device_.loPhaseNoiseDbcHz;
  }

  get loopTranslationHz(): number {
    return this.device_.loopTranslationHz;
  }

  get secondsSincePowerOn(): number {
    return this.device_.secondsSincePowerOn;
  }

  isThermallyStable(): boolean {
    return this.device_.isThermallyStable();
  }

  calculateIfFrequency(rfFrequency: RfFrequency): IfFrequency {
    return this.device_.calculateIfFrequency(rfFrequency);
  }

  isSpectrumInverted(rfFrequency: RfFrequency): boolean {
    return this.device_.isSpectrumInverted(rfFrequency);
  }

  getNoiseFloor(bandwidthHz: Hertz): number {
    return this.device_.getNoiseFloor(bandwidthHz);
  }

  getTotalGain(): number {
    return this.device_.getTotalGain();
  }

  getOutputPower(inputPowerDbm: number): number {
    return this.device_.getOutputPower(inputPowerDbm);
  }

  getAlarms(): string[] {
    return this.isLivePowered ? this.device_.conditions().map(alarmText) : [];
  }

  handlePowerToggle(isPowered?: boolean): void {
    const action: LnbAction | null = this.device_.setPower(isPowered ?? !this.state.isPowered);
    if (action) this.logOperatorAction_(action.isPowered ? 'LNB Power ON' : 'LNB Power OFF');
  }

  handleGainChange(gain: number): void {
    this.state.gain = gain as dB;
  }

  handleLoFrequencyChange(frequency: number): void {
    this.state.loFrequency = frequency as MHz;
  }
}

function alarmText(condition: LnbCondition): string {
  switch (condition.code) {
    case 'lnb.reference-unlocked':
      return 'LNB not locked to reference';
    case 'lnb.noise-temperature-high':
      return `LNB noise temperature high (${condition.noiseTemperatureK.toFixed(0)} K)`;
    case 'lnb.noise-figure-degraded':
      return `LNB noise figure degraded (${condition.noiseFigureDb.toFixed(2)} dB)`;
    case 'lnb.input-overload':
      return `LNB input overload (${condition.compressionDb.toFixed(1)} dB) - gain compression`;
  }
}
