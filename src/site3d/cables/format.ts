import type { CableKind as BaseKind, PartKey, Vec3 } from '../layout/site-layout';

// Same as in the shared layout format on the layout lane. Import them from there once both branches are together.

export type CableKind = BaseKind | 'audio' | 'probe';

/** A way made for cables. A cable goes to the nearest one that takes its kind and follows it. */
export interface CableRoute {
  readonly id: string;
  readonly room: string;
  /** The rack, rack unit or item it moves with; `path` is then measured from that */
  readonly on?: PartKey;
  /** `pass` is an opening that cables go through: one point is enough */
  readonly type: 'tray' | 'ladder' | 'lacing' | 'pass' | 'duct' | 'floor';
  readonly path: readonly Vec3[];
  readonly width: number;
  readonly depth: number;
  readonly kinds: readonly CableKind[];
  /** Routes a cable can cross to from here, also in another room. Naming it on one side is enough. */
  readonly joins?: readonly string[];
}

export type Gender = 'plug' | 'socket' | 'none';

/** A connector on a unit, or the plug of a cable. `iec-c13` is only ever a plug: it goes on an `iec-c14` inlet. */
export type ConnectorId =
  | 'rj45'
  | 'rj11'
  | 'dsub9'
  | 'dsub15'
  | 'dsub25'
  | 'dsub37'
  | 'hssi'
  | 'header-40'
  | 'sma'
  | 'bnc'
  | 'n'
  | 'f'
  | 'cpr137'
  | 'cpr229'
  | 'round-flange'
  | 'iec-c14'
  | 'iec-c13'
  | 'nema-5-15r'
  | 'nema-5-20r'
  | 'nema-5-15p'
  | 'nema-5-20p'
  /** Outlets in a wall, or the box over the racks with outlets for 120 V and for 208 V: see `capacity` */
  | 'wall-outlets'
  | 'overhead-outlets'
  /** Bare wires under a screw */
  | 'terminal-block'
  | 'bus-bar'
  | 'ground-stud'
  | 'dc-jack'
  | 'dc-quick-connect'
  | 'internal-power'
  | 'fan'
  | 'usb-a'
  | 'usb-b'
  | 'usb-c'
  | 'usb-mini'
  | 'displayport'
  | 'mini-displayport'
  | 'hdmi'
  | 'vga'
  | 'audio-3.5'
  | 'sfp'
  | 'stack'
  | 'gpib'
  | 'pcie'
  | 'digital-bus'
  | 'multi-pin'
  /** Round connectors by the number of their contacts */
  | 'circular-6'
  | 'circular-9'
  | 'circular-10'
  | 'circular-19'
  | 'circular-23'
  /** The plate where cables leave the building: nothing is plugged in there */
  | 'bulkhead';
