import type { CableKind } from '../layout/site-layout';

export interface CableSpec {
  /** Name in the shared material library of the rooms */
  readonly material: string;
  /** Outside radius, mm */
  readonly radius: number;
  /** Smallest radius of the center line in a bend, mm */
  readonly bend: number;
  /** Side of the rack it is laced to, seen in the rack's own coordinates: signals +1, transmit, control and mains -1 */
  readonly side: 1 | -1;
}

export const CABLE_SPECS: Readonly<Record<CableKind, CableSpec>> = {
  tx: { material: 'Rubber', radius: 2.8, bend: 20, side: -1 },
  rx: { material: 'Rubber', radius: 2.4, bend: 18, side: 1 },
  ref: { material: 'CableGrey', radius: 2.2, bend: 16, side: 1 },
  rf: { material: 'Rubber', radius: 2.6, bend: 18, side: 1 },
  lan: { material: 'CableBlue', radius: 2.6, bend: 21, side: 1 },
  control: { material: 'CableGrey', radius: 3, bend: 20, side: -1 },
  data: { material: 'CableGrey', radius: 3.4, bend: 22, side: 1 },
  fiber: { material: 'CableYellow', radius: 1.6, bend: 21, side: 1 },
  power: { material: 'Rubber', radius: 3.6, bend: 24, side: -1 },
  ground: { material: 'KeyGreen', radius: 2.8, bend: 16, side: -1 },
  usb: { material: 'Rubber', radius: 1.8, bend: 11, side: 1 },
  video: { material: 'Rubber', radius: 3, bend: 22, side: 1 },
  stack: { material: 'Rubber', radius: 4.6, bend: 34, side: 1 },
  dc: { material: 'Rubber', radius: 6, bend: 34, side: -1 },
  audio: { material: 'Rubber', radius: 1.6, bend: 10, side: 1 },
  probe: { material: 'Rubber', radius: 2, bend: 14, side: 1 },
  waveguide: { material: 'WaveguidePaint', radius: 21.3, bend: 44.5, side: 1 },
};

/** Cord of an amplifier supply or a UPS, thicker than the cords of the rack units, mm */
/** The positive lead of a DC supply is red, the return black */
export const materialOf = ({ kind, from, to }: { readonly kind: CableKind; readonly from: string; readonly to: string }): string =>
  kind === 'dc' && /:positive/iu.test(from + to) ? 'KeyRed' : CABLE_SPECS[kind].material;

export const FEED_RADIUS = 4.4;
/** WR-137 with its walls, mm */
export const WAVEGUIDE = { wide: 38.1, narrow: 19.05 };

const SHORT: Readonly<Record<string, string>> = {
  'tx-modem': 'TX',
  'rx-modem': 'RX',
  'hpa-power': 'HPA PS',
  'net-switch': 'SW',
  'router-lte': 'RTR B',
  router: 'RTR A',
  'redundancy-controller': 'RED CTL',
  'spectrum-analyzer': 'SA',
  'if-hybrid': 'IF SPLIT',
  'wg-switch': 'WG SW',
  'ref-switch': 'REF SW',
  'dummy-load': 'LOAD',
};

/** What the crew writes on the flag of a cable: "tx-modem.1" is "TX 1" */
export function flagName(part: string): string {
  const [name, tag] = part.split('.');

  return [SHORT[name] ?? name.toUpperCase(), tag].filter(Boolean).join(' ');
}
