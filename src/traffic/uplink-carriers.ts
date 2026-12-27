/**
 * @file uplink-carriers - What a ground station radiates, and where two stations interfere
 * @description Reads the carriers at the feed of the simulated transmit chain. Nothing is calculated here but the overlap.
 */
import type { GroundStation } from '@app/assets/ground-station/ground-station';
import type { RfSignal } from '@app/types';

export interface UplinkCarrier {
  frequencyHz: number;
  bandwidthHz: number;
  polarization: RfSignal['polarization'];
}

export interface CarrierOverlap {
  lowHz: number;
  highHz: number;
}

/** Carriers at the feed. Empty when the amplifier is off, the converter muted or no modem transmits. */
export function uplinkCarriers(gs: GroundStation): UplinkCarrier[] {
  const frontEnd = gs.rfFrontEnds[0];
  if (!frontEnd?.hpaModule.state.isHpaEnabled || frontEnd.bucModule.state.isMuted) return [];

  return frontEnd.omtModule.txSignalsOut
    .filter((signal) => Number.isFinite(signal.power))
    .map(({ frequency, bandwidth, polarization }) => ({ frequencyHz: frequency, bandwidthHz: bandwidth, polarization }));
}

const OPPOSITE: Record<string, UplinkCarrier['polarization']> = { H: 'V', V: 'H', LHCP: 'RHCP', RHCP: 'LHCP' };

/** An unknown polarization counts as the same one */
const isOrthogonal = (a: UplinkCarrier, b: UplinkCarrier): boolean => a.polarization !== null && OPPOSITE[a.polarization] === b.polarization;

/** The first band where a carrier of `a` lies on one of `b`. Carriers that only touch do not overlap. */
export function findCarrierOverlap(a: readonly UplinkCarrier[], b: readonly UplinkCarrier[]): CarrierOverlap | null {
  for (const one of a) {
    for (const other of b) {
      if (isOrthogonal(one, other)) continue;
      const lowHz = Math.max(one.frequencyHz - one.bandwidthHz / 2, other.frequencyHz - other.bandwidthHz / 2);
      const highHz = Math.min(one.frequencyHz + one.bandwidthHz / 2, other.frequencyHz + other.bandwidthHz / 2);
      if (highHz > lowHz) return { lowHz, highHz };
    }
  }

  return null;
}
