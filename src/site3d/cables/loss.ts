import { scaleLineLossDb } from '@rftk';
import type { CableKind } from '../layout/site-layout';

/**
 * Matched loss of the game's RG-58 at 150 MHz, dB per 100 m, for the 5 mm coax that is drawn. Its other point, 10.5 dB
 * per 100 ft at 450 MHz, is what conductor loss alone gives to within 1 percent, so there is no dielectric term to add.
 */
const THIN = { hz: 150e6, lossDb: 6.1 / 0.3048 };
/** The station uses these cables from 10 MHz to L-band; far above that the one point says too little */
const HIGHEST_HZ = 6e9;
const COAX: ReadonlySet<CableKind> = new Set<CableKind>(['tx', 'rx', 'ref', 'rf']);

export const isCoax = (kind: CableKind): boolean => COAX.has(kind);

/** Loss of the cable alone, dB. For display only; undefined for cables that are not coax and outside the known range. */
export function coaxLossDb(kind: CableKind, lengthM: number, frequencyHz: number): number | undefined {
  if (!isCoax(kind) || !(frequencyHz > 0 && frequencyHz <= HIGHEST_HZ) || !(lengthM >= 0 && Number.isFinite(lengthM))) {
    return undefined;
  }
  const per100m = scaleLineLossDb({ frequencyHz, referenceFrequencyHz: THIN.hz, referenceConductorLossDb: THIN.lossDb, referenceDielectricLossDb: 0 });

  return (per100m * lengthM) / 100;
}

/** Loss added when a cable gets longer, dB; negative when it gets shorter */
export function extraLossDb(kind: CableKind, beforeM: number, afterM: number, frequencyHz: number): number | undefined {
  const [before, after] = [coaxLossDb(kind, beforeM, frequencyHz), coaxLossDb(kind, afterM, frequencyHz)];

  return before === undefined || after === undefined ? undefined : after - before;
}
