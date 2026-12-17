import { HelpButton } from '@app/components/help-btn/help-btn';
import { html } from '@app/engine/utils/development/formatter';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import { Logger } from '@app/logging/logger';
import { plantPreLnaLossDb } from '@app/physical/plant-bridge';
import { SignalOrigin } from '@app/signal-origin';
import { Rng } from '@app/simulation/rng';
import type { dBi, dBm, RfSignal } from '@app/types';
import { dB } from '@app/types';
import { dbToLinearPower, linearPowerToDb } from '@app/utils/rftk-db';
import { dbToPowerRatio, linearPolarizationLossWithXpdDb } from '@rftk';

/** Seeded draws for this module (see simulation/rng.ts). */
const random = (): number => Rng.stream('omt').next();

/**
 * Polarization types for OMT/Duplexer
 */
export type PolarizationType = null | 'H' | 'V' | 'LHCP' | 'RHCP';

/**
 * OMT/Duplexer module state
 */
export interface OMTState {
  isPowered: boolean;
  insertionLoss: dB; // part of state to make it easier to insert faults
  txPolarization: PolarizationType;
  rxPolarization: PolarizationType;
  crossPolIsolation: number; // dB (typical 25-35)
  isFaulted: boolean; // true if isolation < 20 dB
  effectiveTxPol: PolarizationType; // Effective TX polarization based on skew
  effectiveRxPol: PolarizationType; // Effective RX polarization based on skew
}

export class OMTModule extends RFFrontEndModule<OMTState> {
  // Signals
  rxSignalsOut: RfSignal[] = [];
  txSignalsOut: RfSignal[] = [];
  /** The HPA's IM3 products / regrowth after the OMT (TX analyzer only) */
  txDistortionOut: RfSignal[] = [];

  /**
   * The unit's own insertion loss as built (the configured value), dB. On
   * receive it is part of the antenna's feed loss: the anchor datasheets quote
   * gain at the feed flange, after the OMT, so only a fault that raises
   * `insertionLoss` above this costs the carriers (and adds its noise). On
   * transmit the whole loss is charged (Phase 19.6, DEV-RF-05).
   */
  readonly nominalInsertionLossDb: number;

  /**
   * Get default state for OMT module
   */
  static getDefaultState(): OMTState {
    return {
      isPowered: true,
      txPolarization: 'H',
      rxPolarization: 'V',
      effectiveTxPol: 'H',
      effectiveRxPol: 'V',
      crossPolIsolation: 28.5 as dB,
      isFaulted: false,
      insertionLoss: 0.5 as dB,
    };
  }

  /**
   * This unit's port-to-port cross-pol isolation, dB: the authored spec plus a
   * per-unit build scatter of 0-5 dB drawn once at construction (phase 19.4;
   * it used to be re-drawn every frame, DEV-RF-05). Fault injection lowers
   * `state.crossPolIsolation` below it.
   */
  private readonly unitIsolationDb_: number;

  constructor(state: OMTState, rfFrontEnd: RFFrontEndCore, unit: number = 1) {
    super(state, rfFrontEnd, 'rf-fe-omt-pol', unit);
    this.unitIsolationDb_ = (state.crossPolIsolation ?? 28.5) + random() * 5;
    this.state.crossPolIsolation = this.unitIsolationDb_;
    this.nominalInsertionLossDb = state.insertionLoss ?? 0.5;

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

  /**
   * Update component state and check for faults
   */
  update(): void {
    // Calculate effective polarization based on antenna skew FIRST
    // (cross-pol isolation check depends on effective polarization)
    this.updateEffectivePolarization_(this.rfFrontEnd_.antenna?.state.polarization ?? null);

    this.updateCrossPolIsolation_();

    // Circular-feed mode (rxPolarization LHCP/RHCP, Campaign 3+): the OMT is a
    // pass-through — handedness discrimination is modeled once, at the antenna
    // feed (circularHandedness), so applying isolation here would double-count.
    const isCircularMode = this.state.rxPolarization === 'LHCP' || this.state.rxPolarization === 'RHCP';

    const excessRxLoss = this.excessRxInsertionLossDb;
    const angleCoupled = !isCircularMode && this.isLinearFeed_();
    this.rxSignalsOut = this.rxSignalsIn.map((sig) => {
      if (angleCoupled && (sig.polarization === 'H' || sig.polarization === 'V')) {
        // Linear carrier: all the polarization discrimination is here, from
        // the carrier's angle and the receive port's angle (the antenna
        // charges none), so nothing is counted twice
        const coupling = this.rxLinearCoupling(sig);
        const power = sig.power + linearPowerToDb(coupling) - excessRxLoss;
        // Past the point where the other port takes more power than this one
        const mostlyCross = coupling < 0.5;
        return mostlyCross ? { ...sig, power: power as dBm, isDegraded: true, origin: SignalOrigin.OMT_RX } : { ...sig, power: power as dBm };
      }
      if (!isCircularMode && sig.polarization !== this.state.effectiveRxPol) {
        // Apply cross-pol isolation loss
        const isolatedPower = sig.power - this.state.crossPolIsolation - excessRxLoss;
        return {
          ...sig,
          power: isolatedPower as dBm,
          isDegraded: true,
          origin: SignalOrigin.OMT_RX,
        };
      }

      return excessRxLoss > 0 ? { ...sig, power: (sig.power - excessRxLoss) as dBm } : sig;
    });

    // Set TX signal polarization based on OMT setting, and charge the
    // insertion loss (and the HPA-to-feed waveguide) on the way out. Any
    // changes to the TX signals' polarization by the antenna module will
    // happen inside the antenna module itself
    const txLoss = this.state.insertionLoss + this.rfFrontEnd_.cableLossDb('hpaToFeed');
    const toFeed = (sig: RfSignal): RfSignal => ({
      ...sig,
      power: (sig.power - txLoss) as dBm,
      polarization: this.state.txPolarization,
      origin: SignalOrigin.OMT_TX,
    });
    this.txSignalsOut = this.txSignalsIn.map(toFeed);
    this.txDistortionOut = this.rfFrontEnd_.hpaModule.distortionSignals.map(toFeed);
  }

  private isLinearFeed_(): boolean {
    return (this.rfFrontEnd_.antenna?.config?.polType ?? 'linear') === 'linear';
  }

  /** Feed angle (antenna polarization), deg; 0 with no antenna */
  private feedAngleDeg_(): number {
    return this.rfFrontEnd_.antenna?.state.polarization ?? 0;
  }

  /**
   * Port angles relative to the feed angle: the H port is at the feed angle
   * and the V port 90 deg from it. The switch (txPolarization 'V', the
   * reverse setting) puts transmit on the V port and receive on the H port;
   * otherwise transmit is on H and receive on V. This is the mapping the
   * effective-polarization labels already followed.
   */
  get txPortOffsetDeg(): number {
    return this.state.txPolarization === 'V' ? 90 : 0;
  }

  get rxPortOffsetDeg(): number {
    return this.state.txPolarization === 'V' ? 0 : 90;
  }

  /**
   * Fraction of a linear carrier's power that reaches the receive port:
   * cos^2(psi - theta) + L sin^2(psi - theta), with psi the carrier's
   * polarization angle (its rotation, plus 90 deg for a V carrier; a carrier
   * with no rotation is taken as aligned to the feed), theta the receive port
   * angle, and L the linear leakage floor 10^(-XPD/10) + 10^(-isolation/10).
   * Malus's law with cross-polar leakage (Maral and Bousquet, Satellite
   * Communications Systems, polarization mismatch). The antenna XPD default
   * is 30 dB, as in the antenna's own default.
   */
  rxLinearCoupling(sig: { polarization: RfSignal['polarization']; rotation?: number }): number {
    const feed = this.feedAngleDeg_();
    const psi = (sig.rotation ?? feed) + (sig.polarization === 'V' ? 90 : 0);
    const theta = feed + this.rxPortOffsetDeg;
    const xpd = this.rfFrontEnd_.antenna?.config?.xpd_dB ?? 30;
    const leak = dbToLinearPower(-xpd) + dbToLinearPower(-this.state.crossPolIsolation);
    // rftk takes one XPD: fold the antenna and OMT leakage into an effective XPD. It throws on a negative XPD
    // (leakage above 1) or a non-finite angle, so those keep the direct sum.
    const xpdEffDb = -linearPowerToDb(leak);
    if (Number.isFinite(psi - theta) && Number.isFinite(xpdEffDb) && xpdEffDb >= 0) {
      return dbToPowerRatio(-linearPolarizationLossWithXpdDb({ skewDeg: psi - theta, xpdDb: xpdEffDb }));
    }
    const d = ((psi - theta) * Math.PI) / 180;
    return Math.cos(d) ** 2 + leak * Math.sin(d) ** 2;
  }

  /**
   * Receive loss above the unit's nominal (a fault), dB; 0 when healthy. Plus the
   * physical plant's loss ahead of the LNA (feed connector faults, Phase 38.1):
   * one passive ahead of the LNA, so both the carriers and (via
   * SignalPathManager.antennaNoiseAtLnaK, which reads this) the antenna noise see it.
   */
  get excessRxInsertionLossDb(): number {
    return Math.max(0, this.state.insertionLoss - this.nominalInsertionLossDb) + plantPreLnaLossDb(this.rfFrontEnd_.groundStationId);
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

    const rxSignals = this.rfFrontEnd_.antenna?.state.rxSignalsIn.map((sig) => ({
      ...sig,
      // Add small loss through OMT to the gain calculation
      gainInPath: (sig.gainInPath - 0.5) as dBi,
    }));

    return rxSignals ?? [];
  }

  private updateCrossPolIsolation_(): void {
    if (!this.rfFrontEnd_.antenna) {
      Logger.warn('OMTModule', 'Cannot update cross-pol isolation - antenna module not found');
      this.state.isFaulted = true;
      return;
    }

    // The unit's isolation is a hardware constant (set at construction); a
    // fault written into the state is what lowers it
    this.state.crossPolIsolation = Math.min(this.state.crossPolIsolation, this.unitIsolationDb_);

    // Update fault status
    this.state.isFaulted = this.state.crossPolIsolation < 20;
  }

  /**
   * Calculate effective polarization based on antenna skew and OMT reversal
   * If OMT is set to reverse (txPolarization = 'V'), effective polarization is opposite of what skew would normally do.
   * H if |θ| < 15°, V if |θ−90°| < 15°, but reversed if OMT is toggled.
   * @param skew Antenna skew in degrees
   */
  private updateEffectivePolarization_(skew: number | null): void {
    // Circular-feed mode: effective polarization is the configured handedness;
    // the linear skew logic below does not apply. Opt-in — legacy configs are
    // always H/V so this branch never runs for existing campaigns.
    if (this.state.rxPolarization === 'LHCP' || this.state.rxPolarization === 'RHCP') {
      this.state.effectiveTxPol = this.state.txPolarization;
      this.state.effectiveRxPol = this.state.rxPolarization;
      return;
    }

    if (skew === null) {
      this.state.effectiveTxPol = null;
      this.state.effectiveRxPol = null;
      return;
    }

    // Normalize skew to 0-180 range
    const normalizedSkew = ((skew % 180) + 180) % 180;

    // Determine if OMT is set to reverse (toggle switch is vertical)
    const isReversed = this.state.txPolarization === 'V';

    let baseTxPol: PolarizationType;
    let baseRxPol: PolarizationType;

    if (Math.abs(normalizedSkew) < 15 || Math.abs(normalizedSkew - 180) < 15) {
      baseTxPol = 'H';
      baseRxPol = 'V';
    } else if (Math.abs(normalizedSkew - 90) < 15) {
      baseTxPol = 'V';
      baseRxPol = 'H';
    } else {
      baseTxPol = this.state.txPolarization;
      baseRxPol = this.state.rxPolarization;
    }

    const reverseTxPol = baseTxPol === 'H' ? 'V' : 'H';
    const reverseRxPol = baseRxPol === 'H' ? 'V' : 'H';

    // If reversed, swap the base polarizations
    const newEffectiveTxPol = isReversed ? reverseTxPol : baseTxPol;
    const newEffectiveRxPol = isReversed ? reverseRxPol : baseRxPol;

    const txChanged = this.state.effectiveTxPol !== newEffectiveTxPol;
    const rxChanged = this.state.effectiveRxPol !== newEffectiveRxPol;

    this.state.effectiveTxPol = newEffectiveTxPol;
    this.state.effectiveRxPol = newEffectiveRxPol;

    if (txChanged || rxChanged) {
      this.syncDomWithState_();
    }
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
