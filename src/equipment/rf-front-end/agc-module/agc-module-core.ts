import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { IfSignal } from '@app/types';
import { Agc, type AgcCondition, type AgcState, type AgcStatus } from '@klgs/equipment';

export type AGCState = AgcState;
export type AGCStatus = AgcStatus;

/**
 * Automatic gain control. The klgs Agc levels the IF; this adapter gives it
 * the operator controls and alarm text SignalRange uses.
 */
export abstract class AGCModuleCore extends RFFrontEndModule<AGCState> {
  static getDefaultState(): AGCState {
    return Agc.defaultState();
  }

  constructor(state: AGCState, rfFrontEnd: RFFrontEndCore, unit: number) {
    super(state, rfFrontEnd, 'rf-fe-agc', unit);
  }

  protected get device_(): Agc {
    return this.rfFrontEnd_.device.agc;
  }

  /** IF signals after the notch filter */
  get inputSignals(): IfSignal[] {
    return this.rfFrontEnd_.notchFilterModule.outputSignals;
  }

  get outputSignals(): IfSignal[] {
    return this.device_.outputs as IfSignal[];
  }

  /** False while the LNB or the IF filter ahead of the AGC is off. */
  get isInputPowered(): boolean {
    const { lnb, filter } = this.rfFrontEnd_.device;
    return lnb.state.isPowered && filter.state.isPowered;
  }

  /** The passband holds noise and no traffic carrier */
  get isNoiseOnly(): boolean {
    return this.device_.isNoiseOnly;
  }

  getAlarms(): string[] {
    return this.device_.conditions().map(alarmText);
  }

  handleBypassToggle(isBypassed?: boolean): void {
    this.state.isBypassed = isBypassed ?? !this.state.isBypassed;
  }

  getStatus(): AGCStatus {
    return this.device_.status();
  }
}

export function alarmText(condition: AgcCondition): string {
  switch (condition.code) {
    case 'agc.no-supply':
      return 'AGC has no power';
    // Keep the "AGC on noise only" prefix: specs and quizzes match on it.
    case 'agc.noise-only':
      return 'AGC on noise only - passband power is noise, no traffic carrier';
    case 'agc.max-gain':
      return `AGC at max gain (${condition.gainDb.toFixed(1)} dB) - weak signal`;
    case 'agc.min-gain':
      return `AGC at min gain (${condition.gainDb.toFixed(1)} dB) - possible interference`;
  }
}
