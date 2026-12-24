/**
 * @file effects - What a variant takes away from the KLGS devices
 * @description KLGS has inputs for a connection that is open and for a unit without power. A fault becomes one of those
 * inputs here: the layout with the faults is followed back from each unit that is simulated, and what no longer arrives
 * there is lost. KLGS works out the rest. A fault that KLGS has no input for shows in the room alone, and has no entry here.
 */
import type { Clock } from '@klgs/equipment';
import type { PartKey, PortRef, SiteLayout } from '../layout/site-layout';
import { splitRef } from '../layout/transform';
import { isPowerFault, SitePower } from './power';
import { applyVariant, type Fault, type FaultVariant } from './variant';

/**
 * Units whose power KLGS can take away. The simulation has one front end and one receive modem case, which are the A units.
 */
const SIMULATED_POWER = /^(?:gpsdo\.A|hpa\.A|rack-buc\.A|rx-modem\.A|tx-modem\.[1-4]|acu|agc|lnb)$/u;

/** Units outside that the simulation has by another name: what they feed, or what they are */
const FEEDS: readonly (readonly [PartKey, PartKey])[] = [
  ['@hub', 'lnb'],
  ['@ku-sspa', 'hpa.A'],
  ['@ku-buc', 'rack-buc.A'],
];

/** What the simulation has at the end of a signal path, and where that path starts */
interface SimulatedPath {
  /** The name that the equipment asks for with `isCableLost` */
  readonly input: PortRef;
  /** Its end, by the names that the stations have for it */
  readonly to: readonly PortRef[];
  readonly from: RegExp;
}

const REFERENCE = /^gpsdo\.[AB]:(?:Optional )?10 MHz out \d$/u;
const PATHS: readonly SimulatedPath[] = [
  { input: 'gpsdo.A:Antenna input', to: ['gpsdo.A:Antenna input'], from: /./u },
  ...[1, 2, 3, 4].flatMap((n): SimulatedPath[] => [
    { input: `tx-modem.${n}:External reference in (J3)`, to: [`tx-modem.${n}:External reference in (J3)`], from: REFERENCE },
    { input: `tx-modem.${n}:Transmit IF out (J7)`, to: ['rack-buc.A:IF input', '@ku-buc:IF input'], from: new RegExp(`^tx-modem\\.${n}:Transmit IF out`, 'u') },
  ]),
  { input: 'buc:10 MHz', to: ['rack-buc.A:10 MHz input', '@ku-buc:IF input'], from: REFERENCE },
  { input: 'lnb:10 MHz', to: ['@lnb-plate:10 MHz input', '@hub:10 MHz input'], from: REFERENCE },
  { input: 'lnbToFilter', to: ['if-filter:Port 1'], from: /^@(?:lnb\.[AB]|ku-lnb):IF output$/u },
  { input: 'filterToAgc', to: ['if-hybrid:Splitter output 1'], from: /^if-filter:Port 1$/u },
  ...['A', 'B', 'C', 'D'].map((x): SimulatedPath => ({ input: `rx-modem.A:Receiver ${x} input`, to: [`rx-modem.A:Receiver ${x} input`], from: /^if-hybrid:Splitter input$/u })),
  { input: 'analyzerA', to: ['spectrum-analyzer:RF input'], from: /^(?:coupler:Sample port|if-hybrid:Combiner monitor)$/u },
  { input: 'analyzerB', to: ['analyzer-selector:Receive IF in'], from: /^if-hybrid:Splitter input$/u },
  { input: 'analyzerB', to: ['spectrum-analyzer:RF input'], from: /^analyzer-selector:Receive IF in$/u },
];

/** Inside a unit: the connectors that an output gets its signal from. The first entry that fits counts. */
const THROUGH: readonly (readonly [RegExp, string])[] = [
  [/^(ref-switch):10 MHz out \d$/u, '$1:Splitter input'],
  [/^(ref-switch):Reference output$/u, '$1:Reference input A|$1:Reference input B'],
  [/^(if-hybrid):Combiner (?:output|monitor)$/u, '$1:Combiner input 1|$1:Combiner input 2|$1:Combiner input 3|$1:Combiner input 4'],
  [/^(if-hybrid):Splitter (?:output \d|monitor)$/u, '$1:Splitter input'],
  [/^(splitter-2way):Output \d$/u, '$1:IF input'],
  [/^(pad-20db):Output$/u, '$1:Input'],
  [/^(analyzer-selector):Common output$/u, '$1:Receive IF in|$1:Transmit sample in'],
  [/^(if-filter|notch-filter):Port 2$/u, '$1:Port 1'],
  [/^(agc:Module \d) output$/u, '$1 input'],
  // The hub puts the 10 MHz for the up-converter on its IF cable
  [/^(@hub):Transmit IF out$/u, '$1:Transmit IF in|$1:10 MHz input'],
  [/^(@hub):Receive IF out$/u, '$1:LNB IF in'],
  [/^(@lnb-plate):IF common output$/u, '$1:IF input A|$1:IF input B'],
];

/** Units on a path that give nothing without power. The AGC is not here: KLGS has an input for its power. */
const ACTIVE = /^(?:gpsdo\.[AB]|ref-switch|if-hybrid|@hub)$/u;

export interface Effects {
  /** Inputs of the simulation that get nothing any more */
  readonly cut: ReadonlySet<PortRef>;
  /** Units without power */
  readonly dark: ReadonlySet<PartKey>;
}

/** Whether a signal gets from the start of a path to its end */
function arrives({ cables }: SiteLayout, dark: ReadonlySet<PartKey>, { to, from }: SimulatedPath): boolean {
  const seen = new Set<PortRef>(to);
  // The set grows while it is read, until nothing further back is left
  for (const port of seen) {
    const { part } = splitRef(port);
    if (ACTIVE.test(part) && dark.has(part)) continue;
    if (!to.includes(port) && from.test(port)) return true;
    for (const cable of cables) if (cable.to === port) seen.add(cable.from);
    const inside = THROUGH.find(([output]) => output.test(port));
    if (inside) for (const input of port.replace(...inside).split('|')) seen.add(input);
  }

  return false;
}

/** What the units without power take with them, and the open connections */
export function effectsIn(layout: SiteLayout, faults: readonly Fault[], withoutPower: ReadonlySet<PartKey>): Effects {
  const dark = new Set(withoutPower);
  for (const [part, fed] of FEEDS) if (dark.has(part)) dark.add(fed);
  const faulted = applyVariant(layout, { faults });
  const lost = PATHS.filter((path) => arrives(layout, new Set(), path) && !arrives(faulted, dark, path));

  return { cut: new Set(lost.map(({ input }) => input)), dark };
}

const AT_START: Clock = { runMs: () => 0, nowMs: () => 0 };
const powerAtStart = (layout: SiteLayout, faults: readonly Fault[]): SitePower | undefined =>
  faults.some((fault) => isPowerFault(layout, fault)) ? new SitePower(layout, faults, AT_START) : undefined;

/**
 * The effects at the moment that the faults begin
 * @param layout The station as it normally is
 */
export const effectsOf = (layout: SiteLayout, { faults }: Pick<FaultVariant, 'faults'>): Effects => effectsIn(layout, faults, powerAtStart(layout, faults)?.dark ?? new Set());

/** What the simulation shows of these faults, as text to compare */
function shown(layout: SiteLayout, faults: readonly Fault[]): string {
  const power = powerAtStart(layout, faults);
  const { cut, dark } = effectsIn(layout, faults, power?.dark ?? new Set());
  const { ups, ats } = power?.reading() ?? {};
  const onBattery = [...(ups ?? [])].filter(([, reading]) => reading.isOnBattery).map(([part]) => part);
  const onSecondInput = [...(ats ?? [])].filter(([, input]) => input === 'B').map(([part]) => part);

  return JSON.stringify([[...cut], [...dark].filter((part) => SIMULATED_POWER.test(part)), onBattery, onSecondInput].map((names) => names.sort()));
}

/**
 * Whether the simulation shows this fault too, or only the room does
 * @param others The other faults of the variant: a unit with two cords goes dark only when both are dead
 */
export const isSimulated = (layout: SiteLayout, fault: Fault, others: readonly Fault[] = []): boolean =>
  shown(layout, [fault]) !== shown(layout, []) || (others.length > 0 && shown(layout, [...others, fault]) !== shown(layout, others));

/** Whether a dead outlet or a missing power cord takes nothing away, because each unit on it still gets power by its other cord */
export function isFedByOtherCord(layout: SiteLayout, fault: Fault, others: readonly Fault[] = []): boolean {
  const cords = layout.cables.filter(({ kind }) => kind === 'power' || kind === 'dc');
  const lost = cords.filter((cord) => (fault.kind === 'dead-outlet' ? cord.from === fault.port : fault.kind === 'missing-cable' && cord.id === fault.cable));
  const dark = powerAtStart(layout, [...others, fault])?.dark;
  const unitOf = (ref: PortRef): PartKey => splitRef(ref).part;

  return lost.length > 0 && lost.every(({ id, to }) => !dark?.has(unitOf(to)) && cords.some((other) => other.id !== id && unitOf(other.to) === unitOf(to)));
}
