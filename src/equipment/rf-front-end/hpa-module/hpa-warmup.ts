/** Off shorter than this and the heater never cooled: no delay. */
const BRIEF_INTERRUPTION_MS = 5_000;

/**
 * Modeling assumption: warm-up needed per unit of time off. The maker gives no formula for this amplifier, only its
 * longest warm-up; the factor comes from the manual of a sister Ka-band model.
 */
const WARMUP_PER_TIME_OFF = 1.5;

/** Times are on the front end's run clock, which a save restores */
export interface HpaWarmupMemory {
  /** Heater time still owed at `sinceMs`, ms */
  owedMs: number;
  /** When the heater supply last went on or off, ms. Null = always been in its present state. */
  sinceMs: number | null;
  isHeating: boolean;
  /** Output was asked for while warming and comes on by itself at the end */
  isEnableRequested: boolean;
}

export type HpaOperatingState = 'off' | 'warming' | 'standby' | 'transmit';

/** Cathode heater of a traveling wave tube: how long after power-on the amplifier may make RF. The heater follows amplifier power. */
export class HpaWarmup {
  private memory_: HpaWarmupMemory;

  /** @param coldMs Warm-up from cold, and the longest there is. An amplifier authored powered starts warm, one authored off starts cold. */
  constructor(
    readonly coldMs: number,
    isPowered: boolean
  ) {
    this.memory_ = { owedMs: isPowered ? 0 : coldMs, sinceMs: null, isHeating: isPowered, isEnableRequested: false };
  }

  get memory(): HpaWarmupMemory {
    return { ...this.memory_ };
  }

  restore(memory: HpaWarmupMemory): void {
    this.memory_ = { ...memory };
  }

  get isEnableRequested(): boolean {
    return this.memory_.isEnableRequested;
  }

  set isEnableRequested(isRequested: boolean) {
    this.memory_.isEnableRequested = isRequested;
  }

  /** Follows the amplifier's power */
  setHeating(isHeating: boolean, nowMs: number): void {
    if (isHeating === this.memory_.isHeating) return;

    this.memory_.owedMs = isHeating ? this.owedAfterOff_(nowMs) : this.remainingMs(nowMs);
    this.memory_.sinceMs = nowMs;
    this.memory_.isHeating = isHeating;
  }

  /** Warm-up left, ms. With the power off: what it would take if power came back now. */
  remainingMs(nowMs: number): number {
    const { isHeating, owedMs, sinceMs } = this.memory_;
    if (!isHeating) return this.owedAfterOff_(nowMs);

    return Math.max(0, owedMs - (sinceMs === null ? 0 : nowMs - sinceMs));
  }

  private owedAfterOff_(nowMs: number): number {
    const { owedMs, sinceMs } = this.memory_;
    const offMs = sinceMs === null ? 0 : nowMs - sinceMs;
    const coolingMs = offMs < BRIEF_INTERRUPTION_MS ? 0 : offMs * WARMUP_PER_TIME_OFF;

    return Math.min(this.coldMs, owedMs + coolingMs);
  }
}

/** 272000 -> "4:32". Rounds up, so "0:00" is never shown while time is left. */
export function formatWarmupTime(ms: number): string {
  const seconds = Math.ceil(ms / 1000);

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
