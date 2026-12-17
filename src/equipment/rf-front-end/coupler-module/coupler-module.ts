import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import { SignalPathManager } from '@app/simulation/signal-path-manager';
import { IfFrequency, IfSignal, RfFrequency, RfSignal } from '@app/types';
import { dbToLinearPower, linearPowerToDb } from '@app/utils/rftk-db';
import './coupler-module.css';
import { TapPoint } from './tap-points';

/**
 * Spectrum Analyzer coupler module state
 */
export interface CouplerState {
  isPowered: boolean; // Required by base interface, always true for passive coupler
  isEngineeringMode: boolean;
  tapPointA: TapPoint;
  tapPointB: TapPoint;
  availableTapPointsA?: TapPoint[];
  availableTapPointsB?: TapPoint[];
  couplingFactorA: number; // dB (typically -30)
  couplingFactorB: number; // dB (typically -30)
  isEnabledA: boolean;
  isEnabledB: boolean;
  isActiveA: boolean;
  isActiveB: boolean;
}

export class CouplerModule extends RFFrontEndModule<CouplerState> {
  signalPathManager: SignalPathManager;

  /**
   * Get default state for Coupler module
   */
  static getDefaultState(): CouplerState {
    return {
      isPowered: true, // Always true for passive coupler
      isEngineeringMode: false,
      tapPointA: TapPoint.TX_IF,
      tapPointB: TapPoint.RX_IF,
      availableTapPointsA: [TapPoint.TX_IF, TapPoint.RX_IF],
      availableTapPointsB: [TapPoint.TX_IF, TapPoint.RX_IF],
      couplingFactorA: -30, // dB
      couplingFactorB: -20, // dB
      isEnabledA: false,
      isEnabledB: true, // RX enabled by default
      isActiveA: false,
      isActiveB: true,
    };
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
        this.state.tapPointA = target.value as TapPoint;
        this.updateActiveStates_();
        this.syncDomWithState_();
        cb(this.state);
      });
    }

    // Tap Point B change handler
    const tapBSelect = qs('.input-coupler-tap-b', container) as HTMLSelectElement;
    if (tapBSelect) {
      tapBSelect.addEventListener('change', (e) => {
        const target = e.target as HTMLSelectElement;
        this.state.tapPointB = target.value as TapPoint;
        this.updateActiveStates_();
        this.syncDomWithState_();
        cb(this.state);
      });
    }
  }

  /**
   * Update component state and check for faults
   */
  update(): void {
    this.updateActiveStates_();
  }

  /**
   * Update active states based on enabled toggles and signal flow
   */
  private updateActiveStates_(): void {
    // Active = enabled by user AND tap point has signal
    this.state.isActiveA = this.state.isEnabledA && this.isTapPointActive_(this.state.tapPointA);
    this.state.isActiveB = this.state.isEnabledB && this.isTapPointActive_(this.state.tapPointB);
  }

  /**
   * Set engineering mode and update available tap points
   */
  setEngineeringMode(enabled: boolean): void {
    this.state.isEngineeringMode = enabled;
    this.updateAvailableTapPoints_();
    this.updateActiveStates_();
  }

  /**
   * Set enable state for tap point A
   */
  setEnabledA(enabled: boolean): void {
    this.state.isEnabledA = enabled;
    this.updateActiveStates_();
  }

  /**
   * Set enable state for tap point B
   */
  setEnabledB(enabled: boolean): void {
    this.state.isEnabledB = enabled;
    this.updateActiveStates_();
  }

  /**
   * Update available tap points based on engineering mode
   */
  private updateAvailableTapPoints_(): void {
    if (this.state.isEngineeringMode) {
      // All 8 tap points available in both selectors
      const allTapPoints = [
        TapPoint.TX_IF,
        TapPoint.RX_IF,
        TapPoint.TX_RF_POST_BUC,
        TapPoint.TX_RF_POST_HPA,
        TapPoint.TX_RF_POST_OMT,
        TapPoint.RX_RF_PRE_OMT,
        TapPoint.RX_RF_POST_OMT,
        TapPoint.RX_RF_POST_LNA,
      ];
      this.state.availableTapPointsA = allTapPoints;
      this.state.availableTapPointsB = allTapPoints;
    } else {
      this.state.availableTapPointsA = [TapPoint.TX_IF, TapPoint.RX_IF];
      this.state.availableTapPointsB = [TapPoint.TX_IF, TapPoint.RX_IF];
    }
  }

  /**
   * Determine if a tap point is active based on signal flow direction
   */
  private isTapPointActive_(tapPoint: TapPoint): boolean {
    const txTapPoints: TapPoint[] = [TapPoint.TX_IF, TapPoint.TX_RF_POST_BUC, TapPoint.TX_RF_POST_HPA, TapPoint.TX_RF_POST_OMT];

    const rxTapPoints: TapPoint[] = [TapPoint.RX_IF, TapPoint.RX_RF_PRE_OMT, TapPoint.RX_RF_POST_OMT, TapPoint.RX_RF_POST_LNA];

    if (txTapPoints.includes(tapPoint) || rxTapPoints.includes(tapPoint)) {
      return true;
    }

    return false;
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
    const alarms: string[] = [];

    // No alarms for coupler module - it's passive
    // Could add warnings for same tap point selected twice

    if (this.state.tapPointA === this.state.tapPointB) {
      alarms.push('Both tap points set to same location');
    }

    return alarms;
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

  /**
   * Get coupler output for tap point A
   */
  getCouplerOutputA(): { frequency: RfFrequency | IfFrequency; power: number } {
    return this.getCouplerOutput_(this.state.tapPointA, this.state.couplingFactorA);
  }

  /**
   * Get coupler output for tap point B
   */
  getCouplerOutputB(): { frequency: RfFrequency | IfFrequency; power: number } {
    return this.getCouplerOutput_(this.state.tapPointB, this.state.couplingFactorB);
  }

  /** Carriers on the line at a tap point (the analyzer sees these through the coupler) */
  signalsAtTap(tapPoint: TapPoint): (IfSignal | RfSignal)[] {
    const fe = this.rfFrontEnd_;
    switch (tapPoint) {
      case TapPoint.TX_IF:
        return fe.bucModule.inputSignals;
      case TapPoint.TX_RF_POST_BUC:
        return fe.bucModule.outputSignals;
      case TapPoint.TX_RF_POST_HPA:
        return fe.hpaModule.outputSignals;
      case TapPoint.TX_RF_POST_OMT:
        return fe.omtModule.txSignalsOut;
      case TapPoint.RX_RF_PRE_OMT:
        return fe.antenna?.state.rxSignalsIn ?? [];
      case TapPoint.RX_RF_POST_OMT:
        return fe.omtModule.rxSignalsOut;
      case TapPoint.RX_RF_POST_LNA:
        return fe.lnbModule.postLNASignals;
      case TapPoint.RX_IF:
        return fe.agcModule.outputSignals;
      default:
        return [];
    }
  }

  /**
   * The coupled output of a tap point (Phase 19.6; it used to return a random
   * frequency): the strongest carrier's frequency and the composite power on
   * the line at the tap, plus the coupling factor (a negative dB figure).
   * Nothing on the line: frequency 0 and -Infinity dBm.
   */
  private getCouplerOutput_(tapPoint: TapPoint, couplingFactor: number): { frequency: RfFrequency | IfFrequency; power: number } {
    const signals = this.signalsAtTap(tapPoint);
    if (signals.length === 0) {
      return { frequency: 0 as RfFrequency, power: Number.NEGATIVE_INFINITY };
    }
    const strongest = signals.reduce((a, b) => (b.power > a.power ? b : a));
    const totalMw = signals.reduce((sum, sig) => sum + dbToLinearPower(sig.power), 0);

    return {
      frequency: strongest.frequency,
      power: linearPowerToDb(totalMw) - Math.abs(couplingFactor),
    };
  }
}
