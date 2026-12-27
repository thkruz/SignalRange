/**
 * @file connection-id - Order-independent connection ids
 * @description A mating's id must not depend on which end the caller named first. Ends are ordered by
 * their place in the signal chain (receiver and instruments, then feed lines, adapters, terminations,
 * hosts), which reproduces every id the campaigns author (`swr.ant~dummy.in`, `dipole-coax.b~dipole.in`,
 * `sdr.usb~laptop.usb1`). The authored ids are jack-first as often as plug-first, so a pure
 * plug-first rule would rename them. Ties go plug first, then lexical on `device.port`.
 */

import type { HamDeviceKind, PortDef } from '../ham-types';
import type { PortRef } from './station-physical';

const CHAIN_RANK: Partial<Record<HamDeviceKind, number>> = {
  sdr: 0,
  handheld: 0,
  mobile: 0,
  'dmr-handheld': 0,
  'hf-rig': 0,
  analyzer: 0,
  'swr-meter': 1,
  duplexer: 1,
  coax: 2,
  adapter: 3,
  antenna: 4,
  'dummy-load': 4,
  'cal-load': 4,
  termination: 4,
  attenuator: 3,
};
const OTHER_RANK = 5;

export interface MatingEnd {
  ref: PortRef;
  kind: HamDeviceKind;
  gender: PortDef['gender'];
}

const nameOf = (r: PortRef): string => `${r.deviceId}.${r.portId}`;

/** True when `x` belongs before `y` in a connection id */
function before(x: MatingEnd, y: MatingEnd): boolean {
  const rx = CHAIN_RANK[x.kind] ?? OTHER_RANK;
  const ry = CHAIN_RANK[y.kind] ?? OTHER_RANK;
  if (rx !== ry) return rx < ry;
  if (x.gender !== y.gender) {
    if (x.gender === 'plug') return true;
    if (y.gender === 'plug') return false;
  }

  return nameOf(x.ref) <= nameOf(y.ref);
}

/** The two ends in canonical order */
export function orderEnds(x: MatingEnd, y: MatingEnd): [MatingEnd, MatingEnd] {
  return before(x, y) ? [x, y] : [y, x];
}

export const canonicalConnectionId = (first: PortRef, second: PortRef): string => `${nameOf(first)}~${nameOf(second)}`;

/** Ends of a new mating in canonical order, given the station's devices and the two port definitions */
export function orderedEnds(core: { device(id: string): { kind: HamDeviceKind } | undefined }, a: PortRef, b: PortRef, pa: PortDef, pb: PortDef): [PortRef, PortRef] {
  const [x, y] = orderEnds(
    { ref: a, kind: core.device(a.deviceId)?.kind ?? 'laptop', gender: pa.gender },
    { ref: b, kind: core.device(b.deviceId)?.kind ?? 'laptop', gender: pb.gender }
  );

  return [{ ...x.ref }, { ...y.ref }];
}
