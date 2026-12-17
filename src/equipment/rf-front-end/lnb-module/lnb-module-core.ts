import { amplifierFromDatasheet, compressionDb } from '@app/equipment/rf-front-end/amplifier-models';
import { carrierTransmission, transmissionLossDb } from '@app/equipment/rf-front-end/filter-response';
import { combinePhaseNoiseDbcHz, FreeRunDrift, LO_PHASE_NOISE_DBC_HZ, loErrorHz } from '@app/equipment/rf-front-end/lo-reference';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule, RFFrontEndModuleState } from '@app/equipment/rf-front-end/rf-front-end-module';
import { plantPowers } from '@app/physical/plant-bridge';
import { SignalOrigin } from '@app/signal-origin';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { dB, dBm, Hertz, IfFrequency, IfSignal, MHz, RfFrequency, RfSignal } from '@app/types';
import { dbToLinearPower, linearPowerToDb } from '@app/utils/rftk-db';
import { cascadeNoise, downconvertIfFrequencyHz, downconvertInvertsSpectrum, noiseFigureDbToTemperatureK, thermalNoisePowerW, wattsToDbm } from '@rftk';

/**
 * Physical LO range an LNB model accepts, MHz. Covers C-band (about 5150 to
 * 6080) and every Ku LO (9750, 10600, 10750, 11300, 13100). The LNB has no
 * per-model LO data, so this is the shared bound for the UI and the model.
 */
export const LNB_LO_MIN_MHZ = 4000;
export const LNB_LO_MAX_MHZ = 14500;

/** Clamp a requested LO to the range an LNB can physically tune, MHz */
export function clampLnbLoFrequency(mhz: number): number {
  return Math.max(LNB_LO_MIN_MHZ, Math.min(LNB_LO_MAX_MHZ, mhz));
}

/** L-band IF passband of a block downconverter, Hz */
export const LNB_IF_PASSBAND_LOW_HZ = 950e6;
export const LNB_IF_PASSBAND_HIGH_HZ = 2150e6;
/** Skirt beyond each passband edge: -3 dB this far out, falling as a 3rd-order Butterworth */
const PASSBAND_SKIRT_HZ = 25e6;
const PASSBAND_SKIRT_ORDER = 3;
/** A carrier the passband takes more than this off does not reach the IF at all, dB */
const PASSBAND_DROP_DB = 60;

/**
 * BUC loopback test loop (phase 27, r2-s07-F1). A real loop is a directional
 * coupler on the BUC output into a fixed pad feeding the LNB input; it never
 * puts the BUC's full output into an LNA built for -90 dBm downlinks. 66 dB
 * puts the station's standard drive (modem -7 dBm, BUC 23 dB: +16 dBm) at the
 * LNB's input P1dB at the 60 dB gain S7 runs (-50 dBm), so the procedure's
 * backed-off 20 dB drive sits 3 dB under it (~0.2 dB of compression) and the
 * AGC levels it mid-range.
 */
export const LOOPBACK_COUPLING_DB = 66;

/**
 * Test loop translator (Phase 28 D3, nats-r3-s08-F1). A C-band receive LNB
 * covers about 3.4-4.2 GHz: its input filter and LNA never see a 6 GHz
 * uplink, and nobody retunes the LO to look for one. The station's loop
 * translator mixes the coupled BUC sample down by the satellite's own
 * translation frequency, so the loop carrier lands at the downlink-equivalent
 * RF (uplink - 2225 MHz for standard 6/4 GHz C-band) and the normal LNB LO
 * puts it at the normal receive IF: 6053 MHz -> 3828 MHz RF -> 1422 MHz IF
 * with LO 5250. An LNB state's loopTranslationMHz overrides this default.
 */
export const LOOP_TRANSLATION_HZ = 2225e6;

/**
 * Output P1dB of a C-band PLL LNB, dBm: +10 dBm is the typical datasheet
 * figure (e.g. Norsat 3000-series, NJR2836). Input P1dB = this - gain, so
 * -50 dBm at 60 dB gain. Rapp (s = 2) AM/AM on the LNB's total input.
 */
export const LNB_OUTPUT_P1DB_DBM = 10;
/**
 * Gain ahead of the mixer, dB (phase 51, DEV-NOISE-09). An LNB's gain trim
 * sits after its LNA, so the operator's gain setting moves the IF level, not
 * the noise figure: Friis refers the mixer's noise through this fixed
 * front-end gain, never through the trim. 40 dB is the bottom of the
 * specified conversion-gain range (40-65 dB), the most mixer noise any
 * in-spec LNB shows.
 */
export const LNB_FRONT_END_GAIN_DB = 40;
/** Compression the LNB alarms on, dB */
const LNB_COMPRESSION_ALARM_DB = 0.5;

/**
 * Low Noise Block converter module state
 */
export interface LNBState extends RFFrontEndModuleState {
  noiseFloor: number;
  isPowered: boolean;
  loFrequency: MHz;
  gain: dB; // dB (40-65)
  lnaNoiseFigure: number; // dB (0.3-1.2)
  mixerNoiseFigure: number; // dB (e.g., 6-10)
  noiseTemperature: number; // Kelvin
  noiseTemperatureStabilizationTime: number; // seconds (time for noise temp to stabilize after power-on)
  temperature: number; // °C (physical temperature)
  thermalStabilizationTime: number; // seconds (time for physical temp to stabilize after power-on)
  frequencyError: number; // Hz (LO frequency drift)
  isExtRefLocked: boolean;
  /**
   * Sticky fault that prevents reference lock acquisition.
   * Set to true to simulate a reference lock fault condition.
   * Clears automatically when LNB is power cycled (OFF then ON).
   */
  hasRefLockFault?: boolean;
  /**
   * Direct-sampling mode (SDR front ends): bypasses the mixer so RF passes
   * through at its original frequency, with a wide SDR passband instead of the
   * 950-2150 MHz L-band IF filter. Opt-in: when omitted/false the legacy
   * block-downconversion path is unchanged.
   */
  isDirectSampling?: boolean;
  /**
   * Gain the LNB comes back at after a power cycle, dB (Phase 27 Q6). An LNB
   * whose gain trim is not held in non-volatile memory powers up at its
   * factory default, so an operator who runs it lower has to set it again.
   * Undefined: the set gain survives a power cycle.
   */
  powerOnGain?: dB;
  /**
   * Translation frequency of the station's test loop translator, MHz: the
   * loop carrier reaches the LNB at uplink RF minus this (Phase 28 D3).
   * Undefined: LOOP_TRANSLATION_HZ (2225 MHz, standard C-band 6/4 GHz).
   */
  loopTranslationMHz?: MHz;
}

/** Direct-sampling (SDR) passband limits, modeled on common RTL-SDR tuners */
export const DIRECT_SAMPLING_PASSBAND_LOW_HZ = 24e6;
export const DIRECT_SAMPLING_PASSBAND_HIGH_HZ = 1766e6;

/**
 * LNB Module Core - Business Logic Layer
 * Contains RF physics, signal processing, state management
 * No UI dependencies
 */
export abstract class LNBModuleCore extends RFFrontEndModule<LNBState> {
  // Signals
  postLNASignals: RfSignal[] = [];
  ifSignals: IfSignal[] = [];

  // Thermal stabilization tracking
  private powerOnTimestamp_: number | null = null;
  /** Gain compression at the last update, dB */
  private compressionDb_ = 0;
  private lastRunMs_: number | null = null;
  /**
   * The LO's own oscillator when it is not locked to the station reference:
   * a PLL LNB whose reference is lost free-runs its VCO (±20 ppm start,
   * 5 ppm/√h random walk, ±200 ppm bound: a DRO-class ±1 MHz at C-band).
   */
  private readonly drift_ = new FreeRunDrift(() => Rng.stream('lnb'), 5, 20, 200);

  /**
   * Get default state for LNB module
   */
  static getDefaultState(): LNBState {
    return {
      isPowered: true,
      loFrequency: 6080 as MHz, // MHz
      gain: 0 as dB, // dB
      lnaNoiseFigure: 0.6, // dB
      mixerNoiseFigure: 16.0, // dB
      noiseTemperature: 45, // K
      noiseTemperatureStabilizationTime: 150, // seconds (2.5 minutes - consumer LNB)
      temperature: 25, // °C (ambient start temperature)
      thermalStabilizationTime: 150, // seconds (2.5 minutes - matches noise temp)
      frequencyError: 0, // Hz (LO frequency drift)
      isExtRefLocked: true,
      noiseFloor: -140, // dBm/Hz
    };
  }

  constructor(state: LNBState, rfFrontEnd: RFFrontEndCore, unit: number) {
    super({ ...LNBModuleCore.getDefaultState(), ...state }, rfFrontEnd, 'rf-fe-lnb', unit);

    // An LNB powered when the station is built has been running: it starts
    // warm and stable (19.6). Warm-up runs from an operator power-on.
    this.powerOnTimestamp_ = null;
  }

  /**
   * Update component state and check for faults
   */
  update(): void {
    const now = SimClock.runMs();
    const dtS = this.lastRunMs_ !== null && now >= this.lastRunMs_ ? (now - this.lastRunMs_) / 1000 : 0;
    this.lastRunMs_ = now;

    // Update physical temperature based on power and elapsed time
    this.updateThermalState_();

    // Update noise temperature based on noise figure
    this.updateNoiseTemperature_();

    // Update lock status based on power and reference availability
    this.updateLockStatus_();

    // Update frequency drift based on temperature and lock status
    this.updateFrequencyDrift_(dtS);

    // Check for alarms
    this.checkAlarms_();

    // An unpowered LNB passes nothing: no LNA gain, no mixer, no IF output.
    if (!this.isLivePowered) {
      this.postLNASignals = [];
      this.ifSignals = [];
      return;
    }

    // Calculate post-LNA signals (apply LNA gain, less the compression the
    // total input drives the LNB into; phase 27)
    const inputs = this.rxSignalsIn;
    this.compressionDb_ = this.compressionFor_(inputs);
    this.postLNASignals = inputs.map(
      (sig) =>
        ({
          ...sig,
          power: sig.power + this.state.gain - this.compressionDb_,
          origin: SignalOrigin.LOW_NOISE_AMPLIFIER,
        }) as RfSignal
    );

    // Calculate IF signals after LNB based on LO frequency.
    // Direct sampling (SDR): RF passes through unmixed with a wide tuner
    // passband; legacy path applies the 950-2150 MHz L-band IF filter.
    const passbandLow = this.state.isDirectSampling ? DIRECT_SAMPLING_PASSBAND_LOW_HZ : LNB_IF_PASSBAND_LOW_HZ;
    const passbandHigh = this.state.isDirectSampling ? DIRECT_SAMPLING_PASSBAND_HIGH_HZ : LNB_IF_PASSBAND_HIGH_HZ;
    const loPhaseNoise = this.state.isDirectSampling ? undefined : this.loPhaseNoiseDbcHz;
    const rxIfCableLoss = this.rfFrontEnd_.cableLossDb('rxIf');

    const ifSignals: IfSignal[] = [];

    for (const sig of this.postLNASignals) {
      const ifFreq = this.calculateIfFrequency(sig.frequency);

      // Passband with skirts (Phase 19.6): flat across 950-2150 MHz, rolling
      // off beyond each edge; a carrier pays the overlap integral of the
      // response with its spectrum. One the skirts bury is not there at all.
      const transmission = carrierTransmission(ifFreq, sig.bandwidth, (f) => LNBModuleCore.passbandPower(f, passbandLow, passbandHigh));
      const lossDb = transmissionLossDb(transmission);
      if (lossDb > PASSBAND_DROP_DB) {
        continue;
      }

      ifSignals.push({
        ...sig,
        frequency: ifFreq,
        power: (sig.power - lossDb - rxIfCableLoss) as dBm,
        phaseNoiseDbcHz: combinePhaseNoiseDbcHz(sig.phaseNoiseDbcHz, loPhaseNoise),
        isSpectrumInverted: this.isSpectrumInverted(sig.frequency),
        origin: SignalOrigin.LOW_NOISE_BLOCK,
      } as IfSignal);
    }

    this.ifSignals = ifSignals;
  }

  /** IF passband power response: 1 inside, a Butterworth skirt beyond each edge */
  static passbandPower(f: number, lowHz: number, highHz: number): number {
    const beyond = f < lowHz ? lowHz - f : f > highHz ? f - highHz : 0;
    if (beyond === 0) {
      return 1;
    }

    return 1 / (1 + (beyond / PASSBAND_SKIRT_HZ) ** (2 * PASSBAND_SKIRT_ORDER));
  }

  /** The LO's phase-noise plateau, dBc/Hz: synthesiser on the station reference, or its VCO free-running */
  get loPhaseNoiseDbcHz(): number {
    return this.isLoDisciplined_() ? LO_PHASE_NOISE_DBC_HZ.locked : LO_PHASE_NOISE_DBC_HZ.lnbUnlocked;
  }

  /** True when the LO synthesiser is locked to a warmed-up station reference */
  private isLoDisciplined_(): boolean {
    return this.state.isExtRefLocked && this.isExtRefPresent() && this.rfFrontEnd_.gpsdoModule.get10MhzOutput().isWarmedUp;
  }

  /**
   * Seconds since the LNB was last powered on (Infinity when it has been on
   * since the scenario was built with a zero stabilization time).
   */
  get secondsSincePowerOn(): number {
    if (!this.isLivePowered) return 0;
    if (this.powerOnTimestamp_ === null) return Number.POSITIVE_INFINITY;

    return Math.max(0, (SimClock.runMs() - this.powerOnTimestamp_) / 1000);
  }

  /**
   * Thermally stable: powered for at least its thermal stabilization time,
   * with the noise temperature settled (Phase 19.6: `lnb-thermally-stable`
   * used to pass at power-on, because 25 °C was inside its window).
   */
  isThermallyStable(): boolean {
    if (!this.isLivePowered) return false;
    const settleS = Math.max(this.state.thermalStabilizationTime, this.state.noiseTemperatureStabilizationTime);

    return this.secondsSincePowerOn >= settleS;
  }

  get rxSignalsIn(): RfSignal[] {
    const omtSignals = this.rfFrontEnd_.omtModule.rxSignalsOut;
    // Loopback reaches the LNB through the test-loop coupler (not at full BUC
    // output) and the loop translator (at the downlink-equivalent RF, not the
    // 6 GHz uplink a C-band LNB cannot receive)
    const translationHz = this.loopTranslationHz;
    const bucLoopback = this.rfFrontEnd_.bucModule.state.isLoopback
      ? this.rfFrontEnd_.bucModule.outputSignals.map((sig) => ({
          ...sig,
          frequency: (sig.frequency - translationHz) as RfFrequency,
          power: (sig.power - LOOPBACK_COUPLING_DB) as dBm,
        }))
      : [];

    return [...omtSignals, ...bucLoopback];
  }

  /** The loop translator's translation frequency, Hz (state override or LOOP_TRANSLATION_HZ) */
  get loopTranslationHz(): number {
    const overrideMHz = this.state.loopTranslationMHz;

    return overrideMHz !== undefined && overrideMHz > 0 ? overrideMHz * 1e6 : LOOP_TRANSLATION_HZ;
  }

  /** Gain compression from the last update, dB (0 when linear) */
  get compressionDb(): number {
    return this.compressionDb_;
  }

  /**
   * Gain compression the total input drives the LNB into, dB (Rapp, output
   * P1dB LNB_OUTPUT_P1DB_DBM). Every carrier pays it: a compressed LNB turns
   * down the whole band, the downlink with the loop carrier. Direct sampling
   * (an SDR front end) has no LNB amplifier to model.
   */
  private compressionFor_(inputs: RfSignal[]): number {
    if (this.state.isDirectSampling || inputs.length === 0) {
      return 0;
    }
    const totalMw = inputs.reduce((sum, sig) => sum + dbToLinearPower(sig.power as number), 0);
    if (!(totalMw > 0)) {
      return 0;
    }
    const totalDbm = linearPowerToDb(totalMw);
    // Far under P1dB: linear (skip the model on every normal frame)
    if (totalDbm + this.state.gain < LNB_OUTPUT_P1DB_DBM - 20) {
      return 0;
    }

    return Math.max(0, compressionDb(amplifierFromDatasheet('rapp', this.state.gain, LNB_OUTPUT_P1DB_DBM), totalDbm));
  }

  /**
   * Calculate noise temperature from noise figure
   * T_noise = T_0 * (F - 1), where T_0 = 290K
   *
   * Includes thermal stabilization: noise temperature starts higher when
   * first powered on and gradually decreases to nominal value as components
   * warm up to steady-state operating temperature.
   *
   * Also applies exponential smoothing so parameter changes (like gain)
   * cause gradual noise temperature transitions rather than instant jumps.
   */
  private updateNoiseTemperature_(): void {
    if (!this.isLivePowered) {
      this.state.noiseTemperature = 290; // Ambient temperature when off
      return;
    }

    // Friis formula for cascaded stages: the gain trim comes after the front end and does not enter it
    const nominalNoiseTemp = this.nominalNoiseTemperatureK_();

    // Calculate target temperature (accounting for power-on warmup)
    let targetNoiseTemp = nominalNoiseTemp;

    if (this.powerOnTimestamp_ !== null) {
      const timeElapsedMs = SimClock.runMs() - this.powerOnTimestamp_;
      const timeElapsedSec = timeElapsedMs / 1000;
      const stabilizationTime = this.state.noiseTemperatureStabilizationTime;

      if (timeElapsedSec < stabilizationTime) {
        // Components still warming up - use exponential decay
        // Time constant = stabilizationTime / 3 (so ~95% stabilized after stabilizationTime)
        const timeConstant = stabilizationTime / 3;
        const stabilizationFactor = Math.exp(-timeElapsedSec / timeConstant);

        // Start at 2x nominal (cold components have worse noise performance)
        const initialNoiseTemp = nominalNoiseTemp * 2;

        // Target is between initial and nominal based on warmup progress
        targetNoiseTemp = nominalNoiseTemp + (initialNoiseTemp - nominalNoiseTemp) * stabilizationFactor;
      }
    }

    // Apply exponential smoothing so changes are gradual (not instant)
    // Use faster smoothing for large changes (like gain adjustments)
    // and slower smoothing for small changes (thermal drift)
    const tempDelta = Math.abs(targetNoiseTemp - this.state.noiseTemperature);
    // Fast response (0.1) for large changes, slow (0.005) for small changes
    const smoothingFactor = tempDelta > 100 ? 0.1 : 0.005;
    this.state.noiseTemperature += (targetNoiseTemp - this.state.noiseTemperature) * smoothingFactor;
  }

  /**
   * Nominal (stabilized) noise temperature of LNA + mixer by Friis, K, referred to the LNA input. rftk throws on a
   * negative or non-finite noise figure, which the old arithmetic turned into a number or NaN; those inputs keep it.
   */
  private nominalNoiseTemperatureK_(): number {
    const { lnaNoiseFigure, mixerNoiseFigure } = this.state;
    if (Number.isFinite(lnaNoiseFigure) && lnaNoiseFigure >= 0 && Number.isFinite(mixerNoiseFigure) && mixerNoiseFigure >= 0) {
      return cascadeNoise([
        { gainDb: LNB_FRONT_END_GAIN_DB, noiseTemperatureK: noiseFigureDbToTemperatureK(lnaNoiseFigure) },
        { gainDb: 0, noiseTemperatureK: noiseFigureDbToTemperatureK(mixerNoiseFigure) },
      ]).noiseTemperatureK;
    }
    const nfTotal = 10 ** (lnaNoiseFigure / 10) + (10 ** (mixerNoiseFigure / 10) - 1) / 10 ** (LNB_FRONT_END_GAIN_DB / 10);

    return 290 * (nfTotal - 1);
  }

  /**
   * Update physical temperature based on power state and elapsed time
   * Physical temperature affects oscillator stability and frequency drift
   */
  updateThermalState_(): void {
    const ambientTemp = 25; // °C (room temperature)
    const operatingTemp = 50; // °C (typical LNB operating temperature)

    if (!this.isLivePowered) {
      // When powered off, temperature decays to ambient
      this.state.temperature = ambientTemp;
      return;
    }

    if (this.powerOnTimestamp_ === null) {
      // No power-on tracking (shouldn't happen, but fallback)
      this.state.temperature = operatingTemp;
      return;
    }

    const timeElapsedMs = SimClock.runMs() - this.powerOnTimestamp_;
    const timeElapsedSec = timeElapsedMs / 1000;
    const stabilizationTime = this.state.thermalStabilizationTime;

    if (timeElapsedSec < stabilizationTime) {
      // Components still warming up - use exponential rise
      // Time constant = stabilizationTime / 3 (so ~95% stabilized after stabilizationTime)
      const timeConstant = stabilizationTime / 3;
      const heatingFactor = 1 - Math.exp(-timeElapsedSec / timeConstant);

      // Exponentially rise from ambient to operating temperature
      this.state.temperature = ambientTemp + (operatingTemp - ambientTemp) * heatingFactor;
    } else {
      // Fully stabilized
      this.state.temperature = operatingTemp;
    }
  }

  /**
   * Update frequency drift based on temperature and lock status
   * LNB oscillators drift when not locked to external reference or still warming up
   */
  updateFrequencyDrift_(dtS = 0): void {
    const loFrequencyHz = this.state.loFrequency * 1e6;

    // Locked to a warmed-up station reference: the LO carries the GPSDO's
    // fractional error (Phase 19.6 reference chain)
    if (this.isLoDisciplined_()) {
      this.drift_.stop();
      this.state.frequencyError = loErrorHz(loFrequencyHz, this.rfFrontEnd_.gpsdoModule.fractionalFrequencyError());
      return;
    }

    // Free-running: the oscillator's seeded random walk on run time, plus its
    // temperature coefficient while it is away from its 50 °C operating point
    // (0.5 ppm/°C, cold reads low)
    this.drift_.start();
    this.drift_.step(dtS);
    const tempDriftPpm = (this.state.temperature - 50) * 0.5;

    this.state.frequencyError = loErrorHz(loFrequencyHz, (this.drift_.ppm + tempDriftPpm) / 1e6);
  }

  /**
   * The LNB's own noise k·T_rx·B in `bandwidthHz`, dBm, referred to its input (rftk `thermalNoisePowerW`).
   * T_rx is the receiver noise temperature only (with warm-up), not the system temperature: the
   * antenna's sky, ground and feed noise are added by the signal path (`SignalPathManager.getNoiseFloorAt`).
   */
  getNoiseFloor(bandwidthHz: Hertz): number {
    return wattsToDbm(thermalNoisePowerW({ temperatureK: this.state.noiseTemperature, bandwidthHz }));
  }

  /**
   * Update lock status based on power and external reference
   * Checks for sticky fault condition before allowing lock acquisition
   */
  private updateLockStatus_(): void {
    // If sticky fault is active, force unlock and prevent lock acquisition
    if (this.state.hasRefLockFault) {
      this.state.isExtRefLocked = false;
      return;
    }

    // Normal lock status update via base class
    this.updateLockStatus();
  }

  /**
   * Check for alarm conditions
   */
  private checkAlarms_(): void {
    // Alarms are retrieved via getAlarms() method
  }

  /**
   * Sync state from external source
   */
  sync(state: Partial<LNBState>): void {
    super.sync(state);
  }

  /**
   * Check if module has alarms
   */
  getAlarms(): string[] {
    const alarms: string[] = [];

    if (!this.isLivePowered) {
      return alarms; // No module alarms when powered off (the station raises "LNB powered off")
    }

    const extRefPresent = this.isExtRefPresent();

    // Lock alarm
    if (this.isLivePowered && !this.state.isExtRefLocked && extRefPresent) {
      alarms.push('LNB not locked to reference');
    }

    // High noise temperature alarm. AlarmService moves the number into the
    // detail under the fixed label "LNB noise temperature high", refreshed
    // every poll, so it no longer reads stale against the LNB panel
    // (nats-r4-s16-F3) and the Ops Log line carries it (Phase 32 D7, nats-r7-s12-F2)
    if (this.state.noiseTemperature > 100) {
      alarms.push(`LNB noise temperature high (${this.state.noiseTemperature.toFixed(0)} K)`);
    }

    // High noise figure alarm
    if (this.state.lnaNoiseFigure > 1.0) {
      alarms.push(`LNB noise figure degraded (${this.state.lnaNoiseFigure.toFixed(2)} dB)`);
    }

    // Input overload: the LNB is past linear (a loop driven too hard, a strong interferer)
    if (this.compressionDb_ >= LNB_COMPRESSION_ALARM_DB) {
      alarms.push(`LNB input overload (${this.compressionDb_.toFixed(1)} dB) - gain compression`);
    }

    return alarms;
  }

  /**
   * Calculate downconverted IF frequency
   * @param rfFrequency RF input frequency in Hz
   * @returns IF output frequency in Hz
   */
  calculateIfFrequency(rfFrequency: RfFrequency): IfFrequency {
    // Direct sampling (SDR): no mixer, RF frequency passes through unchanged
    if (this.state.isDirectSampling) {
      return rfFrequency as number as IfFrequency;
    }

    // The mixer's difference product is |RF - LO| whichever side of the LO the carrier is on (phase 51
    // AMP-LNB-01; the sign used to come from an authored injection label, and a mismatch made the IF negative
    // and dropped the carrier). Which side is set by the LO against RF, and the image on the other side is
    // removed before the mixer by the feed's receive band (AntennaCore keeps only carriers in its RX band).
    const loHz = this.effectiveLoHz_();
    if (!(rfFrequency > 0 && loHz > 0)) {
      return Math.abs(rfFrequency - loHz) as IfFrequency; // outside rftk's domain (a 0 Hz carrier or LO): the plain difference
    }

    return downconvertIfFrequencyHz({ rfHz: rfFrequency, loHz }) as IfFrequency;
  }

  /**
   * High-side injection (LO above RF) inverts the spectrum: the IF falls as RF rises. Demodulators detect it
   * (DVB-S2 receivers resolve spectral inversion in acquisition), so it costs no lock; it is carried on the IF
   * signal so displays and frequency arithmetic can account for it. Direct sampling never inverts.
   */
  isSpectrumInverted(rfFrequency: RfFrequency): boolean {
    const loHz = this.effectiveLoHz_();
    if (this.state.isDirectSampling || !(rfFrequency > 0 && loHz > 0)) {
      return false;
    }

    return downconvertInvertsSpectrum({ rfHz: rfFrequency, loHz });
  }

  /** LO with its frequency error (the reference's when locked), Hz */
  private effectiveLoHz_(): number {
    return this.state.loFrequency * 1e6 + this.state.frequencyError;
  }

  /**
   * Get total gain through LNB
   * @returns Gain in dB
   */
  getTotalGain(): number {
    if (!this.isLivePowered) {
      return -100; // Effectively off
    }
    return this.state.gain;
  }

  /**
   * Get output power for given input power
   * @param inputPowerDbm Input RF power in dBm
   * @returns Output IF power in dBm
   */
  getOutputPower(inputPowerDbm: number): number {
    if (!this.isLivePowered) {
      return -120; // Effectively off
    }
    return inputPowerDbm + this.state.gain;
  }

  /** The operator's power switch AND the physical plant's supply (read time only; the switch state is never rewritten) */
  get isLivePowered(): boolean {
    return this.state.isPowered && plantPowers('lnb');
  }

  // Public handlers for UI layer
  public handlePowerToggle(isPowered?: boolean): void {
    const wasPowered = this.state.isPowered;

    if (isPowered !== undefined) {
      this.state.isPowered = isPowered;
    } else {
      this.state.isPowered = !this.state.isPowered;
    }

    // Track power-on time for noise temperature stabilization
    if (this.state.isPowered) {
      this.powerOnTimestamp_ = SimClock.runMs();

      // Clear sticky fault on power-on (simulates power cycle clearing transient faults)
      if (!wasPowered && this.state.hasRefLockFault) {
        this.state.hasRefLockFault = false;
      }

      // A gain trim without non-volatile memory powers up at factory default
      if (!wasPowered && this.state.powerOnGain !== undefined) {
        this.state.gain = this.state.powerOnGain;
      }
    } else {
      this.powerOnTimestamp_ = null;
    }

    // RX restored before TX reads back from the log (nats-r4-s12-F2)
    if (this.state.isPowered !== wasPowered) {
      this.logOperatorAction_(this.state.isPowered ? 'LNB Power ON' : 'LNB Power OFF');
    }
  }

  public handleGainChange(gain: number): void {
    this.state.gain = gain as dB;
  }

  public handleLoFrequencyChange(frequency: number): void {
    this.state.loFrequency = frequency as MHz;
  }
}
