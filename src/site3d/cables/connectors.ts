import type { ConnectorId, Gender } from '../layout/site-layout';

export type { ConnectorId, Gender } from '../layout/site-layout';

/** What the cable end looks like: named after what it is, so a test can compare it with the port */
export interface PlugSpec {
  readonly connector: ConnectorId;
  /** The stiff part, from the face of the port to where the cable can bend, mm */
  readonly reach: number;
  /** Where the plug begins, measured out of the port, mm: negative goes into the socket, positive covers a jack that stands out */
  readonly seat: number;
  /** A sleeve where the cord comes out of its device, not a plug */
  readonly isFixed?: boolean;
}

const plug = (connector: ConnectorId, reach: number, seat: number): PlugSpec => ({ connector, reach, seat });

const PLUGS: Readonly<Partial<Record<ConnectorId, PlugSpec>>> = {
  rj45: plug('rj45', 27, -4),
  dsub9: plug('dsub9', 38, 1),
  dsub15: plug('dsub15', 38, 1),
  dsub25: plug('dsub25', 40, 1),
  dsub37: plug('dsub37', 42, 1),
  dsub50: plug('dsub50', 42, 1),
  hssi: plug('hssi', 40, 1),
  'header-40': plug('header-40', 14, 1),
  'circular-3': plug('circular-3', 38, 1),
  'circular-4': plug('circular-4', 38, 1),
  'circular-6': plug('circular-6', 40, 1),
  'circular-9': plug('circular-9', 40, 1),
  'circular-10': plug('circular-10', 40, 1),
  'circular-19': plug('circular-19', 42, 1),
  'circular-23': plug('circular-23', 42, 1),
  f: plug('f', 22, 1),
  sma: plug('sma', 25, 1.5),
  bnc: plug('bnc', 30, 1),
  n: plug('n', 34, 1.5),
  'iec-c14': plug('iec-c14', 30, -8),
  'nema-5-15r': plug('nema-5-15r', 28, 0),
  'nema-5-20r': plug('nema-5-20r', 30, 0),
  'bs-1363': plug('bs-1363', 42, 0),
  'nema-l21-30r': plug('nema-l21-30r', 58, 0),
  'terminal-block': plug('terminal-block', 10, -2),
  'dc-jack': plug('dc-jack', 24, -4),
  'dc-quick-connect': plug('dc-quick-connect', 34, 0),
  'bus-bar': plug('bus-bar', 16, -8),
  'ground-stud': plug('ground-stud', 8, 1),
  'usb-a': plug('usb-a', 25, -3),
  'usb-c': plug('usb-c', 20, -3),
  displayport: plug('displayport', 32, -3),
  sfp: plug('sfp', 26, -4),
  stack: plug('stack', 30, -2),
  cpr137: plug('cpr137', 6.4, 0.2),
  'usb-b': plug('usb-b', 28, -4),
  'usb-mini': plug('usb-mini', 20, -3),
  'mini-displayport': plug('mini-displayport', 24, -3),
  hdmi: plug('hdmi', 30, -3),
  'audio-3.5': plug('audio-3.5', 26, 0),
  rj11: plug('rj11', 24, -4),
  vga: plug('vga', 38, 1),
  gpib: plug('gpib', 40, 1),
  'multi-pin': plug('multi-pin', 40, 1),
  'digital-bus': plug('digital-bus', 30, 1),
  pcie: plug('pcie', 14, 1),
  cpr229: plug('cpr229', 9, 0.2),
  // A cover flange is a plate of 5.2 mm
  wr75: plug('wr75', 5.2, 0.2),
  'round-flange': plug('round-flange', 8, 0.2),
  'iec-c13': plug('iec-c13', 30, -8),
  'iec-c19': plug('iec-c19', 34, -8),
  'iec-c20': plug('iec-c20', 34, -8),
  'nema-5-15p': plug('nema-5-15p', 28, 0),
  'nema-5-20p': plug('nema-5-20p', 30, 0),
  'wall-outlets': plug('wall-outlets', 28, 0),
  'overhead-outlets': plug('overhead-outlets', 30, 0),
};

/** Nothing is ever plugged in by hand here, so these have no plug: fans, parts inside a case, a breaker cabinet, a cable exit plate */
export const NEVER_CABLED: ReadonlySet<ConnectorId> = new Set<ConnectorId>(['fan', 'internal-power', 'panel', 'bulkhead']);

/** A cord that cannot be taken off its device: its port is the plug at the far end, so only a sleeve shows here */
const isFixed = (connector: ConnectorId, gender: Gender): boolean => gender === 'plug' && /^(?:nema-|usb-)/u.test(connector);

/** The plug that mates with a connector. There is no general-purpose plug: a connector without one is a mistake in the parts. */
export function plugFor(connector: string | undefined, gender: Gender, ref: string): PlugSpec {
  if (connector !== undefined && isFixed(connector as ConnectorId, gender)) {
    return { connector: connector as ConnectorId, reach: 6, seat: -2, isFixed: true };
  }
  const known = connector !== undefined && Object.hasOwn(PLUGS, connector) ? PLUGS[connector as ConnectorId] : undefined;
  if (!known) {
    throw new Error(`${ref}: no plug is known for the connector "${connector ?? 'none'}"`);
  }

  return known;
}
