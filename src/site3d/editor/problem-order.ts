/**
 * @file problem-order - Which findings of the station check the last edit brought, and which of them is the cause
 */

import type { SiteLayout } from '../layout/site-layout';
import { splitRef } from '../layout/transform';
import type { StationProblem } from './station-plan/check-layout';

/** What an edit changed, as the layout writes it */
export interface Touched {
  /** Connectors that got or lost a cable */
  readonly ports: ReadonlySet<string>;
  /** Parts that are new or of another model */
  readonly parts: ReadonlySet<string>;
  readonly cables: ReadonlySet<string>;
}

const partsOf = (layout: SiteLayout): Map<string, string> => new Map([...layout.racks.flatMap((r) => r.units), ...layout.items].map((p) => [p.part, p.model]));

export function touchedBy(before: SiteLayout, after: SiteLayout): Touched {
  const [was, is] = [before, after].map((l) => new Map(l.cables.map((c) => [c.id, c])));
  const cables = [...new Set([...was.keys(), ...is.keys()])].filter((id) => was.get(id) !== is.get(id) && JSON.stringify(was.get(id)) !== JSON.stringify(is.get(id)));
  const old = partsOf(before);

  return {
    cables: new Set(cables),
    ports: new Set(cables.flatMap((id) => [was.get(id), is.get(id)].flatMap((c) => (c ? [c.from, c.to] : [])))),
    parts: new Set([...partsOf(after)].filter(([part, model]) => old.get(part) !== model).map(([part]) => part)),
  };
}

/** Faults that a connector has by itself: a level, a supply, or what was plugged into it */
const CAUSES = new Set([
  'level-over-limit',
  'power-into-analyzer',
  'dc-into-port',
  'dc-voltage-mismatch',
  'dc-over-current',
  'dc-supply-missing',
  'connector-mismatch',
  'gender-mismatch',
  'signal-class-mismatch',
  'output-to-output',
  'input-to-input',
  'port-used-twice',
  'impedance-mismatch',
  'frequency-range-mismatch',
  'level-below-need',
  'reference-missing',
]);
/** Damage and wrong plugs before what is only missing */
const ORDER = [...CAUSES];
const SEVERITY: Record<StationProblem['severity'], number> = { error: 0, warning: 1, info: 2 };

export interface Ordered {
  /** Brought by the last edit, at a connector that it changed */
  readonly causes: readonly StationProblem[];
  /** Brought by the last edit elsewhere, or because of the causes */
  readonly followers: readonly StationProblem[];
  readonly others: readonly StationProblem[];
}

const keyOf = ({ code, refs, cables }: StationProblem): string => `${code} ${refs.join()} ${refs.length > 0 ? '' : cables.join()}`;

/** @param before The findings before the edit. One that got worse counts as new; other values in the same one do not. */
export function orderFindings(found: readonly StationProblem[], before: readonly StationProblem[], touched: Touched): Ordered {
  const known = new Map(before.map((p) => [keyOf(p), SEVERITY[p.severity]]));
  const isNew = (p: StationProblem): boolean => SEVERITY[p.severity] < (known.get(keyOf(p)) ?? Number.POSITIVE_INFINITY);
  const isAtEdit = ({ refs: [first], cables }: StationProblem): boolean =>
    first === undefined ? cables.some((c) => touched.cables.has(c)) : touched.ports.has(first) || touched.parts.has(splitRef(first).part);
  const isCause = (p: StationProblem): boolean => p.severity !== 'info' && p.approved === undefined && CAUSES.has(p.code) && isAtEdit(p);
  const fresh = found.filter(isNew);
  const rank = (p: StationProblem): number => SEVERITY[p.severity] * 100 + ORDER.indexOf(p.code);
  const causes = fresh.filter(isCause).sort((a, b) => rank(a) - rank(b));

  return {
    causes,
    followers: fresh.filter((p) => !causes.includes(p)).sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]),
    others: found.filter((p) => !fresh.includes(p)),
  };
}
