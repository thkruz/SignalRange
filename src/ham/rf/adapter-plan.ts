/**
 * @file adapter-plan - Which adapter (if any) lets two RF ports mate
 * @description Pure planner used by the bench builder. It never touches station state. RF
 * connectors (SMA, MCX, BNC, UHF, N) can be bridged by one adapter or gender changer; anything else
 * (USB, DC, audio) has no adapter and is refused with a reason a player can read.
 */

import type { ConnectorFamily, ConnectorGender, PortDef } from '../ham-types';
import { validateConnection } from './rf-path';

export type AutoAdapterMode = 'auto' | 'offer' | 'off';

export interface AdapterSides {
  a: { family: ConnectorFamily; gender: ConnectorGender };
  b: { family: ConnectorFamily; gender: ConnectorGender };
  label: string;
}

export type AdapterPlan =
  | { ok: true; adapters: [] }
  | { ok: true; adapters: AdapterSides[]; offerOnly: boolean }
  | { ok: false; reason: string; code: 'not-rf' | 'adapters-off' | 'no-adapter' };

const RF_FAMILIES: readonly ConnectorFamily[] = ['SMA', 'MCX', 'BNC', 'UHF', 'N'];
const isRfFamily = (f: ConnectorFamily): boolean => RF_FAMILIES.includes(f);
const FAMILY_NAME: Partial<Record<ConnectorFamily, string>> = { UHF: 'UHF', SMA: 'SMA', MCX: 'MCX', BNC: 'BNC', N: 'N' };
const opposite = (g: ConnectorGender): ConnectorGender => (g === 'plug' ? 'jack' : 'plug');
const genderWord = (g: ConnectorGender): string => (g === 'plug' ? 'plug' : 'jack');

/** Plan the adapter between ports `a` and `b`. Side A of an adapter mates with `a`, side B with `b`. */
export function planAdapter(a: PortDef, b: PortDef, mode: AutoAdapterMode = 'auto'): AdapterPlan {
  if (a.role !== 'rf' || b.role !== 'rf') {
    return { ok: false, code: 'not-rf', reason: `${a.family} cannot be connected to ${b.family}. No adapter exists between those ports.` };
  }
  if (validateConnection(a, b).ok) return { ok: true, adapters: [] };
  if (!isRfFamily(a.family) || !isRfFamily(b.family) || a.gender === 'genderless' || b.gender === 'genderless') {
    return { ok: false, code: 'no-adapter', reason: `No adapter joins ${a.family} to ${b.family}.` };
  }
  if (mode === 'off')
    return {
      ok: false,
      code: 'adapters-off',
      reason: `${a.family} ${genderWord(a.gender)} does not mate with ${b.family} ${genderWord(b.gender)}, and adapters are not available here.`,
    };
  const sideA = { family: a.family, gender: opposite(a.gender) };
  const sideB = { family: b.family, gender: opposite(b.gender) };
  const same = a.family === b.family;
  const label = same
    ? `${FAMILY_NAME[a.family]} gender changer`
    : `${FAMILY_NAME[a.family]} ${genderWord(sideA.gender)} to ${FAMILY_NAME[b.family]} ${genderWord(sideB.gender)} adapter`;

  return { ok: true, adapters: [{ a: sideA, b: sideB, label }], offerOnly: mode === 'offer' };
}
