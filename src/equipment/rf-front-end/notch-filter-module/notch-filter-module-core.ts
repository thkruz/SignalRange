import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { IfSignal } from '@app/types';
import { DEFAULT_NOTCH, type NotchConfig, NotchFilter, type NotchFilterAction, type NotchFilterState, notchSetResponse } from '@klgs/equipment';

export { DEFAULT_NOTCH, NOTCH_ORDER, type NotchConfig, type NotchFilterState } from '@klgs/equipment';

/** Three tunable notches after the IF filter. The klgs NotchFilter does the filtering. */
export abstract class NotchFilterModuleCore extends RFFrontEndModule<NotchFilterState> {
  static getDefaultState(): NotchFilterState {
    return NotchFilter.defaultState();
  }

  constructor(state: NotchFilterState, rfFrontEnd: RFFrontEndCore, unit: number) {
    super(state, rfFrontEnd, 'rf-fe-notch-filter', unit);
  }

  protected get device_(): NotchFilter {
    return this.rfFrontEnd_.device.notchFilter;
  }

  get inputSignals(): IfSignal[] {
    return this.rfFrontEnd_.filterModule.outputSignals;
  }

  get outputSignals(): IfSignal[] {
    return this.device_.outputs as IfSignal[];
  }

  /** Power response of a set of notches against frequency in Hz */
  static response(notches: NotchConfig[]): (f: number) => number {
    return notchSetResponse(notches);
  }

  getAlarms(): string[] {
    return this.device_.conditions().map((c) => `Notch ${c.first} and ${c.second} overlap`);
  }

  handleNotchChange(index: number, config: Partial<NotchConfig>): void {
    this.log_(this.device_.setNotch(index, config));
  }

  handlePowerToggle(isPowered?: boolean): void {
    this.log_(this.device_.setPower(isPowered ?? !this.state.isPowered));
  }

  getNotch(index: number): NotchConfig {
    return this.state.notches[index] ?? DEFAULT_NOTCH;
  }

  /** The operator log line for one notch, also used by the ops log summary */
  static formatNotchLine(index: number, notch: NotchConfig): string {
    const bandwidth = notch.bandwidth >= 1 ? notch.bandwidth.toFixed(1) : notch.bandwidth.toFixed(2);
    return `Notch ${index + 1}: ${notch.centerFrequency.toFixed(2)} MHz, ${bandwidth} MHz, ${RFFrontEndModule.formatLevel_(notch.depth, 'dB')}, ${notch.enabled ? 'ENABLED' : 'DISABLED'}`;
  }

  private log_(action: NotchFilterAction | null): void {
    if (action?.code === 'notch-filter.power') {
      this.logOperatorAction_(action.isPowered ? 'Notch filter Power ON' : 'Notch filter Power OFF');
    } else if (action) {
      this.logOperatorAction_(NotchFilterModuleCore.formatNotchLine(action.notch - 1, action));
    }
  }
}
