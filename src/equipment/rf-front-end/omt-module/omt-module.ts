import { HelpButton } from '@app/components/help-btn/help-btn';
import { html } from '@app/engine/utils/development/formatter';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { RfSignal } from '@app/types';
import { Omt, type OmtState } from '@klgs/equipment';

export type { Polarization as PolarizationType } from '@klgs/equipment';

export type OMTState = OmtState;

/**
 * Orthomode transducer: splits the antenna feed into transmit and receive
 * ports. The klgs Omt does the port losses and polarization discrimination.
 */
export class OMTModule extends RFFrontEndModule<OMTState> {
  static getDefaultState(): OMTState {
    return Omt.defaultState();
  }

  constructor(state: OMTState, rfFrontEnd: RFFrontEndCore, unit: number = 1) {
    super(state, rfFrontEnd, 'rf-fe-omt-pol', unit);

    // Create UI components
    this.helpBtn_ = HelpButton.create(
      `omt-help-${this.rfFrontEnd_.state.uuid}`,
      'OMT / Duplexer',
      null,
      'https://docs.signalrange.space/equipment/orthomode-transducer?content-only=true&dark=true'
    );

    this.html_ = html`
      <div class="rf-fe-module omt-module">
        <div class="module-label">
          <span>OMT/DUPLEXER</span>
          ${this.helpBtn_.html}
        </div>
      </div>
    `;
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
   * Get UI components for composite layouts
   * Exposes OMT module components for parent to arrange in custom layouts
   */
  getComponents() {
    return {
      helpBtn: this.helpBtn_,
    };
  }

  /**
   * Get display value functions for composite layouts
   * Returns functions that compute current display values
   */
  getDisplays() {
    return {
      txPolarization: () => this.state.txPolarization || 'None',
      rxPolarization: () => this.state.rxPolarization || 'None',
      crossPolIsolation: () => this.state.crossPolIsolation.toFixed(1),
    };
  }

  /**
   * Get LED status functions for composite layouts
   * Returns functions that compute current LED states
   */
  getLEDs() {
    return {
      fault: () => (this.state.isFaulted ? 'led-red' : 'led-off'),
    };
  }

  /**
   * Add event listeners for user interactions
   */
  addEventListeners(_cb: (state: OMTState) => void): void {
    // No user-interactive controls in this version
  }

  protected get device_(): Omt {
    return this.rfFrontEnd_.device.omt;
  }

  /** Receive carriers at the LNA port */
  get rxSignalsOut(): RfSignal[] {
    return this.device_.outputs.rx as RfSignal[];
  }

  /** Transmit carriers at the feed */
  get txSignalsOut(): RfSignal[] {
    return this.device_.outputs.tx as RfSignal[];
  }

  /** The HPA's intermodulation products after the OMT (TX analyzer only) */
  get txDistortionOut(): RfSignal[] {
    return this.device_.outputs.txDistortion as RfSignal[];
  }

  /** Receive loss ahead of the LNA from an OMT or feed fault, dB */
  get excessRxInsertionLossDb(): number {
    return this.device_.excessRxInsertionLossDb;
  }

  get txPortOffsetDeg(): number {
    return this.device_.txPortOffsetDeg;
  }

  get rxPortOffsetDeg(): number {
    return this.device_.rxPortOffsetDeg;
  }

  /** Fraction of a linear carrier's power that reaches the receive port */
  rxLinearCoupling(sig: { polarization: RfSignal['polarization']; rotation?: number; rainXpdDb?: number }): number {
    return this.device_.rxLinearCoupling(sig);
  }

  get txSignalsIn(): RfSignal[] {
    return this.rfFrontEnd_.hpaModule.outputSignals;
  }

  get rxSignalsIn(): RfSignal[] {
    if (this.rfFrontEnd_.antenna?.state.isLoopback) {
      // In loopback mode, RX signals come from the TX path
      return this.txSignalsOut.map((sig) => ({
        ...sig,
        polarization: sig.polarization === 'H' ? 'V' : 'H', // Reverse polarization for RX
      }));
    }

    return this.rfFrontEnd_.antenna?.state.rxSignalsIn ?? [];
  }

  /** Works the ports out again at once, so a polarization change shows before the next step */
  update(): void {
    const { device } = this.rfFrontEnd_;
    const { antenna, plant } = this.rfFrontEnd_.deviceInput();
    device.omt.update({
      rxCarriers: antenna?.rxCarriers ?? [],
      txCarriers: device.hpa.outputs,
      txDistortion: device.hpa.distortion,
      antenna: antenna && {
        polarizationDeg: antenna.polarizationDeg,
        isLoopback: antenna.isLoopback,
        isLinearFeed: antenna.isLinearFeed,
        xpdDb: antenna.xpdDb,
      },
      hpaToFeedLossDb: device.cableLossDb('hpaToFeed'),
      preLnaLossDb: plant.preLnaLossDb,
    });
  }

  getAlarms(): string[] {
    return [];
  }

  /**
   * Update the DOM to reflect current state
   */
  protected syncDomWithState_(): void {
    // Static dom
  }
}
