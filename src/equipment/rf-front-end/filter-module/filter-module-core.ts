import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { IfSignal } from '@app/types';
import { type FilterBandwidthConfig, IfFilter, type IfFilterState } from '@klgs/equipment';

export { DEFAULT_IF_FILTER_ORDER, FILTER_BANDWIDTH_CONFIGS, type FilterBandwidthConfig } from '@klgs/equipment';

export type IfFilterBankState = IfFilterState;

/** Selectable IF bandwidth. The klgs IfFilter shapes the carriers; this adapter supplies controls and alarm text. */
export abstract class IfFilterBankModuleCore extends RFFrontEndModule<IfFilterBankState> {
  static getDefaultState(): IfFilterBankState {
    return IfFilter.defaultState();
  }

  constructor(state: IfFilterBankState, rfFrontEnd: RFFrontEndCore, unit: number) {
    super(state, rfFrontEnd, 'rf-fe-filter', unit);
  }

  protected get device_(): IfFilter {
    return this.rfFrontEnd_.device.filter;
  }

  /** LNB output plus any transmitter modem looped back at IF */
  get inputSignals(): IfSignal[] {
    return [...this.rfFrontEnd_.lnbModule.ifSignals, ...this.rfFrontEnd_.modemCarriers(true)];
  }

  get outputSignals(): IfSignal[] {
    return this.device_.outputs as IfSignal[];
  }

  sync(state: Partial<IfFilterBankState>): void {
    super.sync(state);
    // The selected bandwidth decides the loss and noise floor, whatever the save says
    this.device_.setBandwidthIndex(this.state.bandwidthIndex);
  }

  getAlarms(): string[] {
    return this.device_.conditions().map((c) => `Filter insertion loss high (${c.insertionLossDb.toFixed(1)} dB)`);
  }

  handleBandwidthChange(bandwidthIndex: number): void {
    this.device_.setBandwidthIndex(bandwidthIndex);
  }

  getFilterConfig(): FilterBandwidthConfig {
    return this.device_.config;
  }
}
