import type { ConnectorId, PortType, SignalId } from './site-layout';

/**
 * Whether a cable can join two connectors. Two questions, asked apart: is there a cable whose plugs fit both, and do both
 * ends speak the same signal. An RS-232 console in an RJ-45 socket passes the first next to Ethernet and fails the second.
 */
export type Connection =
  | {
      readonly ok: true;
      /** The plug at each port. A port that is a fixed cord brings its own, which is then named for both ends. */
      readonly plugs: readonly [ConnectorId, ConnectorId];
      readonly note?: string;
    }
  | { readonly ok: false; readonly reason: string };

/** What one end of the connection has to say about itself */
export type PortFacts = Pick<PortType, 'label' | 'connector' | 'gender' | 'signals' | 'direction' | 'ohms'>;

interface Assembly {
  readonly plugs: readonly [ConnectorId, ConnectorId];
  readonly signals: readonly SignalId[];
  /** Turns the signal of the first end into that of the second */
  readonly into?: SignalId;
  readonly note?: string;
}

export const PORT_NAMES: Record<ConnectorId, string> = {
  rj45: 'RJ-45',
  rj11: 'RJ-11',
  dsub9: '9-pin D-sub',
  dsub15: '15-pin D-sub',
  dsub25: '25-pin D-sub',
  dsub37: '37-pin D-sub',
  dsub50: '50-pin D-sub',
  hssi: '50-pin HSSI',
  'header-40': '40-pin header',
  sma: 'SMA',
  bnc: 'BNC',
  n: 'N',
  f: 'F',
  cpr137: 'CPR-137 flange',
  cpr229: 'CPR-229 flange',
  wr75: 'WR-75 flange',
  'round-flange': 'round waveguide flange',
  'iec-c14': 'C14 power inlet',
  'iec-c13': 'C13 outlet',
  'iec-c19': 'C19 outlet',
  'iec-c20': 'C20 power inlet',
  'nema-5-15r': '15 A outlet',
  'nema-5-20r': '20 A outlet',
  'bs-1363': 'wall outlet',
  'nema-l21-30r': '30 A locking outlet',
  'nema-5-15p': '15 A power plug',
  'nema-5-20p': '20 A power plug',
  'wall-outlets': 'wall outlet',
  'overhead-outlets': 'overhead outlet',
  'terminal-block': 'terminal block',
  'bus-bar': 'bus bar',
  'ground-stud': 'ground stud',
  'dc-jack': 'DC jack',
  'dc-quick-connect': 'DC quick-connect',
  'internal-power': 'small power connector',
  fan: 'fan connector',
  'usb-a': 'USB-A',
  'usb-b': 'USB-B',
  'usb-c': 'USB-C',
  'usb-mini': 'Mini USB',
  displayport: 'DisplayPort',
  'mini-displayport': 'Mini DisplayPort',
  hdmi: 'HDMI',
  vga: 'VGA',
  'audio-3.5': '3.5 mm jack',
  sfp: 'SFP cage',
  stack: 'stacking connector',
  gpib: 'GPIB',
  pcie: 'PCI Express',
  'digital-bus': 'digital bus connector',
  'multi-pin': 'multi-pin connector',
  'circular-3': '3-pin round connector',
  'circular-4': '4-pin round connector',
  'circular-6': '6-pin round connector',
  'circular-9': '9-pin round connector',
  'circular-10': '10-pin round connector',
  'circular-19': '19-pin round connector',
  'circular-23': '23-pin round connector',
  panel: 'breaker panel',
  bulkhead: 'bulkhead plate',
};

const SIGNAL_NAMES: Record<SignalId, string> = {
  ethernet: 'Ethernet',
  optical: 'light in a fiber',
  stack: 'the stacking link',
  cellular: 'cell signals',
  rs232: 'RS-232',
  rs422: 'RS-422',
  rs485: 'RS-485',
  hssi: 'HSSI',
  asi: 'an ASI stream',
  usb: 'USB',
  gpib: 'GPIB',
  'digital-iq': 'digital IQ',
  'mains-120': '120 V mains',
  'mains-230': 'mains power',
  'mains-208': '208 V mains',
  dc: 'DC power',
  ground: 'ground',
  'if-l-band': 'L-band IF',
  'rf-c-band': 'C-band RF',
  'rf-ku-band': 'Ku-band RF',
  gps: 'GPS',
  'ref-10mhz': 'the 10 MHz reference',
  '1pps': 'the 1 PPS pulse',
  video: 'video',
  audio: 'audio',
  infrared: 'an infrared sensor',
  phone: 'phone audio',
  resolver: 'a resolver',
  compass: 'a compass',
  'antenna-sensors': 'antenna sensors',
  'limit-switches': 'limit switches',
  'motor-drive': 'motor power',
  'hand-control': 'the hand control',
  'signal-level': 'a signal level voltage',
  'switch-control': 'switch control',
  'parallel-io': 'parallel control lines',
  'alarm-contacts': 'alarm contacts',
  'shelf-link': 'the power shelf link',
  'pair-link': 'the amplifier pair link',
  'emergency-off': 'the emergency power off',
  mixer: 'an external mixer',
  'noise-source': 'a noise source',
  trigger: 'a trigger',
  analog: 'an analog voltage',
  'probe-power': 'probe power',
};

/** What a message calls the signals. A port that also takes the other kind of mains is named for no voltage. */
const signalNames = (signals: readonly SignalId[]): string[] => {
  const either = signals.includes('mains-230');
  const shown = either ? signals.filter((s) => s !== 'mains-120' && s !== 'mains-208') : signals;

  return shown.map((s) => SIGNAL_NAMES[s]);
};

/** Every pair of these, each with itself too */
function pairs(connectors: readonly ConnectorId[], signals: readonly SignalId[]): Assembly[] {
  return connectors.flatMap((a, i) => connectors.slice(i).map((b): Assembly => ({ plugs: [a, b], signals })));
}
const cable = (a: ConnectorId, b: ConnectorId, signals: readonly SignalId[], note?: string): Assembly => ({ plugs: [a, b], signals, note });

/** The cables a station can have. A pair that is not here does not exist, however alike the two connectors are. */
const ASSEMBLIES: readonly Assembly[] = [
  cable('rj45', 'rj45', ['ethernet', 'rs232', 'shelf-link']),
  cable('rj11', 'rj11', ['phone']),
  cable('sfp', 'sfp', ['optical'], 'Fiber with an optical module at each end'),
  cable('stack', 'stack', ['stack']),
  cable('dsub9', 'dsub9', ['rs232', 'rs485', 'resolver', 'compass', 'gps', 'alarm-contacts', 'pair-link']),
  cable('dsub9', 'rj45', ['rs232']),
  cable('dsub9', 'rj11', ['rs232']),
  cable('dsub9', 'audio-3.5', ['rs232']),
  cable('dsub9', 'header-40', ['alarm-contacts']),
  ...pairs(['dsub9', 'dsub25', 'dsub37', 'terminal-block'], ['alarm-contacts']),
  cable('dsub15', 'dsub15', ['signal-level', 'antenna-sensors', 'limit-switches', 'switch-control']),
  cable('dsub25', 'dsub25', ['rs422', 'hand-control']),
  cable('dsub37', 'dsub37', ['parallel-io']),
  cable('dsub37', 'dsub25', ['parallel-io']),
  cable('hssi', 'hssi', ['hssi']),
  cable('circular-23', 'circular-10', ['switch-control']),
  cable('circular-4', 'circular-4', ['dc']),
  cable('circular-3', 'circular-3', ['mains-230']),
  cable('multi-pin', 'circular-10', ['switch-control', 'alarm-contacts']),
  cable('gpib', 'gpib', ['gpib']),
  cable('digital-bus', 'digital-bus', ['digital-iq']),
  ...pairs(['sma', 'bnc', 'n', 'f'], ['if-l-band', 'ref-10mhz', '1pps', 'gps', 'cellular', 'asi', 'trigger', 'analog', 'noise-source']),
  ...pairs(['sma', 'n'], ['rf-c-band', 'mixer']),
  cable('cpr137', 'cpr137', ['rf-c-band']),
  cable('cpr229', 'cpr229', ['rf-c-band']),
  cable('wr75', 'wr75', ['rf-ku-band']),
  cable('round-flange', 'round-flange', ['rf-c-band']),
  cable('cpr137', 'n', ['rf-c-band'], 'Coax with a waveguide adapter at the flange'),
  cable('cpr229', 'n', ['rf-c-band'], 'Coax with a waveguide adapter at the flange'),
  cable('nema-5-15p', 'iec-c13', ['mains-120']),
  cable('bs-1363', 'iec-c13', ['mains-230']),
  cable('bs-1363', 'iec-c19', ['mains-230']),
  cable('iec-c14', 'iec-c13', ['mains-230']),
  cable('iec-c20', 'iec-c19', ['mains-230']),
  ...(['overhead-outlets', 'nema-l21-30r'] as const).map((from) => cable(from, 'terminal-block', ['mains-208'], 'Its wires go under the screws')),
  ...(['panel', 'wall-outlets', 'overhead-outlets', 'nema-5-20r', 'bs-1363', 'nema-l21-30r'] as const).map((to) =>
    cable('panel', to, ['mains-120', 'mains-208', 'mains-230'], 'Wired by an electrician')
  ),
  { plugs: ['nema-5-15p', 'dc-jack'], signals: ['mains-120'], into: 'dc', note: 'With its own power supply' },
  { plugs: ['nema-5-15p', 'usb-c'], signals: ['mains-120'], into: 'usb', note: 'Through a charger' },
  { plugs: ['bs-1363', 'dc-jack'], signals: ['mains-230'], into: 'dc', note: 'With its own power supply' },
  { plugs: ['bs-1363', 'usb-c'], signals: ['mains-230'], into: 'usb', note: 'Through a charger' },
  cable('bus-bar', 'dc-quick-connect', ['dc']),
  ...pairs(['ground-stud', 'bus-bar'], ['ground']),
  ...pairs(['usb-a', 'usb-c'], ['usb']).filter(({ plugs }) => plugs[1] !== 'usb-a'),
  ...(['usb-a', 'usb-c'] as const).flatMap((from) => (['usb-b', 'usb-mini'] as const).map((to) => cable(from, to, ['usb']))),
  ...pairs(['displayport', 'mini-displayport'], ['video']),
  cable('hdmi', 'hdmi', ['video']),
  cable('vga', 'vga', ['video']),
  cable('audio-3.5', 'audio-3.5', ['audio', 'rs232', 'infrared']),
];

/** Plugs that go on a connector, where that is more than its own other half */
const TAKES: Partial<Record<ConnectorId, readonly ConnectorId[]>> = {
  'iec-c14': ['iec-c13'],
  'iec-c13': ['iec-c14'],
  'iec-c19': ['iec-c20'],
  'iec-c20': ['iec-c19'],
  'nema-5-15r': ['nema-5-15p'],
  'nema-l21-30r': ['nema-l21-30r'],
  'nema-5-20r': ['nema-5-20p', 'nema-5-15p', 'nema-5-20r'],
  'wall-outlets': ['nema-5-15p', 'wall-outlets'],
  'overhead-outlets': ['nema-5-20p', 'nema-5-15p', 'overhead-outlets'],
};
const takes = (port: PortFacts, plug: ConnectorId): boolean => (TAKES[port.connector] ?? [port.connector]).includes(plug);

/** The unit comes with a cord and the plug at its end, so there is no loose cable */
const isFixedCord = ({ connector, gender }: PortFacts): boolean => gender === 'plug' && /^(?:nema|usb)-/u.test(connector);

function fitting(a: PortFacts, b: PortFacts): Assembly[] {
  const [cordA, cordB] = [isFixedCord(a), isFixedCord(b)];
  if (cordA || cordB) {
    const [cord, other] = cordA ? [a, b] : [b, a];

    return cordA !== cordB && takes(other, cord.connector) ? [{ plugs: [cord.connector, cord.connector], signals: cord.signals }] : [];
  }

  return ASSEMBLIES.filter(({ plugs: [p, q] }) => takes(a, p) && takes(b, q)).concat(
    ASSEMBLIES.filter(({ plugs: [p, q], into }) => p !== q && !into && takes(a, q) && takes(b, p)).map((x) => ({ ...x, plugs: [x.plugs[1], x.plugs[0]] }))
  );
}

const listed = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`);
const named = (port: PortFacts): string => `${port.label} (${PORT_NAMES[port.connector]})`;
const no = (reason: string): Connection => ({ ok: false, reason });

function joined(a: PortFacts, b: PortFacts): Connection {
  for (const port of [a, b]) if (port.signals.length === 0) return no(`Nothing is plugged into ${port.label}`);
  const cables = fitting(a, b);
  if (cables.length === 0) return no(`No cable has plugs for both ${named(a)} and ${named(b)}`);
  const carries = ({ signals, into }: Assembly): boolean =>
    into ? signals.some((s) => a.signals.includes(s)) && b.signals.includes(into) : signals.some((s) => a.signals.includes(s) && b.signals.includes(s));
  const found = cables.find(carries);
  if (!found) {
    const shared = a.signals.filter((s) => b.signals.includes(s));
    if (shared.length > 0) return no(`No cable for ${listed(signalNames(shared))} has plugs for both ${named(a)} and ${named(b)}`);
    const [ofA, ofB] = [a, b].map((p) => listed(signalNames(p.signals)));

    return no(`A plug would fit, but ${a.label} is for ${ofA} and ${b.label} is for ${ofB}`);
  }
  if (a.direction === b.direction && (a.direction === 'in' || a.direction === 'out')) {
    return no(`${a.label} and ${b.label} are both ${a.direction === 'in' ? 'inputs' : 'outputs'}`);
  }
  const notes = [found.note, a.ohms && b.ohms && a.ohms !== b.ohms ? `${a.ohms} ohm meets ${b.ohms} ohm: a small part of the signal is reflected` : undefined].filter((n) => n);

  return { ok: true, plugs: found.plugs, ...(notes.length ? { note: notes.join('. ') } : {}) };
}

/** The order of the two makes no difference, except that `plugs` follows it */
export function canConnect(a: PortFacts, b: PortFacts): Connection {
  const there = joined(a, b);
  if (there.ok) return there;
  const back = joined(b, a);

  return back.ok ? { ...back, plugs: [back.plugs[1], back.plugs[0]] } : there;
}
