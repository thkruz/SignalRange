/**
 * @file link-model - Terrestrial link budget between two local positions
 * @description Path loss over a smooth round Earth, authored obstructions, polarization
 * mismatch, and the receiver noise floor. Pure functions, no state.
 */

import { freeSpacePathLossDb } from '@app/simulation/rf-geometry';
import { thermalNoiseDbm } from '@klgs/equipment';
import { linearOnCircularLossDb, linearPolarizationLossWithXpdDb, maxLineOfSightDistanceM, smoothEarthBasicTransmissionLoss } from '@rftk';
import type { HamDeviceKind, LocalPosition } from '../ham-types';

export const MIN_LINK_DISTANCE_KM = 0.01;
/** Cross-polar isolation of the linear antennas, dB: crossed linear (V vs H) and opposite circular both lose this much */
const CROSS_POL_XPD_DB = 20;
/** Effective Earth radius factor of the standard atmosphere */
const STANDARD_EARTH_RADIUS_FACTOR = 4 / 3;
/** Average ground. NTIA Report 82-100 (Hufford, Longley, Kissick, 1982, US Government), Table 3; it hardly matters above 20 MHz */
const AVERAGE_GROUND = { relativePermittivity: 15, conductivitySPerM: 0.005 };
/** Lowest frequency of the smooth-Earth method, Hz (ITU-R P.526-16 section 3) */
const SMOOTH_EARTH_MIN_HZ = 10e6;

export interface LinkLossInput {
  freqHz: number;
  tx: LocalPosition;
  rx: LocalPosition;
  /** Authored obstruction (hill, building), dB */
  obstructionDb?: number;
  /** Of the transmitter. Only "H" differs for the ground, and only by tenths of a dB at 28 MHz and up */
  polarization?: Polarization;
  minDistanceKm?: number;
}

export interface LinkLoss {
  pathLossDb: number;
  distanceKm: number;
  /** Bearing from the receiver toward the transmitter, deg true (0 = north, clockwise) */
  bearingDeg: number;
  horizonKm: number;
  beyondHorizon: boolean;
  /** What the ground takes on top of free space: near it well before the horizon, and beyond the horizon */
  diffractionDb: number;
}

/** Radio horizon between two antenna heights, km: sqrt(2 k a h1) + sqrt(2 k a h2) with k = 4/3 (ITU-R P.834 standard atmosphere), a = 6371 km (about 4.1218 sqrt(h)) */
export function radioHorizonKm(h1M: number, h2M: number): number {
  const h1 = Math.max(h1M, 0);
  const h2 = Math.max(h2M, 0);
  if (!Number.isFinite(h1) || !Number.isFinite(h2)) return Number.NaN; // rftk throws on non-finite heights

  return maxLineOfSightDistanceM({ antenna1HeightM: h1, antenna2HeightM: h2, effectiveEarthRadiusFactor: STANDARD_EARTH_RADIUS_FACTOR }) / 1000;
}

/** Bearing from one local position to another, deg true (0 = north, clockwise) */
export function bearingBetweenDeg(from: LocalPosition, to: LocalPosition): number {
  const deg = (Math.atan2(to.xKm - from.xKm, to.yKm - from.yKm) * 180) / Math.PI;

  return (deg + 360) % 360;
}

/**
 * Loss of the round Earth on top of free space, dB (rftk, ITU-R P.526-16 section 3.2). Zero when the ground is clear of the
 * path. Below 10 MHz, or with both antennas on the ground, no function here covers the path and it stays at free space.
 */
function earthLossDb(input: LinkLossInput, distanceKm: number): number {
  const h1 = Math.max(input.tx.heightM, 0);
  const h2 = Math.max(input.rx.heightM, 0);
  const isCovered = input.freqHz >= SMOOTH_EARTH_MIN_HZ && Number.isFinite(input.freqHz + distanceKm + h1 + h2) && h1 + h2 > 0;
  if (!isCovered) return 0;

  return smoothEarthBasicTransmissionLoss({
    frequencyHz: input.freqHz,
    distanceKm,
    antenna1HeightM: h1,
    antenna2HeightM: h2,
    polarization: input.polarization === 'H' ? 'horizontal' : 'vertical',
    ground: AVERAGE_GROUND,
    effectiveEarthRadiusFactor: STANDARD_EARTH_RADIUS_FACTOR,
  }).diffractionDb;
}

export function linkLoss(input: LinkLossInput): LinkLoss {
  const { tx, rx } = input;
  const dx = tx.xKm - rx.xKm;
  const dy = tx.yKm - rx.yKm;
  const dz = (tx.heightM - rx.heightM) / 1000;
  const distanceKm = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz), input.minDistanceKm ?? MIN_LINK_DISTANCE_KM);
  const horizonKm = radioHorizonKm(tx.heightM, rx.heightM);
  const beyondHorizon = distanceKm > horizonKm;
  const diffractionDb = earthLossDb(input, distanceKm);
  const pathLossDb = freeSpacePathLossDb(input.freqHz, distanceKm) + diffractionDb + (input.obstructionDb ?? 0);

  return { pathLossDb, distanceKm, bearingDeg: bearingBetweenDeg(rx, tx), horizonKm, beyondHorizon, diffractionDb };
}

export type Polarization = 'V' | 'H' | 'RHCP' | 'LHCP';

export function polarizationMismatchDb(txPol: Polarization, rxPol: Polarization): number {
  if (txPol === rxPol) {
    return 0;
  }
  const circular = (p: Polarization): boolean => p === 'RHCP' || p === 'LHCP';
  if (circular(txPol) && circular(rxPol)) {
    return CROSS_POL_XPD_DB;
  }
  if (circular(txPol) || circular(rxPol)) {
    return linearOnCircularLossDb();
  }

  return linearPolarizationLossWithXpdDb({ skewDeg: 90, xpdDb: CROSS_POL_XPD_DB });
}

export interface ReceivedPowerInput {
  erpDbm: number;
  pathLossDb: number;
  /** Receive antenna gain toward the source, dBi */
  rxGainDb: number;
  polarizationMismatchDb?: number;
  rxFeedLossDb?: number;
}

export function receivedPowerDbm(i: ReceivedPowerInput): number {
  return i.erpDbm - i.pathLossDb + i.rxGainDb - (i.polarizationMismatchDb ?? 0) - (i.rxFeedLossDb ?? 0);
}

/** Typical receiver noise figure by device kind, dB */
export function defaultNoiseFigureDb(kind: HamDeviceKind): number {
  return kind === 'sdr' ? 6 : 8;
}

/** Receiver noise floor in the given bandwidth: kTB + NF + external rise, dBm */
export function noiseFloorDbm(bandwidthHz: number, noiseFigureDb: number, externalRiseDb = 0): number {
  return thermalNoiseDbm(290, bandwidthHz) + noiseFigureDb + externalRiseDb;
}
