import type { Problem } from '../layout/problems';
import type { PartKey, PartsCatalog, SiteLayout } from '../layout/site-layout';
import { findPart } from '../layout/transform';

export const roomName = (room: string): string => (room === 'equipment' ? 'equipment room' : 'operations room');

/** `TX modem (tx-modem.2)` */
export function partName(layout: SiteLayout, catalog: PartsCatalog, part: PartKey): string {
  const found = findPart(layout, part);
  if (!found) return layout.racks.find((r) => r.id === part)?.label ?? part;
  const { model } = 'unit' in found ? found.unit : found.item;

  return `${catalog[model]?.title ?? model} (${part})`;
}

const SENTENCES: Record<Problem['code'], (subject: string, where: string, parts: string) => string> = {
  'bad-shape': (s, w) => `${s} must be ${w}.`,
  'duplicate-part': (s) => `Two parts are called ${s}.`,
  'duplicate-id': (s) => `The name ${s} is used twice.`,
  'unknown-model': (s) => `There is no model ${s} in the parts catalog.`,
  'unknown-part': (s) => `There is no part ${s}.`,
  'unknown-room': (s) => `There is no room ${s}.`,
  'unknown-rack': (s) => `There is no rack ${s}.`,
  'unknown-outside': (s) => `There is nothing outside called ${s}.`,
  'missing-port': (s) => `There is no connector ${s}.`,
  'outside-end': (s) => `${s} is outside the rooms.`,
  'not-a-rack-unit': (s) => `${s} does not go in a rack.`,
  'outside-rack': (s, w) => `${s} does not fit: it would stick out of ${w}.`,
  overlap: (s, w, p) => `${s} does not fit: ${p || 'another unit'} is in the way in ${w}.`,
  loop: (s) => `${s} cannot stand on itself.`,
  'wrong-room': (s, w) => `${s} is not in the same room as ${w}.`,
  'unknown-route': (s) => `There is no cable route ${s}.`,
  'does-not-connect': (s, w) => `Cable ${s}: ${w}`,
  'port-full': (s) => `${s} has no room for another cable.`,
  'off-wall': (s, w) => `${s} hangs in the air, free of its ${w}.`,
  'outside-walls': (s, w) => `${s.startsWith('spot ') ? `The camera spot ${s.slice(5)}` : s} is outside the walls of the ${roomName(w)}.`,
  'bad-room': (_, w) => `${w}.`,
  'bad-spot': (_, w) => `${w}.`,
  'unknown-spot': (s) => `There is no camera spot ${s}.`,
  'spot-in-use': (_, w) => `${w}.`,
};

export function problemText({ code, subject, where, parts, why }: Problem): string {
  return SENTENCES[code](subject, why ?? where ?? '', parts?.join(' and ') ?? '');
}
