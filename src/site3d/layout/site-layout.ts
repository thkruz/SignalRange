/**
 * @file site-layout - What stands where in a station's rooms, and what is plugged into what
 * @description The one format that the game, the cable router, the level editor and the light bake all read. A layout
 * holds decisions only. Anything that follows from them (where a connector ends up, the path and length of a cable) is
 * worked out when the room is built, so moving a unit never needs a second edit. Meters and degrees; `rot` is applied
 * Y, then X, then Z. Each room has its own origin, set by `rooms`.
 */

export type Vec3 = readonly [x: number, y: number, z: number];

/** Unique in a layout: the model, then a tag when there is more than one (`hpa.A`) */
export type PartKey = string;
/**
 * `part:label of the connector`; the shell of a room as the part (`room:`) is a fitting of the room, `@` something
 * outside (see `outside`). A part without a label is wireless: a phone on its cell network.
 */
export type PortRef = string;

export interface SiteLayout {
  readonly version: 1;
  /** Station id, such as VT-01 */
  readonly station: string;
  /** The station this one was made from, whose worktops, ratings and outside connectors in the code are also its own */
  readonly like?: string;
  readonly rooms: readonly RoomPlan[];
  readonly racks: readonly RackPlan[];
  readonly items: readonly PlacedItem[];
  readonly cables: readonly CableLink[];
  readonly routes: readonly CableRoute[];
  readonly outside: Readonly<Record<string, OutsideEnd>>;
  /** What this station calls a unit, by part id, where that is not the title of its model */
  readonly titles?: Readonly<Record<string, string>>;
  readonly spots: readonly Spot[];
  /** The walls and openings of the rooms, their lights, and the places in them that the code has to know */
  readonly shape?: RoomShape;
  /** Places for cable ends that are not on a part */
  readonly fittings?: Fittings;
}

/** Inside faces of the walls, meters */
export interface RoomBox {
  readonly west: number;
  readonly east: number;
  readonly north: number;
  readonly south: number;
  readonly height: number;
}

/** What can be changed about the shells: walls, openings and ceiling lights, in station coordinates */
export interface ShellShape {
  readonly equipment: RoomBox;
  /** `entryZ` is the middle of the door to the yard */
  readonly ops: RoomBox & { readonly entryZ: number };
  /** The window of the operations room; sill and head from the floor of the rooms */
  readonly window: { readonly left: number; readonly right: number; readonly sill: number; readonly head: number; readonly glassZ: number };
  /** The way between the rooms; `x` is the middle of the shared wall */
  readonly door: { readonly x: number; readonly z: number; readonly width: number };
  /** Ceiling lights of the equipment room, and the lights of the operations room */
  readonly ceilingX: readonly number[];
  readonly opsLamps: readonly (readonly [x: number, z: number])[];
}

export interface RoomShape extends ShellShape {
  /** What the models of the shells were made for. They are bent from this to the shape above. */
  readonly modeled: ShellShape;
  /** The racks are lit from front and rear here */
  readonly rackLightX: readonly number[];
  /** The way round the racks, from the front to the back */
  readonly roundRacks: readonly Vec3[];
  /** `behind` is for whoever stands behind the racks; only rooms with the full look use it */
  readonly reflections: { readonly equipment: Vec3; readonly operations: Vec3; readonly behind?: Vec3 };
  /** Middle of rack 1 */
  readonly rackX: number;
  /** The screens of the player's desk, two corners */
  readonly screens: readonly [Vec3, Vec3];
  /** Where the tag of a spot hangs when that is not where one looks from the spot */
  readonly hangs: Readonly<Partial<Record<string, Vec3>>>;
  /** Where the parts of `spots` stood when these were written. A spot moves by what its part has moved since. */
  readonly written: Readonly<Partial<Record<PartKey, Vec3>>>;
}

/** Sockets of the building: the first one, and the step from one to the next, meters */
export interface SocketRow {
  readonly connector: ConnectorId;
  readonly first: Vec3;
  readonly step: Vec3;
  readonly out: Vec3;
  readonly count: number;
  /** Sockets in pairs: from the first of a pair to the second */
  readonly pair?: Vec3;
}

/** What the shells offer besides routes */
export interface Fittings {
  /** Fittings that cables are plugged into, by their name in the links (`room:Overhead outlets`) */
  readonly outlets: Readonly<Record<PortRef, SocketRow>>;
  /** Wall sockets where cables come out of a duct, by the id of the duct */
  readonly wallSockets: Readonly<Record<string, readonly SocketRow[]>>;
  /** Routes that lead outside, taken by every link to an `@` end or to a fitting without sockets */
  readonly exits: readonly string[];
}

export interface RoomPlan {
  readonly id: string;
  /** The model of the shell: walls, floor, fixed fittings */
  readonly shell: string;
  readonly at: Vec3;
  readonly turn: number;
}

export interface RackPlan {
  readonly id: string;
  readonly room: string;
  readonly at: Vec3;
  readonly turn: number;
  readonly label: string;
  /** Rack units it holds, counted from 0 at the bottom */
  readonly height: number;
  /** Outside width, meters. Absent means 0.6 */
  readonly width?: number;
  /** A closed cabinet is seen through its door only and gets no cables */
  readonly closed: boolean;
  readonly units: readonly RackUnit[];
}

export interface RackUnit {
  readonly part: PartKey;
  readonly model: string;
  /** The lowest rack unit it fills. Its height comes from the parts catalog. */
  readonly u: number;
  readonly color?: string;
}

/** Everything that is not a rack unit: desk equipment, lamps, props, parts mounted in a rack or on a shelf */
export interface PlacedItem {
  readonly part: PartKey;
  readonly model: string;
  readonly room: string;
  /** Position is measured from this part or rack when given, else from the room */
  readonly on?: PartKey;
  readonly at: Vec3;
  readonly rot: Vec3;
  /** Scenery without connectors or behavior */
  readonly prop?: boolean;
  /** Its light or shadow is baked: moving it makes the light of the room out of date */
  readonly baked?: boolean;
  /** Flipped left to right in its own axes: the other leaf of a double door */
  readonly mirrored?: boolean;
  /** The part outside that it can replace (`buc.A`) */
  readonly spare?: string;
}

export type CableKind = 'data' | 'tx' | 'power' | 'waveguide' | 'rx' | 'ref' | 'control' | 'lan' | 'stack' | 'fiber' | 'rf' | 'dc' | 'ground' | 'video' | 'usb' | 'audio' | 'probe';

export interface CableLink {
  readonly id: string;
  readonly from: PortRef;
  readonly to: PortRef;
  readonly kind: CableKind;
  /** What it carries, in the words shown to the player */
  readonly carries: string;
  /** The two connectors screw together: there is no cable to draw */
  readonly joined?: boolean;
  /** Hand-placed points the cable must pass, in the room. Rarely needed. */
  readonly via?: readonly Vec3[];
}

/** A way made for cables. A cable goes to the nearest one that takes its kind and follows it. */
export interface CableRoute {
  readonly id: string;
  readonly room: string;
  /** The rack, rack unit or item it moves with; `path` is then measured from that */
  readonly on?: PartKey;
  /** `pass` is an opening that cables go through: one point is enough */
  readonly type: 'tray' | 'ladder' | 'lacing' | 'pass' | 'duct' | 'floor';
  readonly path: readonly Vec3[];
  /** Which way the opening of a one-point `pass` faces */
  readonly out?: Vec3;
  readonly width: number;
  readonly depth: number;
  readonly kinds: readonly CableKind[];
  /** Routes a cable can cross to from here, also in another room. Naming it on one side is enough. */
  readonly joins?: readonly string[];
  /** Only cables with an end on one of these connectors take it. Without this, every cable of its kinds may. */
  readonly ports?: readonly PortRef[];
}

export interface OutsideEnd {
  readonly name: string;
  readonly where: string;
  readonly model?: string;
}

/** A place the player can go to with one click */
export interface Spot {
  readonly id: string;
  readonly room: string;
  readonly name: string;
  readonly eye: Vec3;
  readonly look: Vec3;
  /** The part it is for, so clicking the part goes there */
  readonly part?: PartKey;
}

/** What the parts catalog knows about a model. Made from the model files, never written by hand. */
/** Two corners of a box, from the origin of the model, mm */
export type Solid = readonly [low: Vec3, high: Vec3];

export interface PartType {
  readonly model: string;
  readonly title: string;
  /** Width, height, depth, meters */
  readonly size: Vec3;
  /** Rack units it fills; absent when it does not go in a rack */
  readonly rackUnits?: number;
  /** What cables have to go around, from the surface of the model; absent where the whole box is solid or nothing gets near */
  readonly solids?: readonly Solid[];
  readonly ports: readonly PortType[];
}

export interface PortType {
  readonly label: string;
  /** From the origin of the model, meters */
  readonly at: Vec3;
  /** The way a plug points out of it, unit length */
  readonly out: Vec3;
  readonly connector: ConnectorId;
  /** `plug` has the pins or goes in, `socket` takes them, `none` where both halves are alike or wires are clamped */
  readonly gender: Gender;
  /** What may run here. Empty where the maker reserves the connector or a cable only passes through. */
  readonly signals: readonly SignalId[];
  /** Absent means both ways */
  readonly direction?: 'in' | 'out' | 'both';
  readonly ohms?: number;
  /** How many cables it takes. Absent means one. */
  readonly capacity?: number;
}

export type Gender = 'plug' | 'socket' | 'none';

/** A connector on a unit, or the plug of a cable. Of the IEC pairs, the odd one is the outlet or the plug that goes on an inlet. */
export type ConnectorId =
  | 'rj45'
  | 'rj11'
  | 'dsub9'
  | 'dsub15'
  | 'dsub25'
  | 'dsub37'
  | 'dsub50'
  | 'hssi'
  | 'header-40'
  | 'sma'
  | 'bnc'
  | 'n'
  | 'f'
  | 'cpr137'
  | 'cpr229'
  | 'wr75'
  | 'round-flange'
  | 'iec-c14'
  | 'iec-c13'
  | 'iec-c19'
  | 'iec-c20'
  | 'nema-5-15r'
  | 'nema-l21-30r'
  | 'nema-5-20r'
  /** The wall outlet of Ireland (IS 401, the same pins as BS 1363) */
  | 'bs-1363'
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
  | 'circular-3'
  | 'circular-4'
  | 'circular-6'
  | 'circular-9'
  | 'circular-10'
  | 'circular-19'
  | 'circular-23'
  /** A cabinet of breakers, wired by an electrician */
  | 'panel'
  /** The plate where cables leave the building: nothing is plugged in there */
  | 'bulkhead';

export type SignalId =
  | 'ethernet'
  | 'optical'
  | 'stack'
  | 'cellular'
  | 'rs232'
  | 'rs422'
  | 'rs485'
  | 'hssi'
  | 'asi'
  | 'usb'
  | 'gpib'
  | 'digital-iq'
  | 'mains-120'
  | 'mains-230'
  | 'mains-208'
  | 'dc'
  | 'ground'
  | 'if-l-band'
  | 'rf-c-band'
  | 'rf-ku-band'
  | 'gps'
  | 'ref-10mhz'
  | '1pps'
  | 'video'
  | 'audio'
  | 'infrared'
  | 'phone'
  | 'resolver'
  | 'compass'
  | 'antenna-sensors'
  | 'limit-switches'
  | 'motor-drive'
  | 'hand-control'
  | 'signal-level'
  | 'switch-control'
  | 'parallel-io'
  | 'alarm-contacts'
  | 'shelf-link'
  | 'pair-link'
  | 'emergency-off'
  | 'mixer'
  | 'noise-source'
  | 'trigger'
  | 'analog'
  | 'probe-power';

export type PartsCatalog = Readonly<Record<string, PartType>>;

/** A cable as built. Lengths and loss are for show: they never feed the simulation. */
export interface RoutedCable {
  readonly id: string;
  readonly kind: CableKind;
  readonly points: readonly Vec3[];
  readonly lengthM: number;
}

/** Something about a laid cable that needs looking at */
export interface CableWarning {
  readonly cable: string;
  readonly reason: string;
  /** The other cable or body, where two things are in each other's way */
  readonly other?: string;
  /** Where, in station coordinates */
  readonly at?: Vec3;
}

/** Percent of width x depth that is taken at the fullest place of each route */
export type CableFill = Readonly<Record<string, number>>;
