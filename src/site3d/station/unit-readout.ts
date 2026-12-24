/**
 * @file unit-readout - What the front of a unit says, in words
 * @description For those who cannot see the picture of the unit. It reads the same state the screens of the room are
 * drawn from, and follows what they print.
 */

import { hpaPicture } from '@app/cctv/indoor/behaviors';
import type { UnitState } from '@app/cctv/indoor/unit-behavior';

/** A unit's state as its screen gets it: see the defaults in behaviors.ts and support-behaviors.ts */
// biome-ignore lint/suspicious/noExplicitAny: every unit has fields of its own
type State = Record<string, any>;
type Reader = (s: State, clockMs: number) => string[];

const HPA_PICTURES = { off: 'Screen dark', warming: 'Warming up', standby: 'Standby', transmit: 'Transmit', limiting: 'Limiting', tripped: 'Tripped', fault: 'Fault' } as const;

const READERS: Partial<Record<string, Reader>> = {
  'gpsdo.A': (s, clockMs) => [
    `Clock ${new Date(clockMs).toISOString().slice(11, 19)}`,
    s.isLocked ? 'Locked lamp lit' : 'Locked lamp not lit',
    s.gnssSignalPresent ? 'Antenna lamp lit, alarm lamp off' : 'Antenna lamp off, alarm lamp red',
    s.isInHoldover ? 'Holdover lamp lit' : 'Holdover lamp off',
  ],
  'tx-modem.1': (s) => [
    `TX frequency ${(s.ifSignal.frequency / 1e6).toFixed(4)} MHz`,
    s.isTransmitting ? 'Transmit lamp lit' : 'Transmit lamp off',
    s.isFaulted ? 'Fault lamp red' : 'Fault lamp off',
  ],
  acu: (s) => [
    `Azimuth ${s.azimuth.toFixed(2)}, elevation ${s.elevation.toFixed(2)}, polarization ${s.polarization.toFixed(1)}`,
    `Mode ${s.mode}${s.target ? `, satellite ${s.target}` : ''}`,
    s.isFaulted ? 'AUTOMATION FAULT' : s.isMoving ? 'Moving' : s.lock === 'LOCKED' ? 'On satellite' : 'Ready',
    `Beacon ${s.lock}${s.beaconCN === null ? '' : `, ${s.beaconCN.toFixed(1)} dB`}`,
  ],
  'redundancy-controller': (s) => [
    `Control: ${s.isRemote ? 'Remote' : 'Local'}`,
    s.faults.includes('Unit 1') ? 'Unit 1 online, fault' : 'Unit 1 online, no fault',
    'Unit 2: no data',
  ],
  'hpa.A': (s) => [`Amplifier A: ${HPA_PICTURES[hpaPicture(s as Parameters<typeof hpaPicture>[0])]}`],
};

/** Parts with words for their fronts, all of them fed by the simulation */
export const READABLE_PARTS = Object.keys(READERS);

export function unitReadout(part: string, state: UnitState | undefined, clockMs: number): string[] {
  const read = READERS[part];
  if (!read || !state) return [];
  if (state.isPowered === false) return ['The unit is dark.'];

  return read(state, clockMs);
}
