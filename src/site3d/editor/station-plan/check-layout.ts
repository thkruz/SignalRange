/**
 * @file check-layout - The KLGS station check on a layout, as entries for the Problems list
 * @description Every rule is KLGS's. This turns the layout into a station plan, runs the check, and says where in the
 * layout each finding is.
 */

import { CODES, checkStation, type Finding, type FindingCode, readStationPlan, type Severity } from '@klgs/station-plan';
import type { PartsCatalog, PortRef, SiteLayout } from '../../layout/site-layout';
import { partName } from '../words';
import { type CableLengths, exportStationPlan, type StationFacts, VT01 } from './export-station-plan';
import { GW01 } from './gw-01-facts';

export const FACTS: Readonly<Record<string, StationFacts>> = { 'VT-01': VT01, 'GW-01': GW01 };

// The check takes the amplifier's saturation as the worst case. The station's protection is the drive limit, a setting
const UNDER_SATURATION = 'Rated below what the amplifier could give at saturation; the ratings are assumed.';

/** Warnings that are known and accepted, by station: the key of the finding, and why */
export const APPROVED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'VT-01': {
    'rating-below-amplifier coupler:Main line, input': UNDER_SATURATION,
    'rating-below-amplifier hpa-waveguide:Coupler joint, below': UNDER_SATURATION,
    'rating-below-amplifier omt:Transmit port': UNDER_SATURATION,
    'rating-below-amplifier wg-section-a:Amplifier end': UNDER_SATURATION,
    'rating-below-amplifier wg-section-b:Amplifier end': UNDER_SATURATION,
  },
  'GW-01': {
    'cable-not-listed room:Overhead outlets': 'A UK mains plug to IEC C19 cord is an ordinary product. The list of cable assemblies does not have it yet.',
  },
};

/** The code and the first port; a finding about a setting names a unit and no port */
export const keyOf = (f: Finding): string => `${f.code} ${f.ports[0] ?? f.units[0]}`;

export interface StationProblem {
  readonly severity: Severity;
  readonly code: string;
  readonly text: string;
  /** The whole meaning of the code, with every value */
  readonly more: string;
  /** Why the station may have it: only a warning can be approved */
  readonly approved?: string;
  /** What it is about, as the layout writes it: `part`, `part:label` or `@outside:label` */
  readonly refs: readonly PortRef[];
  readonly cables: readonly string[];
}

const UNITS: readonly (readonly [RegExp, string])[] = [
  [/dbm$/iu, ' dBm'],
  [/db$/iu, ' dB'],
  [/mhz$/iu, ' MHz'],
  [/seconds$/iu, ' s'],
  [/(?<=[a-z])Ohm$/u, ' ohm'],
  [/(?<=[a-z])W$/u, ' W'],
  [/(?<=[a-z])V$/u, ' V'],
  [/(?<=[a-z])A$/u, ' A'],
];
const isPlain = (v: unknown): v is string | number => typeof v === 'string' || typeof v === 'number';

/** Words that say what is wrong; the others only say how it was worked out */
const SAID = new Set(['reason', 'missing', 'setting', 'connectors', 'genders', 'fromClass', 'toClass', 'role', 'from', 'neededAt']);

/** `worst 12.4 dBm, limit 10 dBm`: numbers and words, without the lists of what went into them */
export function valuesText(values: Finding['values'], isWhole = false): string {
  return Object.entries(values)
    .filter(([key, value]) => isWhole || SAID.has(key) || (Array.isArray(value) ? value : [value]).every((v) => typeof v === 'number'))
    .flatMap(([key, value]) => {
      const list = (Array.isArray(value) ? value : [value]).filter(isPlain);
      if (list.length === 0 || (Array.isArray(value) && list.length < value.length)) {
        return [];
      }
      const [pattern, unit] = UNITS.find(([p]) => p.test(key)) ?? [undefined, ''];
      const name = (pattern ? key.replace(pattern, '') : key).replace(/(?<=[a-z])(?=[A-Z])/gu, ' ').toLowerCase();
      const range = list.every((n) => typeof n === 'number') && list.length === 2 ? ' to ' : ', ';

      return [`${name} ${list.map((n) => (typeof n === 'number' ? Math.round(n * 100) / 100 : n)).join(range)}${unit}`.trim()];
    })
    .join(', ');
}

/** A plan writes an end outside the rooms without the layout's `@` */
export const refIn = (layout: SiteLayout, planRef: string): PortRef => (Object.hasOwn(layout.outside, planRef.split(':')[0]) ? `@${planRef}` : planRef) as PortRef;

export function problemOf(finding: Finding, layout: SiteLayout, catalog: PartsCatalog): StationProblem {
  const { severity, code, ports, units, links } = finding;
  const [subject = ''] = ports.length > 0 ? ports : units;
  const [unit, ...label] = subject.split(':');
  const place = [layout.outside[unit]?.name ?? partName(layout, catalog, unit), ...(label.length > 0 ? [label.join(':')] : [])].join(', ');
  const meaning: string = CODES[code as FindingCode] ?? code;
  const withValues = (words: string, values: string): string => (values ? `${words} (${values})` : words);
  const approved = severity === 'warning' ? APPROVED[layout.like ?? layout.station]?.[keyOf(finding)] : undefined;

  return {
    severity,
    code,
    text: `${place || links.join(', ')}: ${withValues(meaning.replace(/(?<=\.) .*$/u, ''), valuesText(finding.values))}`,
    more: withValues(meaning, valuesText(finding.values, true)),
    ...(approved === undefined ? {} : { approved }),
    refs: [...ports, ...units].map((ref) => refIn(layout, ref)),
    cables: links,
  };
}

/** @param lengths Those of the cables that are laid already */
export function checkLayout(layout: SiteLayout, catalog: PartsCatalog, lengths?: CableLengths): StationProblem[] {
  const failed = (text: string): StationProblem[] => [{ severity: 'error', code: 'not-checked', text, more: text, refs: [], cables: [] }];
  const known = layout.like ?? layout.station;
  if (!Object.hasOwn(FACTS, known)) {
    return failed(`The station check has no facts about ${known}.`);
  }
  try {
    return checkStation(readStationPlan(exportStationPlan(layout, FACTS[known], lengths))).map((f) => problemOf(f, layout, catalog));
  } catch (error) {
    return failed(`The station could not be checked: ${error instanceof Error ? error.message : String(error)}`);
  }
}
