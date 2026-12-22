import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import { SignalPathManager } from '@app/simulation/signal-path-manager';
import { IfFrequency, RfFrequency } from '@app/types';
import { Coupler, type CouplerState, type RfCarrier, type TapCarriers } from '@klgs/equipment';
import './coupler-module.css';
import { TapPoint } from './tap-points';

export type { CouplerState } from '@klgs/equipment';

/** The spectrum analyzer's two taps on the RF front end. */
export class CouplerModule extends RFFrontEndModule<CouplerState> {
  signalPathManager: SignalPathManager;

  /**
   * Get default state for Coupler module
   */
  static getDefaultState(): CouplerState {
    return Coupler.defaultState();
  }

  protected get device_(): Coupler {
    return this.rfFrontEnd_.device.coupler;
  }

  constructor(state: CouplerState, rfFrontEnd: RFFrontEndCore, unit: number = 1) {
    super(state, rfFrontEnd, 'rf-fe-coupler', unit);

    this.signalPathManager = new SignalPathManager(this.rfFrontEnd_);

    const tapPointOptions = [
      'TX IF',
      'RX IF',
      'POST BUC / PRE HPA TX RF',
      'POST HPA / PRE OMT TX RF',
      'POST OMT/PRE ANT TX RF',
      'PRE OMT/POST ANT RX RF',
      'POST OMT/PRE LNA RX RF',
      'POST LNA RX RF',
    ];

    this.html_ = html`
      <div class="rf-fe-module coupler-module">
        <div class="module-label">SPEC-A TAPS</div>
        <div class="module-controls">
          <div class="led-indicators">
            <div class="led-indicator">
              <span class="indicator-label">ACTIVE A</span>
              <div id="led-a" class="led ${this.state.isActiveA ? 'led-green' : 'led-off'}"></div>
            </div>
            <div class="led-indicator">
              <span class="indicator-label">ACTIVE B</span>
              <div id="led-b" class="led ${this.state.isActiveB ? 'led-green' : 'led-off'}"></div>
            </div>
          </div>

          <div class="status-displays">
            <div class="control-group">
              <label>TAP POINT A</label>
              <select class="input-coupler-tap-a" data-param="tapPointA">
                ${(this.state.availableTapPointsA ?? tapPointOptions).map((tp) => `<option value="${tp}"${this.state.tapPointA === tp ? ' selected' : ''}>${tp}</option>`).join('\n')}
              </select>
            </div>
            <div class="control-group">
              <label>TAP POINT B</label>
              <select class="input-coupler-tap-b" data-param="tapPointB">
                ${(this.state.availableTapPointsB ?? tapPointOptions).map((tp) => `<option value="${tp}"${this.state.tapPointB === tp ? ' selected' : ''}>${tp}</option>`).join('\n')}
              </select>
            </div>
          </div>

          <div class="status-displays">
            <div class="control-group">
              <label>COUPLING A (dB)</label>
              <div class="digital-display coupling-factor-a">${this.state.couplingFactorA}</div>
            </div>
            <div class="control-group">
              <label>COUPLING B (dB)</label>
              <div class="digital-display coupling-factor-b">${this.state.couplingFactorB}</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Get UI components for composite layouts
   * Exposes Coupler module components for parent to arrange in custom layouts
   */
  getComponents() {
    return {
      // No interactive components in this module yet
    };
  }

  /**
   * Get display value functions for composite layouts
   * Returns functions that compute current display values
   */
  getDisplays() {
    return {
      tapPointA: () => this.state.tapPointA,
      tapPointB: () => this.state.tapPointB,
      couplingFactorA: () => this.state.couplingFactorA.toFixed(1),
      couplingFactorB: () => this.state.couplingFactorB.toFixed(1),
    };
  }

  /**
   * Get LED status functions for composite layouts
   * Returns functions that compute current LED states
   */
  getLEDs() {
    return {
      activeA: () => (this.state.isActiveA ? 'led-green' : 'led-off'),
      activeB: () => (this.state.isActiveB ? 'led-green' : 'led-off'),
    };
  }

  /**
   * Initialize DOM structure (stub for backward compatibility)
   * @deprecated This module will be refactored to use the new pattern
   */
  protected initializeDom(_parentId: string): HTMLElement {
    // Stub implementation - this module still uses old pattern
    return document.createElement('div') as unknown as HTMLElement;
  }

  /**
   * Add event listeners for user interactions
   */
  addEventListeners(cb: (state: CouplerState) => void): void {
    const container = qs('.coupler-module');
    if (!container) {
      console.warn('CouplerModule: Cannot add event listeners - module not found in DOM');
      return;
    }

    // Tap Point A change handler
    const tapASelect = qs('.input-coupler-tap-a', container) as HTMLSelectElement;
    if (tapASelect) {
      tapASelect.addEventListener('change', (e) => {
        const target = e.target as HTMLSelectElement;
        this.device_.setTapPointA(target.value as TapPoint);
        this.syncDomWithState_();
        cb(this.state);
      });
    }

    // Tap Point B change handler
    const tapBSelect = qs('.input-coupler-tap-b', container) as HTMLSelectElement;
    if (tapBSelect) {
      tapBSelect.addEventListener('change', (e) => {
        const target = e.target as HTMLSelectElement;
        this.device_.setTapPointB(target.value as TapPoint);
        this.syncDomWithState_();
        cb(this.state);
      });
    }
  }

  /** Applies an enable or tap point written straight into the state */
  update(): void {
    this.device_.update();
  }

  /** Engineering mode offers all eight tap points */
  setEngineeringMode(enabled: boolean): void {
    this.device_.setEngineeringMode(enabled);
  }

  setEnabledA(enabled: boolean): void {
    this.device_.setEnabledA(enabled);
  }

  setEnabledB(enabled: boolean): void {
    this.device_.setEnabledB(enabled);
  }

  /**
   * Sync state from external source
   */
  sync(state: Partial<CouplerState>): void {
    super.sync(state);

    // Update select elements
    const container = qs('.coupler-module');
    if (!container) return;

    if (state.tapPointA !== undefined) {
      const selectA = qs('.input-coupler-tap-a', container) as HTMLSelectElement;
      if (selectA) selectA.value = state.tapPointA;
    }

    if (state.tapPointB !== undefined) {
      const selectB = qs('.input-coupler-tap-b', container) as HTMLSelectElement;
      if (selectB) selectB.value = state.tapPointB;
    }
  }

  /**
   * Check if module has alarms
   */
  getAlarms(): string[] {
    return this.device_.conditions().map(() => 'Both tap points set to same location');
  }

  /**
   * Update the DOM to reflect current state
   */
  protected syncDomWithState_(): void {
    if (!this.hasStateChanged()) {
      return; // No changes, skip update
    }

    const container = qs('.coupler-module');
    if (!container) return;

    // Update Active A LED
    const ledA = qs('#led-a', container);
    if (ledA) {
      ledA.className = `led ${this.state.isActiveA ? 'led-green' : 'led-off'}`;
    }

    // Update Active B LED
    const ledB = qs('#led-b', container);
    if (ledB) {
      ledB.className = `led ${this.state.isActiveB ? 'led-green' : 'led-off'}`;
    }

    // TODO: We should be using a domCache instead of querying each time

    // Update coupling factor display
    qs('.coupling-factor-a', container)!.textContent = `${this.state.couplingFactorA} dB`;
    qs('.coupling-factor-b', container)!.textContent = `${this.state.couplingFactorB} dB`;

    // Update select values
    const selectA: HTMLSelectElement | null = qs('.input-coupler-tap-a', container);
    if (selectA) selectA.value = this.state.tapPointA;

    const selectB: HTMLSelectElement | null = qs('.input-coupler-tap-b', container);
    if (selectB) selectB.value = this.state.tapPointB;
  }

  /** The strongest carrier's frequency and the total power at tap A, less the coupling */
  getCouplerOutputA(): { frequency: RfFrequency | IfFrequency; power: number } {
    return this.device_.outputA(this.taps_) as { frequency: RfFrequency | IfFrequency; power: number };
  }

  /** The strongest carrier's frequency and the total power at tap B, less the coupling */
  getCouplerOutputB(): { frequency: RfFrequency | IfFrequency; power: number } {
    return this.device_.outputB(this.taps_) as { frequency: RfFrequency | IfFrequency; power: number };
  }

  /** The two taps ahead of the front end are read live from the equipment that feeds them */
  private get taps_(): TapCarriers {
    return {
      ...this.rfFrontEnd_.device.tapCarriers(),
      [TapPoint.TX_IF]: this.rfFrontEnd_.bucModule.inputSignals,
      [TapPoint.RX_RF_PRE_OMT]: (this.rfFrontEnd_.antenna?.state.rxSignalsIn ?? []) as RfCarrier[],
    };
  }
}
