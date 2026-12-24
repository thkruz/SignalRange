import type { dBm } from '@app/types';
import { type EquipmentContext, Hpa, type HpaAction, type HpaCondition, type HpaInput, type HpaMemory, type HpaState } from '@klgs/equipment';
import { dbmToWatts } from '@rftk';

/** Time over the trip point before the output is cut. Shorter peaks do not trip. */
const TRIP_DELAY_MS = 200;
/** A clock jump (objective skip) can cover the delay in one step, so a trip needs this many readings too */
const TRIP_MIN_READINGS = 3;
/** Rounding margin: a setpoint exactly on the limit is not limited */
const LIMIT_MARGIN_DB = 0.05;

/** Set by the station, dBm total average at the amplifier flange. Null = the station has none. */
export interface HpaProtectionConfig {
  limitDbm: number | null;
  tripDbm: number | null;
  /** Drive rating of the amplifier input, to name the cause of a trip */
  inputLimitDbm: number | null;
}

/** Saved with the front end */
export interface HpaProtectionState {
  trip: { levelDbm: number; cause: string } | null;
  overTripMs: number;
  overTripReadings: number;
  /** The present demand over the limit is in the ops log already */
  isLimitingLogged: boolean;
  /** Level control fault: the upper stop does not act. The trip does not depend on it. */
  isLimiterFailed?: boolean;
}

export type HpaProtectionEvent = { code: 'limiting'; limitDbm: number } | { code: 'trip'; levelDbm: number; cause: string };

const formatLevel = (dbm: number) => `${dbm.toFixed(1)} dBm, ${dbmToWatts(dbm as dBm).toFixed(0)} W`;

export function protectionLogText(event: HpaProtectionEvent): string {
  return event.code === 'trip'
    ? `HPA high power trip at ${formatLevel(event.levelDbm)}. Output off and latched. Cause: ${event.cause}`
    : `HPA output limiting at the station limit (${formatLevel(event.limitDbm)})`;
}

const initialProtection = (): HpaProtectionState => ({ trip: null, overTripMs: 0, overTripReadings: 0, isLimitingLogged: false });

/**
 * The amplifier with its station protection. The limit is the upper stop of level control: it holds the setpoint back,
 * so the amplifier runs on its own curve at a lower drive. The trip has its own forward power detector and only acts on
 * the output enable, whatever level control does.
 */
export class ProtectedHpa extends Hpa {
  protection: HpaProtectionState = initialProtection();
  onEvent: ((event: HpaProtectionEvent) => void) | null = null;
  /** Run time of the last reading. Not saved: the first reading after a restore adds no time. */
  private lastRunMs_: number | null = null;

  constructor(
    private readonly context_: EquipmentContext,
    saved: { state: HpaState; memory?: HpaMemory },
    readonly config: HpaProtectionConfig,
    protection?: HpaProtectionState
  ) {
    super(context_, saved.state, saved.memory);
    // One state object: the front end keeps what it was built from
    this.state = saved.state;
    this.restoreProtection(protection);
  }

  restoreProtection(saved: HpaProtectionState | undefined): void {
    this.protection = { ...initialProtection(), ...structuredClone(saved ?? {}) };
    this.lastRunMs_ = null;
  }

  get isTripped(): boolean {
    return this.protection.trip !== null;
  }

  /** Level control holds the output at the limit because the back-off asks for more */
  get isLimiting(): boolean {
    const { isPowered, isHpaEnabled, isAlcAtLimit } = this.state;

    return this.isAskedOverLimit_ && isPowered && isHpaEnabled && !isAlcAtLimit && this.outputs.length > 0;
  }

  override update(input: HpaInput): void {
    if (this.isTripped) this.switchOutputOff_();
    this.atHeldSetpoint_(() => super.update(input));
    this.runTrip_();
    this.reportLimiting_();
  }

  override setBackOff(backOffDb: number): HpaAction | null {
    const action = super.setBackOff(backOffDb);
    this.reprocess_();

    return action;
  }

  override setAlcEnabled(isEnabled: boolean): void {
    this.atHeldSetpoint_(() => super.setAlcEnabled(isEnabled));
  }

  override toggleOutput(): HpaAction | null {
    if (this.isTripped && !this.state.isHpaEnabled) return null;

    return this.atHeldSetpoint_(() => super.toggleOutput());
  }

  override conditions(): HpaCondition[] {
    return this.atHeldSetpoint_(() => super.conditions());
  }

  /** Why the trip cannot be reset, or null when it can */
  getResetBlockReason(): string | null {
    const { tripDbm } = this.config;
    if (!this.state.isPowered) return 'HPA power is off';

    return this.state.isHpaEnabled && tripDbm !== null && this.forwardPowerDbm_() > tripDbm ? 'the output is still over the trip point' : null;
  }

  /** Clears the latch and leaves the output off */
  resetTrip(): boolean {
    if (!this.isTripped || this.getResetBlockReason() !== null) return false;

    Object.assign(this.protection, { trip: null, overTripMs: 0, overTripReadings: 0 });

    return true;
  }

  private get isAskedOverLimit_(): boolean {
    const { limitDbm } = this.config;

    return limitDbm !== null && this.state.isAlcEnabled !== false && !this.protection.isLimiterFailed && this.p1db - this.state.backOff > limitDbm + LIMIT_MARGIN_DB;
  }

  /** Runs the amplifier with the setpoint held at the limit. The operator's back-off stays as it was set. */
  private atHeldSetpoint_<T>(run: () => T): T {
    const { limitDbm } = this.config;
    if (limitDbm === null || !this.isAskedOverLimit_) return run();

    const asked = this.state.backOff;
    this.state.backOff = this.p1db - limitDbm;
    try {
      return run();
    } finally {
      this.state.backOff = asked;
    }
  }

  private reprocess_(): void {
    // The amplifier's own reprocess is private. Setting level control to what it is runs it.
    if (this.isAskedOverLimit_) this.setAlcEnabled(true);
  }

  /** The detector: total of the carriers at the flange, not the reading level control works from */
  private forwardPowerDbm_(): number {
    const milliwatts = this.outputs.reduce((sum, { power }) => sum + 10 ** (power / 10), 0);

    return 10 * Math.log10(milliwatts);
  }

  private runTrip_(): void {
    const { protection } = this;
    const { tripDbm } = this.config;
    const now = this.context_.clock.runMs();
    const elapsedMs = this.lastRunMs_ === null ? 0 : Math.max(0, now - this.lastRunMs_);
    this.lastRunMs_ = now;
    if (tripDbm === null || this.isTripped) return;

    const levelDbm = this.forwardPowerDbm_();
    if (!(levelDbm > tripDbm)) {
      protection.overTripMs = 0;
      protection.overTripReadings = 0;
      return;
    }

    if (protection.overTripReadings > 0) protection.overTripMs += elapsedMs;
    protection.overTripReadings++;
    if (protection.overTripMs < TRIP_DELAY_MS || protection.overTripReadings < TRIP_MIN_READINGS) return;

    const cause = this.tripCause_();
    protection.trip = { levelDbm, cause };
    this.switchOutputOff_();
    this.onEvent?.({ code: 'trip', levelDbm, cause });
  }

  private switchOutputOff_(): void {
    if (this.state.isHpaEnabled) super.toggleOutput();
    // An unpowered amplifier refuses the toggle
    this.state.isHpaEnabled = false;
    this.state.isHpaSwitchEnabled = false;
  }

  private tripCause_(): string {
    const { state } = this;
    const { inputLimitDbm } = this.config;
    const causes: string[] = [];
    if (state.isAlcEnabled === false) causes.push('level control off');
    if (inputLimitDbm !== null && (state.inputPower ?? Number.NEGATIVE_INFINITY) > inputLimitDbm) causes.push('input overdrive');
    if (causes.length === 0) causes.push(state.isAlcAtLimit ? 'drive above the level control range' : 'level control fault');

    return causes.join(', ');
  }

  private reportLimiting_(): void {
    const { protection } = this;
    const { limitDbm } = this.config;
    if (!this.isAskedOverLimit_ || !this.state.isPowered || !this.state.isHpaEnabled) {
      protection.isLimitingLogged = false;
    } else if (this.isLimiting && !protection.isLimitingLogged && limitDbm !== null) {
      protection.isLimitingLogged = true;
      this.onEvent?.({ code: 'limiting', limitDbm });
    }
  }
}
