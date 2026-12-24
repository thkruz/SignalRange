import type { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { RFFrontEndModule } from '@app/equipment/rf-front-end/rf-front-end-module';
import type { dBm, dBW, RfSignal } from '@app/types';
import { type AmplifierModel, Hpa, type HpaCondition, type HpaState } from '@klgs/equipment';
import { type HpaProtectionEvent, protectionLogText } from './hpa-protection';
import { formatWarmupTime, type HpaOperatingState } from './hpa-warmup';

export type HPAState = HpaState;

/** 1 W is 30 dBm */
const DBM_PER_DBW = 30;

/** Keeps a drive set exactly on the limit from raising the alarm */
const INPUT_LIMIT_MARGIN_DB = 0.05;

/** High power amplifier. The klgs Hpa does gain, compression, distortion, ALC and heating. */
export abstract class HPAModuleCore extends RFFrontEndModule<HPAState> {
  /** Knob travel */
  protected readonly minBackOffDb_ = 0;
  protected readonly maxBackOffDb_ = 30;

  static getDefaultState(): HPAState {
    return Hpa.defaultState();
  }

  constructor(state: HPAState, rfFrontEnd: RFFrontEndCore, unit: number) {
    super(state, rfFrontEnd, 'rf-fe-hpa', unit);
  }

  protected get device_(): Hpa {
    return this.rfFrontEnd_.device.hpa;
  }

  get outputSignals(): RfSignal[] {
    return this.device_.outputs as RfSignal[];
  }

  /** Intermodulation products and regrowth shoulders */
  get distortionSignals(): RfSignal[] {
    return this.device_.distortion as RfSignal[];
  }

  get model(): AmplifierModel {
    return this.device_.model;
  }

  get p1db(): dBm {
    return this.device_.p1db;
  }

  get psatDbm(): dBm {
    return this.device_.psatDbm;
  }

  get attenuatorRangeDb(): number {
    return this.state.attenuatorRangeDb ?? 40;
  }

  get isAlcEnabled(): boolean {
    return this.state.isAlcEnabled !== false;
  }

  equilibriumTemperatureC(): number {
    return this.device_.equilibriumTemperatureC();
  }

  getAlarms(): string[] {
    const alarms = this.device_
      .conditions()
      .map(alarmText)
      .filter((text) => text !== null);
    const limitDbm = this.rfFrontEnd_.hpaInputLimitDbm;
    const trip = this.rfFrontEnd_.protectedHpa?.protection.trip;
    if (trip) alarms.push(`HPA high power trip (${trip.levelDbm.toFixed(1)} dBm) - output latched off`);
    if (this.isInputOverdriven) {
      alarms.push(`HPA input overdrive (${this.state.inputPower?.toFixed(1)} dBm, limit ${limitDbm?.toFixed(1)} dBm)`);
    }
    if (this.isOverStationLimit) {
      alarms.push(`HPA output over station limit (${this.state.outputPower.toFixed(1)} dBm, limit ${this.rfFrontEnd_.hpaOutputLimitDbm?.toFixed(1)} dBm)`);
    }

    return alarms;
  }

  /** More drive at the input connector than it is rated for, whether or not the output is enabled */
  get isInputOverdriven(): boolean {
    const limitDbm = this.rfFrontEnd_.hpaInputLimitDbm;
    const { isPowered, inputPower } = this.state;

    return isPowered && limitDbm !== null && inputPower !== undefined && inputPower > limitDbm + INPUT_LIMIT_MARGIN_DB;
  }

  /** False where the station sets neither an output limit nor a trip */
  get isProtected(): boolean {
    return this.rfFrontEnd_.protectedHpa !== null;
  }

  /** Level control holds the output at the station limit because the back-off asks for more */
  get isLimiting(): boolean {
    return this.rfFrontEnd_.protectedHpa?.isLimiting === true;
  }

  /** The high power trip has switched the output off and waits for a reset */
  get isTripped(): boolean {
    return this.rfFrontEnd_.protectedHpa?.isTripped === true;
  }

  /** Why a tripped amplifier does not enable, or null */
  get tripBlockReason(): string | null {
    return this.isTripped ? 'high power trip is latched, reset it first' : null;
  }

  /** Output level and cause of the latched trip, or null */
  get tripText(): string | null {
    const trip = this.rfFrontEnd_.protectedHpa?.protection.trip;

    return trip ? `${trip.levelDbm.toFixed(1)} dBm. Cause: ${trip.cause}` : null;
  }

  handleProtectionEvent(event: HpaProtectionEvent): void {
    this.logOperatorAction_(protectionLogText(event));
  }

  /** Clears a latched trip. The output stays off until it is enabled again. Returns why it was refused, or null. */
  handleTripReset(): string | null {
    const hpa = this.rfFrontEnd_.protectedHpa;
    if (!hpa?.isTripped) return null;

    const reason = this.getControlBlockReason() ?? hpa.getResetBlockReason();
    if (!reason) hpa.resetTrip();
    this.logOperatorAction_(reason ? `HPA high power trip reset refused: ${reason}` : 'HPA high power trip reset. Output stays off until enabled');

    return reason;
  }

  /** More output than the station limit: level control is off, failed or out of range. The trip acts further up. */
  get isOverStationLimit(): boolean {
    const limitDbm = this.rfFrontEnd_.hpaOutputLimitDbm;
    const { isPowered, isHpaEnabled, outputPower } = this.state;

    return isPowered && isHpaEnabled && limitDbm !== null && outputPower > limitDbm + INPUT_LIMIT_MARGIN_DB;
  }

  get isLocal(): boolean {
    return this.rfFrontEnd_.isHpaLocal;
  }

  /** The Local and Remote buttons at the rack. The amplifier keeps running as it was. */
  handleControlPlaceChange(isLocal: boolean): void {
    if (this.isLocal === isLocal) return;

    this.rfFrontEnd_.isHpaLocal = isLocal;
    this.logOperatorAction_(`HPA control set to ${isLocal ? 'LOCAL' : 'REMOTE'} at the rack`);
  }

  /**
   * Why a console command is refused, or null when the console has control. Real amplifiers accept remote commands
   * that change their operating state only in REMOTE (CPI T04CO manual, section 5.1).
   */
  getControlBlockReason(): string | null {
    return this.isLocal ? 'HPA is in Local at the rack' : null;
  }

  /** The HPA has no supply of its own: it stays off while the BUC is off */
  handlePowerToggle(isEnabled: boolean, callback: (state: HPAState) => void): void {
    if (this.isLocal) {
      callback(this.state);
      return;
    }

    const action = this.device_.setPower(isEnabled && this.rfFrontEnd_.device.buc.state.isPowered);
    if (action) this.logOperatorAction_(action.code === 'hpa.power-on' ? 'HPA Power ON' : 'HPA Power OFF');
    this.rfFrontEnd_.followHpaPower();
    callback(this.state);
  }

  handleBackOffChange(backOff: number): void {
    if (this.isLocal) return;

    const action = this.device_.setBackOff(backOff);
    if (action?.code === 'hpa.back-off-set') {
      this.logOperatorAction_(
        `HPA back-off set to ${RFFrontEndModule.formatLevel_(action.backOffDb, 'dB')} (was ${RFFrontEndModule.formatLevel_(action.previousBackOffDb, 'dB')})`
      );
    }
  }

  handleAlcToggle(isEnabled: boolean): void {
    if (!this.isLocal) this.device_.setAlcEnabled(isEnabled);
  }

  /** Why the output cannot be enabled, or null when it can */
  getEnableBlockReason(): string | null {
    return this.getControlBlockReason() ?? this.tripBlockReason ?? (this.state.isPowered ? null : 'HPA power is off');
  }

  /** While the amplifier warms up this asks for output, or takes the request back; the output itself waits. */
  handleHpaToggle(): void {
    if (this.isLocal) return;
    if (this.isWarming) this.setEnableRequested(!this.isEnableRequested && !this.tripBlockReason);
    else this.device_.toggleOutput();
  }

  /** Warm-up left, ms. 0 when warm, off, or without a warm-up. */
  get warmupRemainingMs(): number {
    return this.state.isPowered ? this.rfFrontEnd_.hpaWarmupRemainingMs : 0;
  }

  get hasWarmup(): boolean {
    return Boolean(this.rfFrontEnd_.hpaWarmup);
  }

  get isWarming(): boolean {
    return this.warmupRemainingMs > 0;
  }

  /** Output was asked for during the warm-up and comes on at its end */
  get isEnableRequested(): boolean {
    return this.rfFrontEnd_.hpaWarmup?.isEnableRequested === true;
  }

  setEnableRequested(isRequested: boolean): void {
    const warmup = this.rfFrontEnd_.hpaWarmup;
    if (warmup) warmup.isEnableRequested = isRequested;
  }

  get operatingState(): HpaOperatingState {
    if (!this.state.isPowered) return 'off';
    if (this.isWarming) return 'warming';

    return this.state.isHpaEnabled ? 'transmit' : 'standby';
  }

  /** Why the amplifier could not go on air now, or null when it is ready or already on */
  getNotReadyReason(): string | null {
    if (!this.state.isPowered) return 'HPA power is off';
    if (this.tripBlockReason) return this.tripBlockReason;
    if (this.isWarming) return `HPA is warming up, ${formatWarmupTime(this.warmupRemainingMs)} left`;

    return this.state.isHpaEnabled ? null : this.getControlBlockReason();
  }

  /** Holds the output off while warming and brings a remembered request on air at the end. Called before each step. */
  applyWarmup(): void {
    if (!this.state.isPowered) return;
    if (this.isWarming) {
      if (this.state.isHpaEnabled) {
        // Power came back with the output still enabled: the amplifier returns to that state once it is warm
        this.device_.toggleOutput();
        this.setEnableRequested(true);
      }
    } else if (this.isEnableRequested) {
      this.setEnableRequested(false);
      if (this.tripBlockReason) return;
      if (!this.state.isHpaEnabled) this.device_.toggleOutput();
      this.logOperatorAction_('HPA enabled (warm-up complete)');
    }
  }

  /** Five-segment output meter, full scale at saturated power */
  renderPowerMeter_(powerDbW: dBW): string {
    const percentage = Math.max(0, Math.min(100, (powerDbW / (this.psatDbm - DBM_PER_DBW)) * 100));
    const colors = ['led-green', 'led-green', 'led-green', 'led-yellow', 'led-red'];
    return colors.map((color, i) => `<div class="led-segment ${percentage >= (i + 1) * 20 ? color : 'led-off'}"></div>`).join('');
  }
}

/** Amplifying noise is reported as an event, not an alarm, so it has no text here. */
function alarmText(condition: HpaCondition): string | null {
  switch (condition.code) {
    case 'hpa.overdrive':
      return condition.imdDbc === null ? 'HPA overdrive - IMD degradation' : `HPA overdrive (IM3 ${condition.imdDbc.toFixed(1)} dBc) - IMD degradation`;
    case 'hpa.alc-at-max-gain':
      return 'HPA ALC at maximum gain - drive too low for the setpoint';
    case 'hpa.alc-at-min-gain':
      return 'HPA ALC at minimum gain - drive too high';
    case 'hpa.over-temperature':
      return `HPA over-temperature (${condition.temperatureC.toFixed(0)}°C)`;
    case 'hpa.no-buc-power':
      return 'HPA enabled without BUC power';
    case 'hpa.amplifying-noise':
      return null;
  }
}
