/**
 * What the words of the art team about a connector mean. The kind of a tag gives the connector; what runs there comes
 * from, in this order: site3d-port-overrides.json, the kind itself, the label, the note, the kind of the cable at it.
 * Anything left without an answer stops the script: a wrong guess here would let a player plug in the wrong cable.
 */
import type { ConnectorId, PortType, SignalId } from '../src/site3d/layout/site-layout';
import { readJson } from './site3d-art.mts';

type Port = Omit<PortType, 'label' | 'at' | 'out'>;
type Kind = Partial<Port> & Pick<Port, 'gender'>;
export interface Override extends Partial<Port> {
  /** For the reviewer: where this comes from */
  readonly why: string;
}

const kind = (connector: ConnectorId, gender: Port['gender'], more: Partial<Port> = {}): Kind => ({ connector, gender, ...more });
const ethernet = { signals: ['ethernet'] } as const;
const ground = { signals: ['ground'] } as const;
const usb = { signals: ['usb'] } as const;
const video = { signals: ['video'] } as const;
const outlet = { signals: ['mains-120'], direction: 'out' } as const;
const inlet = { signals: ['mains-120'], direction: 'in' } as const;
const cBand = { signals: ['rf-c-band'] } as const;

export const KINDS: Readonly<Record<string, Kind | null>> = {
  'RJ-45 socket, 8 contacts': kind('rj45', 'socket', ethernet),
  'RJ-45 socket in a round weatherproof shell': kind('rj45', 'socket', ethernet),
  'RJ-45 in a weatherproof shell, capped': kind('rj45', 'socket', ethernet),
  'Wall sockets': kind('rj45', 'socket', ethernet),
  'RJ-11 socket': kind('rj11', 'socket'),
  'SFP cage': kind('sfp', 'socket', { signals: ['optical'] }),
  'Stacking connector': kind('stack', 'socket', { signals: ['stack'] }),
  'D-sub, 9 socket (female)': kind('dsub9', 'socket'),
  'D-sub, 9 pins (male)': kind('dsub9', 'plug'),
  'D-sub, 15 socket (female)': kind('dsub15', 'socket'),
  'D-sub, 15 pins (male)': kind('dsub15', 'plug'),
  'D-sub, 25 socket (female)': kind('dsub25', 'socket'),
  'D-sub, 37 socket (female)': kind('dsub37', 'socket'),
  'D-sub, 50 socket (female)': kind('dsub50', 'socket'),
  'HSSI connector, 50 contacts': kind('hssi', 'socket', { signals: ['hssi'] }),
  'Pin header, 40 contacts': kind('header-40', 'plug'),
  'GPIB connector, 24 contacts': kind('gpib', 'socket', { signals: ['gpib'] }),
  'PCI Express connector': kind('pcie', 'socket'),
  'Wideband digital bus connector': kind('digital-bus', 'socket', { signals: ['digital-iq'] }),
  'High density connector': kind('multi-pin', 'socket'),
  'Multi-pin round connector': kind('multi-pin', 'socket'),
  'MS3102 circular connector, 9 contacts': kind('circular-9', 'socket'),
  'Round cable plug, 3 pins': kind('circular-3', 'plug', { signals: ['mains-230'], direction: 'in' }),
  'Circular connector, 4 pins': kind('circular-4', 'plug', { signals: ['dc'], direction: 'in' }),
  'Circular connector, 10 pins': kind('circular-10', 'plug'),
  'Circular connector, 23 pins': kind('circular-23', 'plug'),
  // The note names the connector under the cap
  'Circular connector, capped': { gender: 'socket' },
  'SMA jack': kind('sma', 'socket', { ohms: 50 }),
  'BNC jack': kind('bnc', 'socket', { ohms: 50 }),
  'N jack, 50 Ω': kind('n', 'socket', { ohms: 50 }),
  'F jack, 75 Ω': kind('f', 'socket', { ohms: 75 }),
  'CPR-137G waveguide flange': kind('cpr137', 'none', cBand),
  'CPR-137 waveguide flange': kind('cpr137', 'none', cBand),
  'Terminal box, three phases and ground': kind('terminal-block', 'none', { signals: ['mains-208'], direction: 'in' }),
  'Thermostat, normally closed': kind('terminal-block', 'none', { signals: ['alarm-contacts'], direction: 'out', capacity: 2 }),
  'N plug, 50 ohm': kind('n', 'plug', { ohms: 50 }),
  'CPR-137F waveguide flange': kind('cpr137', 'none', cBand),
  'WR-137, CPR-137F flange': kind('cpr137', 'none', cBand),
  'WR-137 port, CPR-137 flange': kind('cpr137', 'none', cBand),
  'CPR-229F waveguide flange': kind('cpr229', 'none', cBand),
  'CPR-229G waveguide flange': kind('cpr229', 'none', cBand),
  'CPR-229G waveguide flange, ten 7 mm holes': kind('cpr229', 'none', cBand),
  'Round waveguide flange, 12 holes': kind('round-flange', 'none', cBand),
  'WR-75 waveguide flange': kind('wr75', 'none', { signals: ['rf-ku-band'] }),
  'IEC C14 mains inlet': kind('iec-c14', 'plug', { ...inlet, signals: ['mains-120', 'mains-230'] }),
  'C14 power inlet': kind('iec-c14', 'plug', { signals: ['mains-230'], direction: 'in' }),
  'C20 power inlet': kind('iec-c20', 'plug', { signals: ['mains-230'], direction: 'in' }),
  'C13 outlet': kind('iec-c13', 'socket', { signals: ['mains-230'], direction: 'out' }),
  'C19 outlet': kind('iec-c19', 'socket', { signals: ['mains-230'], direction: 'out' }),
  'NEMA 5-15R outlet, 120 V 15 A': kind('nema-5-15r', 'socket', outlet),
  'NEMA 5-20R outlet, 120 V 20 A': kind('nema-5-20r', 'socket', outlet),
  '120 V outlets': kind('nema-5-20r', 'socket', { ...outlet, signals: ['mains-120'], capacity: 2 }),
  'Locking outlets, 208 V three-phase 30 A': kind('nema-l21-30r', 'socket', { ...outlet, signals: ['mains-208'], capacity: 2 }),
  'Fixed cord, NEMA 5-15P plug': kind('nema-5-15p', 'plug', inlet),
  'Fixed cord, NEMA 5-20P plug': kind('nema-5-20p', 'plug', inlet),
  'Wall outlets': kind('wall-outlets', 'socket', outlet),
  'Wall outlet': kind('wall-outlets', 'socket', outlet),
  'Overhead outlet box': kind('overhead-outlets', 'socket', outlet),
  'Distribution panel': kind('panel', 'none', { signals: ['mains-120', 'mains-208', 'mains-230'] }),
  'Automatic transfer switch': kind('panel', 'none', { signals: ['mains-120', 'mains-208', 'mains-230'] }),
  'Terminal block, 3 screws': kind('terminal-block', 'none'),
  'Terminal block, 3 poles': kind('terminal-block', 'none'),
  'Terminal block, 3 contacts': kind('terminal-block', 'none'),
  'Bus bar': kind('bus-bar', 'none', { signals: ['dc'] }),
  'Copper bus bar': kind('bus-bar', 'none', ground),
  'Quick-connect power plug': kind('dc-quick-connect', 'plug', { signals: ['dc'] }),
  'DC power socket': kind('dc-jack', 'socket', { signals: ['dc'], direction: 'in' }),
  'Mini-Fit power connector, 8 contacts': kind('internal-power', 'socket'),
  'Three-pin power jack': kind('internal-power', 'socket'),
  Socket: kind('fan', 'socket'),
  'Ground stud': kind('ground-stud', 'none', ground),
  'Wing nut on a threaded stud': kind('ground-stud', 'none', ground),
  'M5 screw': kind('ground-stud', 'none', ground),
  '10-32 thread': kind('ground-stud', 'none', ground),
  'USB type A socket': kind('usb-a', 'socket', usb),
  'USB type B socket': kind('usb-b', 'socket', usb),
  'USB type C socket': kind('usb-c', 'socket', usb),
  'Mini USB socket': kind('usb-mini', 'socket', usb),
  'USB cable': kind('usb-a', 'plug', usb),
  'DisplayPort socket': kind('displayport', 'socket', video),
  'Mini DisplayPort socket': kind('mini-displayport', 'socket', video),
  'HDMI socket': kind('hdmi', 'socket', video),
  'VGA socket, 15 contacts in three rows': kind('vga', 'socket', video),
  '3.5 mm audio jack': kind('audio-3.5', 'socket', { signals: ['audio'] }),
  'Bulkhead panel': kind('bulkhead', 'none', { signals: [] }),
  // Slide in, but no cable goes there
  'Plug-in module': null,
  'Plug-in card': null,
  'Charging contacts': null,
};

/** A kind that sounds like a connector and is not in the table stops the script */
export const SOUNDS_LIKE_ONE = /\b(?:sockets?|jack|inlet|outlets?|connector|flange|D-sub|RJ-\d+|terminal block|plug|plug-in|cage|header|stud|bus bar|thread|M\d screw|USB|bulkhead|contacts|pins)\b/iu;

const COAX: readonly ConnectorId[] = ['sma', 'bnc', 'n', 'f'];
const FROM_LABEL: readonly [RegExp, SignalId][] = [
  [/10 MHz|\breference\b/iu, 'ref-10mhz'],
  [/1 PPS/u, '1pps'],
  [/\bresolver\b/iu, 'resolver'],
];
const FROM_NOTE: readonly [RegExp, SignalId][] = [
  [/RS-232/u, 'rs232'],
  [/RS-422/u, 'rs422'],
  [/RS-485/u, 'rs485'],
  [/\brelay contacts?\b/iu, 'alarm-contacts'],
];

const overrides = readJson<Record<string, Override>>('scripts/site3d-port-overrides.json');
const unused = new Set(Object.keys(overrides));
/** Overrides that no tag asked for: a label was changed, or the model is gone */
export const unusedOverrides = (): string[] => [...unused];
/** For a connector that is taken over without being read */
export const markUsed = (ref: string): void => void unused.delete(ref);

function signalsOf(connector: ConnectorId, label: string, note: string, links: ReadonlySet<string>): readonly SignalId[] | undefined {
  const isCoax = COAX.includes(connector);
  const named = FROM_LABEL.filter(([words]) => words.test(label)).map(([, s]) => s);
  if (named.length) return named;
  const noted = isCoax ? [] : FROM_NOTE.filter(([words]) => words.test(`${label} ${note}`)).map(([, s]) => s);
  if (noted.length) return noted;

  return isCoax && (links.has('rx') || links.has('tx')) ? ['if-l-band'] : undefined;
}

function directionOf(label: string): Port['direction'] {
  if (/\b(?:out|output|sample|monitor|loop-out)\b/iu.test(label)) return 'out';

  return /\b(?:in|input)\b/iu.test(label) ? 'in' : undefined;
}

/** `ref` is `model:label`; `links` are the kinds of the cables that end there */
export function portFacts(ref: string, label: string, kindName: string, note: string, links: ReadonlySet<string>): Port {
  const { why, ...own } = overrides[ref] ?? { why: undefined };
  unused.delete(ref);
  const known = KINDS[kindName];
  if (!known) throw new Error(`${ref}: no connector is known for the kind "${kindName}". Add it to KINDS.`);
  const { connector, gender, ohms, capacity } = { ...known, ...own };
  if (!connector) throw new Error(`${ref}: "${kindName}" can be several connectors. Name it in site3d-port-overrides.json.`);
  const signals = own.signals ?? known.signals ?? signalsOf(connector, label, note, links);
  if (!signals) throw new Error(`${ref} (${kindName}): what runs there? Name it in site3d-port-overrides.json. Note: ${note}`);
  const direction = own.direction ?? known.direction ?? directionOf(label);

  return { connector, gender, signals, ...(direction ? { direction } : {}), ...(ohms ? { ohms } : {}), ...(capacity ? { capacity } : {}) };
}
