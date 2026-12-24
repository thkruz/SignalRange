/**
 * @file port-effect - What a signal does to the connector that it is in by mistake, in plain words
 * @description The rules and limits are those of KLGS. The level comes from the last test run.
 */
import { findProduct } from '@klgs/equipment/hardware/products';
import { type PortEffect, signalAtPort, stationModel, type UnusedReason } from '@klgs/station-plan';
import type { Signals } from '../faults/cable-signal';
import { applyVariant, type Fault } from '../faults/variant';
import type { PortRef, SiteLayout } from '../layout/site-layout';
import { findPart, splitRef } from '../layout/transform';

/** The KLGS product that a catalog model shows. Its connectors have the same names. */
export const PRODUCT_OF: Readonly<Record<string, string>> = {
  gpsdo: 'srs-fs752',
  'ref-switch': 'etl-swf-g2s-y-124',
  'if-hybrid': 'etl-22460',
  agc: 'etl-genus-gnr-202-2u-alt-g2a',
  'rx-modem': 'comtech-cdd-564l',
  'tx-modem': 'radyne-dm240',
  acu: 'research-concepts-rc3000',
  'rack-buc': 'narda-miteq-upb-1u',
  'loop-translator': 'narda-miteq-dns-6-1-3-9',
  'splitter-2way': 'mini-circuits-zapd-2dc-s',
  'spectrum-analyzer': 'keysight-n9010b',
  'analyzer-selector': 'fairview-fmsm1002',
  'pad-20db': 'mini-circuits-bw-n20w5',
};

const REASONS: Readonly<Record<UnusedReason, string>> = {
  output: 'This port is an output.',
  'signal-class': 'This port is for another kind of signal.',
  frequency: 'The frequency is outside the range of this port.',
  'too-weak': 'The signal is too weak for this port.',
  'too-strong': 'The signal is too strong for this port.',
};

type WrongPort = Extract<Fault, { kind: 'wrong-port' }>;

/** The effect at the connector that the signal goes into, or undefined where KLGS has no record of it */
export function effectAt(layout: SiteLayout, fault: WrongPort, signals: Signals): PortEffect | undefined {
  const { from, to } = endsOf(layout, fault);
  const { part, label } = splitRef(to);
  const found = findPart(layout, part);
  const id = found && PRODUCT_OF['unit' in found ? found.unit.model : found.item.model];
  const product = id === undefined ? null : findProduct(id);
  const port = product && stationModel(product).ports.find((p) => p.id === label);

  return port && signals[from] ? signalAtPort(port, signals[from]) : undefined;
}

/** The ends of the cable with its plug in the wrong connector */
function endsOf(layout: SiteLayout, fault: WrongPort): { from: PortRef; to: PortRef } {
  const cable = applyVariant(layout, { faults: [fault] }).cables.find((c) => c.id === fault.cable);

  return { from: cable?.from ?? '', to: cable?.to ?? '' };
}

/** @param signals What the last test run measured. Undefined before the first one. */
export function portEffectWords(layout: SiteLayout, fault: WrongPort, signals: Signals | undefined): string {
  if (layout.cables.some((c) => c.id === fault.cable && !['tx', 'rx', 'ref'].includes(c.kind))) return '';
  if (!signals) return 'Play this layout to measure the signal in this cable.';
  const signal = signals[endsOf(layout, fault).from];
  if (!signal) return 'The simulation has no signal level for this cable.';
  const level = `Signal: ${signal.levelDbm.toFixed(1)} dBm.`;
  const effect = effectAt(layout, fault, signals);
  if (!effect) return `${level} There is no product record for this port.`;
  const { unused, harm, limitDbm } = effect;
  const harmWords = { none: 'No damage at this level.', damage: `Can damage this unit: the limit is ${limitDbm} dBm.`, unknown: 'Damage unknown: no published limit.' }[harm];
  const reasons = unused.length > 0 ? unused.map((reason) => REASONS[reason]) : ['The unit could use this signal. The simulation only opens the connection.'];

  return [level, ...reasons, harmWords].join(' ');
}
