import type { dBm } from '@app/types';
import type { HpaMemory } from '@klgs/equipment';
import { tripCausesOf } from './hpa-texts';

/** Limit and trip as saves held them beside the front end state, before the amplifier kept them in its memory */
export interface OldHpaProtection {
  trip: { levelDbm: number; cause: string } | null;
  overTripMs: number;
  overTripReadings: number;
  isLimitingLogged: boolean;
  isLimiterFailed?: boolean;
}

/** Warm-up as saves held it beside the amplifier's memory. Times are on the front end's run clock. */
export interface OldHpaWarmup {
  owedMs: number;
  /** Null = in its present state since the start */
  sinceMs: number | null;
  isHeating: boolean;
  isEnableRequested: boolean;
}

const EMPTY_MEMORY: HpaMemory = { lastThermalRunMs: null, isThermalPrimed: false, twoToneInputDbm: null, carrierToIm3Db: null };

/** The amplifier's memory with what an old save holds elsewhere. A new save comes back as it is. */
export function withOldHpaSave(
  memory: HpaMemory | undefined,
  old: { protection?: OldHpaProtection; warmup?: OldHpaWarmup },
  /** Run time of the save, ms. Unknown in saves without device memory. */
  runMs: number | null
): HpaMemory | undefined {
  const { protection, warmup } = old;
  if (!protection && !warmup) return memory;

  const converted: HpaMemory = { ...(memory ?? EMPTY_MEMORY) };
  if (protection) {
    const { trip } = protection;
    converted.limiter = { isFailed: protection.isLimiterFailed === true, isReported: protection.isLimitingLogged };
    converted.trip = {
      latched: trip && { levelDbm: trip.levelDbm as dBm, causes: tripCausesOf(trip.cause) },
      overMs: protection.overTripMs,
      readings: protection.overTripReadings,
      lastRunMs: runMs,
    };
  }
  if (warmup) {
    converted.warmup = {
      isHeaterOn: warmup.isHeating,
      owedMs: warmup.owedMs,
      sinceRunMs: warmup.sinceMs ?? runMs ?? 0,
      isEnableRequested: warmup.isEnableRequested,
    };
  }

  return converted;
}
