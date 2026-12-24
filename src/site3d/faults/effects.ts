/**
 * @file effects - What a variant takes away from the KLGS devices
 * @description KLGS has inputs for a connection that is open and for a unit without power. A fault becomes one of those
 * inputs here: the layout with the faults is followed back from each unit that is simulated, and what no longer arrives
 * there is lost. KLGS works out the rest. A fault that KLGS has no input for shows in the room alone, and has no entry here.
 */
import type { CableLink, PartKey, PortRef, SiteLayout } from '../layout/site-layout';
import { splitRef } from '../layout/transform';
import { applyVariant, type Fault, type FaultVariant } from './variant';

/**
 * Units whose power KLGS can take away. The simulation has one front end and one receive modem case, which are the A units.
 */
const SIMULATED_POWER = /^(?:gpsdo\.A|hpa\.A|rx-modem\.A|tx-modem\.[1-4]|acu|agc)$/u;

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
const ACTIVE = /^(?:gpsdo\.[AB]|ref-switch|if-hybrid)$/u;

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

/** The end of a power cord that the power comes out of cannot tell the simulation anything: the cord may still be live there */
const losesCord = (cable: CableLink, fault: Fault): boolean => cable.kind === 'power' && (fault.kind === 'missing-cable' || (fault.kind === 'wrong-port' && fault.end === 'to'));

/** @param layout The station as it normally is */
export function effectsOf(layout: SiteLayout, { faults }: Pick<FaultVariant, 'faults'>): Effects {
  const dark = new Set<PartKey>();
  const lostCords = new Set<string>();
  for (const fault of faults) {
    if (fault.kind === 'no-power') {
      dark.add(fault.part);
      continue;
    }
    const cable = layout.cables.find((c) => c.id === fault.cable);
    if (cable && losesCord(cable, fault)) lostCords.add(cable.id);
  }
  // A unit with two cords runs on the other one
  for (const id of lostCords) {
    const part = splitRef(layout.cables.find((c) => c.id === id)?.to ?? '').part;
    const cords = layout.cables.filter((c) => c.kind === 'power' && splitRef(c.to).part === part);
    if (cords.every((c) => lostCords.has(c.id))) dark.add(part);
  }
  const faulted = applyVariant(layout, { faults });
  const lost = PATHS.filter((path) => arrives(layout, new Set(), path) && !arrives(faulted, dark, path));

  return { cut: new Set(lost.map(({ input }) => input)), dark };
}

/** Whether the simulation shows this fault too, or only the room does */
export function isSimulated(layout: SiteLayout, fault: Fault): boolean {
  const { cut, dark } = effectsOf(layout, { faults: [fault] });

  return cut.size > 0 || [...dark].some((part) => SIMULATED_POWER.test(part));
}
