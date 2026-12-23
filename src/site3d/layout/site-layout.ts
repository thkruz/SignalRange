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
  readonly rooms: readonly RoomPlan[];
  readonly racks: readonly RackPlan[];
  readonly items: readonly PlacedItem[];
  readonly cables: readonly CableLink[];
  readonly outside: Readonly<Record<string, OutsideEnd>>;
  readonly spots: readonly Spot[];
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

export type CableKind = 'data' | 'tx' | 'power' | 'waveguide' | 'rx' | 'ref' | 'control' | 'lan' | 'stack' | 'fiber' | 'rf' | 'dc' | 'ground' | 'video' | 'usb';

export interface CableLink {
  readonly id: string;
  readonly from: PortRef;
  readonly to: PortRef;
  readonly kind: CableKind;
  /** What it carries, in the words shown to the player */
  readonly carries: string;
  /** Hand-placed points the cable must pass, in the room. Rarely needed. */
  readonly via?: readonly Vec3[];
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
export interface PartType {
  readonly model: string;
  readonly title: string;
  /** Width, height, depth, meters */
  readonly size: Vec3;
  /** Rack units it fills; absent when it does not go in a rack */
  readonly rackUnits?: number;
  readonly ports: readonly PortType[];
}

export interface PortType {
  readonly label: string;
  /** From the origin of the model, meters */
  readonly at: Vec3;
  /** The way a plug points out of it, unit length */
  readonly out: Vec3;
}

export type PartsCatalog = Readonly<Record<string, PartType>>;

/** A cable as built. Lengths and loss are for show: they never feed the simulation. */
export interface RoutedCable {
  readonly id: string;
  readonly kind: CableKind;
  readonly points: readonly Vec3[];
  readonly lengthM: number;
}
