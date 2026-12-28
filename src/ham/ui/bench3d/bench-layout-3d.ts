/**
 * @file bench-layout-3d - Where everything on the 3D bench is
 * @description Turns the bench model's lists into places: parts on the bench top, parts plugged into parts, cable ends in
 * jacks or lying loose, and the cables between them along the routes of the room. Pure; meters, in the axes of the room.
 */

import type { AntennaPlace, HamDeviceKind, PortDef } from '@app/ham/ham-types';
import type { PortRef } from '@app/ham/station/station-physical';
import { plugFor } from '@app/site3d/cables/connectors';
import { layPlaced, type PlacedInput, placedInput } from '@app/site3d/cables/placed-input';
import { arc, behind, bend, feedLine, follow, type Tip } from '@app/site3d/cables/quick-form';
import { type CableEnd, type CablePlan, CableRouter, type CableRun } from '@app/site3d/cables/route-cables';
import type { Body } from '@app/site3d/cables/space';
import { add, type Pose, turned, turnOf, unit } from '@app/site3d/layout/pose';
import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import type { Point, SeatLink } from '../bench/bench-model';
import { modelFor, type PartModel, type PartPort, ROUTED_AS, stood } from './bench-models';
import { mateOf } from './mates';
import { type BenchPlace, EQUIPMENT } from './places';
import { ANTENNA_KIT, type AntennaSet, bootEnd, type DipolePose, dipoleAxis, dipoleHead } from './sdr-parts';

export interface BenchPartInput extends AntennaSet {
  id: string;
  kind: HamDeviceKind;
  profileId?: string;
  label: string;
  ports: readonly PortDef[];
  isOn: boolean;
  antennaKind?: string;
  /** It is an antenna in the yard: its lead is at the wall plate */
  isOutside?: boolean;
  /** Where the simulation has the antenna */
  antennaPlace?: AntennaPlace;
  /** Names of the lamps of the model that are lit */
  lit?: readonly string[];
}

export interface CableEndInput {
  side: 'a' | 'b';
  plug: PortRef;
  /** The connector it is in, null when it is loose */
  mate: PortRef | null;
  connId: string | null;
  family: PortDef['family'];
  gender?: PortDef['gender'];
}

export interface BenchInput {
  parts: readonly BenchPartInput[];
  /** Which part is held up by which */
  seats: ReadonlyMap<string, SeatLink>;
  /** Where the player put parts: x and z of the room */
  pins: ReadonlyMap<string, Point>;
  /** Where loose cable ends were left, by `<cable>:<side>` */
  loose: ReadonlyMap<string, Point>;
  cables: readonly { id: string; ends: readonly CableEndInput[] }[];
  links: readonly { id: string; a: PortRef; b: PortRef; seated: boolean }[];
  /** Supply leads, from the supply to what it feeds */
  dcLeads?: readonly { from: PortRef; to: PortRef }[];
  /** An antenna is in the player's hands: the places it can go are marked */
  places?: readonly AntennaPlace[];
  /** The plug that hangs from the pointer */
  pulled?: PulledPlug | null;
}

export interface PulledPlug {
  /** The loose plug that is pulled along, or the connector that a new cable comes from */
  plug: PortRef;
  at: Vec3;
  /** It is shown in this connector, which it fits */
  into: PortRef | null;
}

export interface PlacedPart {
  id: string;
  label: string;
  model: PartModel;
  at: Vec3;
  /** Degrees around the vertical */
  yaw: number;
  isOn: boolean;
  lit?: readonly string[];
  antennaPlace?: AntennaPlace;
  /** An antenna whose lead is away from it: the screw it stands on */
  seat?: Vec3;
}

/** A connector or a joint that can be clicked */
export interface PlacedJack {
  /** Id of the clickable thing: `port:<part>:<port>` or `conn:<connection>` */
  pick: string;
  at: Vec3;
  out: Vec3;
  radius: number;
  /** Clickable things it lies on */
  over: readonly string[];
}

export interface PlacedPlug {
  pick: string;
  at: Vec3;
  out: Vec3;
  family: PortDef['family'];
  gender?: PortDef['gender'];
  /** Model of this plug, when its family has none */
  model?: string;
}

/** A place an antenna can be set down, while one is carried */
export interface PlacedMark {
  place: AntennaPlace;
  at: Vec3;
  /** Middle of its name, to the right of and over the mark, before the mark is scaled */
  tag: readonly [number, number];
}

export interface PlacedCable {
  id: string;
  radius: number;
  runs: readonly CableRun[];
  plugs: readonly PlacedPlug[];
  /** It belongs to a part and is not a thing of its own to click */
  isFixed?: boolean;
  /** It goes to an antenna away from the bench, on a way of its own */
  isFeed?: boolean;
}

export interface BenchState {
  parts: readonly PlacedPart[];
  jacks: readonly PlacedJack[];
  cables: readonly PlacedCable[];
  marks: readonly PlacedMark[];
}

/** From the wall plate to the plug the bench lead screws onto, for an antenna up the mast */
export const MAST_PIGTAIL = 0.075;

/** Width and height of the name of a mark, meters */
export const TAG_SIZE = [0.15, 0.045] as const;
const TAG_OVER = [0, 0.09] as const;
/** The place on the bench is at the left edge of the picture */
const TAG_INWARD = [0.04, 0.09] as const;
/** The sill is at the top of the picture from the bench and in shadow below, so its name is on it beside the ring */
const TAG_BESIDE = [-0.165, -0.03] as const;

/** From the wall plate to the jack the bench cable screws onto, for an antenna in the yard */
export const OUTSIDE_PIGTAIL = 0.11;
/** Higher or lower than this from the top of the bench, a part is on the wall or on the shelf and stays there, meters */
const OFF_BENCH = 0.1;
/** Pick of a plug that cannot be pulled */
const FIXED = 'fixed:';
const isFixedLead = (id: string): boolean => id.startsWith(FIXED);

export const placePick = (place: AntennaPlace): string => `place:${place}`;
export const devPick = (id: string): string => `dev:${id}`;
export const connPick = (id: string): string => `conn:${id}`;
export const portPick = ({ deviceId, portId }: PortRef): string => `port:${deviceId}:${portId}`;

/** A plug that is not pushed or screwed home stands out this far, meters */
const LOOSE_GAP = 0.0025;
/** A loose cable end lies this far from the jack it came out of */
const PULLED = 0.05;
/** Up to this height over the top of the bench a plug belongs to something that stands on it, meters */
const ON_BENCH = 0.25;
/** Thickness of the top of the bench, mm */
const WOOD = 40;
/** A plug with its boot */
const PLUG_LENGTH = 0.045;
/** Height of a plug that lies on the bench */
const LYING = 0.0095;
const EDGE = 0.04;
/** Nearer than this to the receiver's plug, no route takes the antenna's cable past the antenna itself */
const ANTENNA_CLEAR = 0.15;
/** Where a cable end that was never plugged in may lie, as parts of the way from the middle of the top to its edges */
const LOOSE_SPOTS: readonly (readonly [number, number])[] = [
  [0.9, 0.1],
  [0.9, 0.7],
  [0.55, 0.7],
  [0.3, 0.7],
  [0.05, 0.7],
];
/** Air between a loose cable and what stands on the bench */
const CLEAR_MM = 15;
/** Free places on the bench top, x and z from the middle of its top, for parts the room has no place for */
const WALL_GAP = 0.03;
const FREE_SPOTS: readonly (readonly [number, number])[] = [
  [0.7, -0.07],
  [0.62, 0.08],
  [0.42, 0.24],
  [-0.42, 0.15],
  [-0.65, 0.18],
  [-0.42, -0.1],
  [0.2, 0.25],
  [-0.68, -0.05],
];

/** Middle of the bench */
const NOWHERE = [0, 0] as const;
/** Radius of the cable from an antenna to the bench, meters */
const FEED_RADIUS = 0.0031;

const PULLED_ID = `${FIXED}pulled`;
/** A plug in the hand points up, and its cable leaves it downward and toward the other end */
function hanging(at: Vec3, far: Vec3): Vec3 {
  const [x, z] = [far[0] - at[0], far[2] - at[2]];
  const away = Math.hypot(x, z) || 1;

  return unit([x / away, -0.9, z / away]);
}
const minus = ([x, y, z]: Vec3): Vec3 => [-x, -y, -z];
const yawTurn = (yaw: number): Pose['turn'] => turnOf([0, yaw, 0]);
const bearing = (v: Vec3): number => (Math.atan2(v[0], v[2]) * 180) / Math.PI;

export class BenchSpace {
  private readonly router_ = new CableRouter();
  private readonly top_: Vec3;
  private readonly half_: readonly [number, number];
  /** Solid things of the room that stand on the bench, mm */
  private readonly bodies_: Body[];
  /** Where each cable end was plugged in last: it falls next to that */
  private readonly fell_ = new Map<string, Point>();
  /** The connector each cable end was last in */
  private readonly pulledFrom_ = new Map<string, { at: Vec3; out: Vec3 }>();
  private placed_ = new Map<string, PlacedPart>();
  /** What the plug on a fixed lead is in, by its pick */
  private leadsIn_ = new Map<string, PortRef>();
  /** The last routing, for checks */
  routeMs = 0;

  constructor(
    readonly place: BenchPlace,
    /** Items of the layout that stand for something on the bench are left out of the scenery */
    private readonly taken_: ReadonlySet<string> = new Set()
  ) {
    const { layout, catalog, bench } = place;
    const table = layout.items.find((i) => i.part === bench);
    const size = table && catalog[table.model]?.size;
    if (!table || !size) throw new Error(`The room has no "${bench}"`);
    this.top_ = add(table.at, [0, size[1], 0]);
    this.half_ = [size[0] / 2, size[2] / 2];
    this.bodies_ = this.scenery().flatMap((item) => {
      const s = catalog[item.model]?.size;
      if (!s || item.on || Math.abs(item.at[1] - this.top_[1]) > 0.02) return [];

      return [
        {
          key: item.part,
          low: [(item.at[0] - s[0] / 2) * 1000, item.at[1] * 1000, (item.at[2] - s[2] / 2) * 1000],
          high: [(item.at[0] + s[0] / 2) * 1000, (item.at[1] + s[1]) * 1000, (item.at[2] + s[2] / 2) * 1000],
        } as Body,
      ];
    });
  }

  /** What stands in the room and is not a bench object of the mission */
  scenery(): SiteLayout['items'] {
    const { layout, room } = this.place;

    return layout.items.filter((i) => i.room === room && !this.taken_.has(i.part));
  }

  /** Items of the layout that are not scenery: bench objects of this mission, and equipment it does not use */
  static takenBy(place: BenchPlace, parts: readonly BenchPartInput[]): Set<string> {
    const models = new Set(parts.map((p) => modelFor(p, place.catalog).model));

    return new Set([...place.spare, ...place.layout.items.filter((i) => i.room === place.room && models.has(i.model)).map((i) => i.part)]);
  }

  get height(): number {
    return this.top_[1];
  }

  /** The edge of the bench top at the wall, z of the room */
  get back(): number {
    return this.top_[2] - this.half_[1];
  }

  /** Whether the connector is a plug on a lead of its own */
  hasLead(ref: PortRef): boolean {
    return this.leadOf_(ref) !== undefined;
  }

  /** Keep a wanted place on the bench top */
  clamp({ x, y }: Point): Point {
    const [w, d] = this.half_;
    const [cx, , cz] = this.top_;

    return { x: Math.max(cx - w + EDGE, Math.min(cx + w - EDGE, x)), y: Math.max(cz - d + EDGE, Math.min(cz + d - EDGE, y)) };
  }

  /** Where a part is now, x and z of the room */
  where(id: string): Point | null {
    const p = this.placed_.get(id);

    // An antenna on the sill or up the mast is not slid along the bench
    return p && (p.antennaPlace ?? 'bench') === 'bench' && Math.abs(p.at[1] - this.top_[1]) < OFF_BENCH ? { x: p.at[0], y: p.at[2] } : null;
  }

  /** Whether `id`, with all that is plugged into it, would lie at `at` with a gap to everything else on the bench top */
  isClear(id: string, at: Point, seats: ReadonlyMap<string, { parentId: string }>): boolean {
    const own = this.placed_.get(id);
    if (!own) return true;
    const rides = (x: string): boolean => {
      const parent = seats.get(x)?.parentId;

      return x === id || (parent !== undefined && rides(parent));
    };
    const [dx, dz] = [(at.x - own.at[0]) * 1000, (at.y - own.at[2]) * 1000];
    const onTop = [...this.placed_.values()].filter((p) => Math.abs(p.at[1] - this.top_[1]) < OFF_BENCH);
    const others = [...this.bodies_, ...onTop.filter((p) => !rides(p.id)).map((p) => this.outlineOf(p))];

    return onTop
      .filter((p) => rides(p.id))
      .map((p) => this.outlineOf(p))
      .every(({ low, high }) =>
        others.every((o) => low[0] + dx > o.high[0] + CLEAR_MM || high[0] + dx < o.low[0] - CLEAR_MM || low[2] + dz > o.high[2] + CLEAR_MM || high[2] + dz < o.low[2] - CLEAR_MM)
      );
  }

  /** What a part takes up where it is drawn: a model need not have its middle at its place (the laptop has its hinge there) */
  outlineOf(part: PlacedPart): Body {
    const { model, at, yaw } = part;
    const solids = model.model === null || model.tilt ? undefined : this.place.catalog[model.model]?.solids;
    const body = bodyOf(part);
    if (!solids?.length) return body;
    const corners = solids.flatMap(([low, high]) => [low[0], high[0]].flatMap((x) => [low[2], high[2]].map((z) => turned(yawTurn(yaw), [x, 0, z]))));
    const span = (i: 0 | 2): [number, number] => [Math.min(...corners.map((c) => c[i])) + at[i] * 1000, Math.max(...corners.map((c) => c[i])) + at[i] * 1000];
    const [[x0, x1], [z0, z1]] = [span(0), span(2)];

    return { ...body, low: [x0, body.low[1], z0], high: [x1, body.high[1], z1] };
  }

  /** Whether `id` can stand at `at` with the antenna still clear of the receiver's plug */
  hasCableRoom(id: string, at: Point, kindOf: (id: string) => string | undefined): boolean {
    const kind = kindOf(id);
    if (kind !== 'antenna' && kind !== 'sdr') return true;
    const own = this.placed_.get(id);

    return [...this.placed_.values()].every((other) => {
      if (kindOf(other.id) !== (kind === 'sdr' ? 'antenna' : 'sdr') || !own) return true;
      const [sdr, antenna] = kind === 'sdr' ? [own, other] : [other, own];
      const plug = [...sdr.model.ports].find(([, p]) => p.family === 'SMA' || p.family === 'MCX');
      const jack = plug && this.jackOf({ deviceId: sdr.id, portId: plug[0] });
      if (!jack) return true;
      // Where the two would be with the moved one at `at`
      const [dx, dy] = [at.x - own.at[0], at.y - own.at[2]];
      const [px, py] = sdr === own ? [jack.at[0] + dx, jack.at[2] + dy] : [jack.at[0], jack.at[2]];
      const [ax, ay] = antenna === own ? [at.x, at.y] : [antenna.at[0], antenna.at[2]];

      return Math.hypot(ax - px, ay - py) >= ANTENNA_CLEAR;
    });
  }

  /** A connector in the room; undefined when the part is not placed */
  jackOf(ref: PortRef): { at: Vec3; out: Vec3; radius: number; family: PortDef['family'] } | undefined {
    const part = this.placed_.get(ref.deviceId);
    const port = part?.model.ports.get(ref.portId);
    if (!part || !port) return undefined;
    const turn = yawTurn(part.yaw);
    if (port.lead) {
      const into = this.leadsIn_.get(portPick(ref));
      const jack = into && this.jackOf(into);
      const [x, , z] = add(part.at, turned(turn, port.at));
      const { at, out } = jack ? { at: jack.at, out: minus(jack.out) } : { at: [x, this.top_[1] + LYING, z] as Vec3, out: turned(turn, port.out) };

      return { at, out, radius: port.radius, family: port.family };
    }

    return { at: add(part.at, turned(turn, port.at)), out: turned(turn, port.out), radius: port.radius, family: port.family };
  }

  layOut(input: BenchInput): BenchState {
    const { state, lay } = this.quick(input, []);
    const start = performance.now();
    const plan = layPlaced(this.router_, placedInput(lay));
    this.routeMs = performance.now() - start;

    return this.routed(state, plan);
  }

  /**
   * Everything in its place at once, with a simple form for the cables that moved: the form `before` bent to where the
   * ends are now, or an arc. `lay` is what the full routes are made from, and `routed` puts them in.
   */
  quick(input: BenchInput, before: readonly PlacedCable[]): { state: BenchState; lay: PlacedInput } {
    this.placeParts_(input);
    const known = new Map(before.map((c) => [c.id, c]));
    const cables = [...this.cables_(input), ...this.fixedLeads_(input), ...this.newCable_(input)].map(({ id, ends }): PlacedCable => {
      const plugs = ends.map(({ pick, at, out, family, gender, model }): PlacedPlug => ({ pick, at, out, family, gender, model }));
      const feed = this.feed_(id, input, plugs);
      if (feed) return { id, ...feed, plugs, isFeed: true };
      if (id === PULLED_ID) return { id, ...aboveWood(straight(plugs), this.top_[1]), plugs, isFixed: true };
      const old = known.get(id);

      return { id, ...((old && bent(old, plugs, this.top_[1])) ?? straight(plugs)), plugs, ...(isFixedLead(id) ? { isFixed: true } : {}) };
    });
    const state = { parts: [...this.placed_.values()], jacks: this.jacks_(input), cables, marks: this.marks_().filter((m) => input.places?.includes(m.place)) };

    return { state, lay: this.lay_(cables.filter((c) => !c.isFeed)) };
  }

  /** The state with the routes of the plan; a cable without a route keeps its arc */
  routed(state: BenchState, plan: CablePlan): BenchState {
    const runs = new Map(plan.cables.map((c) => [c.id, { runs: c.runs, radius: c.radiusM }]));

    return {
      ...state,
      cables: state.cables.map((c) => (c.isFeed || c.id === PULLED_ID ? c : { id: c.id, ...(runs.get(c.id) ?? straight(c.plugs, [])), plugs: c.plugs, isFixed: c.isFixed })),
    };
  }

  /** The way that the place has for the cable of an antenna */
  private wayTo_({ deviceId }: PortRef): readonly Vec3[] | undefined {
    return this.place.feeds?.[this.placed_.get(deviceId)?.model.model ?? ''];
  }

  /** A cable to an antenna that stands away from the bench: along the way the place has for it, then to its other plug */
  private feed_(id: string, { cables }: BenchInput, plugs: readonly PlacedPlug[]): Pick<PlacedCable, 'runs' | 'radius'> | undefined {
    const ends = cables.find((c) => c.id === id)?.ends ?? [];
    const far = ends.findIndex(({ mate }) => mate && this.wayTo_(mate));
    const mate = ends[far]?.mate;
    const way = mate && this.wayTo_(mate);
    if (!way || plugs.length !== 2) return undefined;
    const [antenna, other] = [plugs[far], plugs[1 - far]];
    const points = [antenna.at, ...feedLine(outOf(antenna), way, outOf(other)), other.at];

    return { runs: [{ points: far === 0 ? points : points.reverse(), ends: cableEnds(plugs) }], radius: FEED_RADIUS };
  }

  private marks_(): PlacedMark[] {
    if (!this.place.antenna) return [];
    const { sill, mast } = this.place.antenna;

    return [
      { place: 'bench', at: this.benchAntenna_(), tag: TAG_INWARD },
      { place: 'sill', at: sill, tag: TAG_BESIDE },
      { place: 'mast', at: mast.mark, tag: TAG_OVER },
    ];
  }

  private benchAntenna_(): Vec3 {
    const [x, z] = this.place.antenna?.bench ?? NOWHERE;

    return add(this.top_, [x, 0, z]);
  }

  /** The telescopic antenna stands where the simulation says it is */
  private antennaPose_(part: BenchPartInput, model: PartModel, pin: Point | undefined): Pick<PlacedPart, 'at' | 'yaw' | 'model' | 'seat' | 'antennaPlace'> {
    const antennaPlace = part.antennaPlace ?? 'bench';
    if (!this.place.antenna) return { at: this.benchAntenna_(), yaw: 0, model, antennaPlace };
    const { sill, mast } = this.place.antenna;
    if (antennaPlace === 'mast') {
      // Its lead comes in through the wall plate; the rest of the way to the mast is the room's own cable
      const jack = this.wallJack_(mast.wall);
      const ports = new Map([...model.ports].map(([id, p]) => [id, { ...p, at: [0, 0, 0] as Vec3 }]));
      const at = add(jack.at, [jack.out[0] * MAST_PIGTAIL, jack.out[1] * MAST_PIGTAIL, jack.out[2] * MAST_PIGTAIL]);

      return { at, yaw: bearing(jack.out), model: { ...model, size: [0.01, 0.01, 0.01], ports }, seat: mast.seat, antennaPlace };
    }
    const [bx, by, bz] = this.benchAntenna_();
    const at: Vec3 = antennaPlace === 'sill' ? sill : pin ? [pin.x, by, pin.y] : [bx, by, bz];

    return { at, yaw: 0, model, antennaPlace };
  }

  /** A dipole stands where its elements clear the walls; on the sill it has no room to move */
  private dipolePose_(part: Pick<BenchPartInput, 'antennaPlace'>, pose: DipolePose, at: Vec3): Pick<PlacedPart, 'at' | 'yaw' | 'antennaPlace'> {
    const { antennaPlace } = part;
    if (!this.place.antenna) return { at, yaw: 0, antennaPlace };
    const { sill, walls } = this.place.antenna;
    if (antennaPlace === 'sill') return { at: sill, yaw: 0, antennaPlace };
    const { back, side } = walls;
    const reach = pose.orientation === 'vertical' ? 0 : Math.max(...pose.elementsM);
    const [x, , z] = dipoleAxis(pose).map((v) => Math.abs(v) * reach + WALL_GAP);
    const clear = this.clamp({ x: Math.max(x - side, Math.min(side - x, at[0])), y: Math.max(back + z, at[2]) });

    return { at: [clear.x, at[1], clear.y], yaw: 0, antennaPlace };
  }

  /** Why a dipole set like this cannot stand there, for the player; null when it can */
  noRoomFor(pose: DipolePose, place: AntennaPlace): string | null {
    if (!this.place.antenna) return null;
    const { sill, walls } = this.place.antenna;
    const { back, side, top } = walls;
    const isUpright = pose.orientation === 'vertical';
    const { at } = this.dipolePose_({ antennaPlace: place }, pose, place === 'sill' ? sill : this.benchAntenna_());
    if (isUpright) return at[1] + dipoleHead(pose) + pose.elementsM[0] > top - WALL_GAP ? 'The antenna would hit the ceiling. Make the elements shorter, or put them level.' : null;
    const [x, , z] = dipoleAxis(pose).map((v) => Math.abs(v) * Math.max(...pose.elementsM));
    if (at[2] - z < back) {
      return place === 'sill'
        ? 'The window is in the way: the arms would go through the glass. Put the antenna on the bench to point it like this.'
        : 'The arms would hit the wall behind the bench. Make them shorter.';
    }

    return Math.abs(at[0]) + x > side ? 'The arms would hit the wall at the side. Make them shorter.' : null;
  }

  private wallJack_({ part, port }: { part: string; port: string }): { at: Vec3; out: Vec3 } {
    const { layout, catalog } = this.place;
    const item = layout.items.find((i) => i.part === part);
    const found = item && catalog[item.model]?.ports.find((p) => p.label === port);
    if (!item || !found) throw new Error(`The room has no "${part}:${port}"`);
    const turn = turnOf(item.rot);

    return { at: add(item.at, turned(turn, found.at)), out: turned(turn, found.out) };
  }

  private placeParts_({ parts, seats, pins, links }: BenchInput): void {
    const { layout, catalog } = this.place;
    const byId = new Map(parts.map((p) => [p.id, p]));
    const used = new Set<string>();
    this.placed_ = new Map();
    this.leadsIn_ = new Map(links.flatMap((l) => [[portPick(l.a), l.b] as const, [portPick(l.b), l.a] as const]));
    let spare = 0;
    const [cx, y, cz] = this.top_;
    const isAntennaOut = parts.some((p) => p.kind === 'antenna' && (p.antennaPlace ?? 'bench') === 'bench' && modelFor(p, catalog).model === ANTENNA_KIT);
    const [ax, , az] = this.benchAntenna_();
    const spots = FREE_SPOTS.map(([x, z]): readonly [number, number] => [cx + x, cz + z]).filter(([x, z]) => !isAntennaOut || Math.hypot(x - ax, z - az) > 0.2);
    const home = (model: PartModel): { at: Vec3; yaw: number } => {
      if (model.isOutside && this.place.outside) {
        const { at, out } = this.wallJack_(this.place.outside);

        return { at: add(at, [out[0] * OUTSIDE_PIGTAIL, out[1] * OUTSIDE_PIGTAIL, out[2] * OUTSIDE_PIGTAIL]), yaw: bearing(out) };
      }
      const item =
        model.model === null
          ? undefined
          : layout.items.find((i) => i.model === model.model && i.room === this.place.room && !used.has(i.part) && (i.part.startsWith(EQUIPMENT) || Math.abs(i.at[1] - y) < 0.05));
      if (item) {
        used.add(item.part);

        return { at: item.at, yaw: item.rot[1] };
      }
      const [x, z] = spots[spare++ % spots.length];

      return { at: [x, y, z], yaw: 0 };
    };
    const place = (part: BenchPartInput): PlacedPart => {
      const done = this.placed_.get(part.id);
      if (done) return done;
      const lying = modelFor(part, catalog);
      const seat = seats.get(part.id);
      const parent = seat && byId.get(seat.parentId);
      // Its home is taken either way, so nothing jumps when it comes off
      const own = home(lying);
      const pin = Math.abs(own.at[1] - y) < OFF_BENCH ? pins.get(part.id) : undefined;
      let pose = pin ? { at: [pin.x, y, pin.y] as Vec3, yaw: own.yaw } : own;
      let model = lying;
      if (seat && parent) {
        place(parent);
        const jack = this.jackOf({ deviceId: seat.parentId, portId: seat.host });
        // On a connector that points up, such as the top of a handheld, it stands on end
        if (jack && jack.out[1] > 0.99) model = stood(lying, seat.own);
        const port = model.ports.get(seat.own);
        if (jack && port) {
          const yaw = Math.abs(port.out[1]) > 0.99 ? own.yaw : bearing(jack.out) + 180 - bearing(port.out);
          const gap = links.find((l) => l.id === seat.connId)?.seated === false ? LOOSE_GAP : 0;
          const back = turned(yawTurn(yaw), port.at);
          pose = { at: add(add(jack.at, [jack.out[0] * gap, 0, jack.out[2] * gap]), [-back[0], -back[1], -back[2]]), yaw };
        }
      }
      const placed: PlacedPart = {
        id: part.id,
        label: part.label,
        model,
        ...pose,
        ...(model.model === ANTENNA_KIT ? this.antennaPose_(part, model, pin) : {}),
        ...(model.dipole ? this.dipolePose_(part, model.dipole, pose.at) : {}),
        isOn: part.isOn,
        lit: part.lit,
      };
      this.placed_.set(part.id, placed);

      return placed;
    };
    for (const part of parts) place(part);
  }

  private jacks_({ parts, links }: BenchInput): PlacedJack[] {
    const busy = new Map(links.flatMap((l) => [[portPick(l.a), l] as const, [portPick(l.b), l] as const]));
    const onPart = (id: string): boolean => this.placed_.has(id);
    const free = parts.flatMap((p) =>
      p.ports.flatMap((port): PlacedJack[] => {
        const ref = { deviceId: p.id, portId: port.id };
        // The plug on a fixed lead is drawn, and clicked, as a plug
        const jack = busy.has(portPick(ref)) || this.leadOf_(ref) ? undefined : this.jackOf(ref);

        return jack ? [{ pick: portPick(ref), at: jack.at, out: jack.out, radius: jack.radius, over: [devPick(p.id)] }] : [];
      })
    );
    const joints = links.flatMap((l): PlacedJack[] => {
      const jack = onPart(l.a.deviceId) && onPart(l.b.deviceId) && !this.leadOf_(l.a) && !this.leadOf_(l.b) ? this.jackOf(l.a) : undefined;

      return jack ? [{ pick: connPick(l.id), at: jack.at, out: jack.out, radius: jack.radius + 0.004, over: [devPick(l.a.deviceId), devPick(l.b.deviceId)] }] : [];
    });

    return [...free, ...joints];
  }

  /**
   * Where a cable end lies that was never plugged in: in front, or where the cable from `far` crosses nothing that stands
   * on the bench
   */
  private freeEnd_(side: 'a' | 'b', far: Vec3 | undefined): Point {
    const [cx, , cz] = this.top_;
    const first = { x: cx + (side === 'a' ? 0.4 : 0.55), y: cz + 0.26 };
    if (!far) return first;
    const things = this.standing_();
    const crossed = ({ x, y }: Point): number => things.filter(({ low, high }) => crosses(far[0] * 1000, far[2] * 1000, x * 1000, y * 1000, low, high)).length;
    const [w, d] = this.half_;
    const spots = [first, ...LOOSE_SPOTS.map(([x, z]): Point => ({ x: cx + x * w, y: cz + z * d }))];

    const cost = (spot: Point): number => crossed(spot) + (this.isInView_(spot, far, things) ? 0 : 100);

    return spots.reduce((best, spot) => (cost(spot) < cost(best) ? spot : best));
  }

  /** What stands on the bench */
  private standing_(): Body[] {
    return [...this.bodies_, ...[...this.placed_.values()].filter((p) => Math.abs(p.at[1] - this.top_[1]) < OFF_BENCH).map(bodyOf)];
  }

  /**
   * Where a plug comes to rest when it is pulled out: at the nearest place to its connector where nothing stands on it or
   * hides it from the player at the bench. It keeps that place until it is plugged in again.
   */
  private falls_(key: string, far: Vec3 | undefined): Point | null {
    const jack = this.pulledFrom_.get(key);
    if (!jack) return null;
    const things = this.standing_();
    const first = { x: jack.at[0] + jack.out[0] * PULLED, y: jack.at[2] + jack.out[2] * PULLED + 0.02 };
    const rings = Array.from({ length: 24 }, (_, i) => i * 0.02).flatMap((r) =>
      // From straight in front of the connector around to both sides
      [90, 60, 120, 30, 150, 0, 180, -30, 210, -60, 240, -90].map((deg) => ({ x: first.x + r * Math.cos((deg * Math.PI) / 180), y: first.y + r * Math.sin((deg * Math.PI) / 180) }))
    );
    const spots = rings.map((p) => this.clamp(p));
    const rest = spots.find((p) => this.isInView_(p, far, things)) ?? spots[0];
    this.fell_.set(key, rest);

    return rest;
  }

  /** Whether a plug that lies there, with its cable leading to `far`, is clear of all things and in plain view from the bench */
  private isInView_(spot: Point, far: Vec3 | undefined, things: readonly Body[]): boolean {
    const eye = [...this.place.spots, ...this.place.layout.spots].find((s) => s.id === this.place.spot)?.eye;
    const [x, z] = far ? [far[0] - spot.x, far[2] - spot.y] : [0, -1];
    const long = Math.hypot(x, z) || 1;
    const back = { x: spot.x + (x / long) * PLUG_LENGTH, y: spot.y + (z / long) * PLUG_LENGTH };
    const mm = ({ x: px, y: pz }: Point): Vec3 => [px * 1000, (this.top_[1] + LYING) * 1000, pz * 1000];

    return things.every(
      ({ low, high }) =>
        !crosses(spot.x * 1000, spot.y * 1000, back.x * 1000, back.y * 1000, low, high) &&
        (!eye || [spot, back].every((p) => !hides([eye[0] * 1000, eye[1] * 1000, eye[2] * 1000], mm(p), low, high)))
    );
  }

  /** Where the plug in the hand is: in the connector it fits, or in the air. Null when `ref` is another plug. */
  private pulledTo_(ref: PortRef, { pulled }: BenchInput): { at: Vec3; out: Vec3 | null; family?: PortDef['family'] } | null {
    if (!pulled || portPick(pulled.plug) !== portPick(ref)) return null;

    return (pulled.into && this.jackOf(pulled.into)) ?? { at: pulled.at, out: null };
  }

  /** The cable that is being drawn from a connector to the pointer */
  private newCable_(input: BenchInput): { id: string; ends: End[] }[] {
    const ref = input.pulled?.plug;
    const from = ref && !this.hasLead(ref) ? this.jackOf(ref) : undefined;
    const to = ref && this.pulledTo_(ref, input);
    if (!from || !to) return [];
    const defOf = (r: PortRef): PortDef | undefined => input.parts.find((p) => p.id === r.deviceId)?.ports.find((p) => p.id === r.portId);
    const fits = (r: PortRef): PortDef['gender'] => {
      const gender = defOf(r)?.gender;

      return gender === 'plug' ? 'jack' : gender === 'jack' ? 'plug' : gender;
    };
    const { into } = input.pulled ?? {};

    return [
      {
        id: PULLED_ID,
        ends: [
          { pick: `${PULLED_ID}:0`, at: from.at, out: from.out, family: from.family, gender: fits(ref) },
          { pick: `${PULLED_ID}:1`, at: to.at, out: to.out ?? hanging(to.at, from.at), family: to.family ?? from.family, gender: fits(into ?? ref) },
        ],
      },
    ];
  }

  private cables_(input: BenchInput): { id: string; ends: End[] }[] {
    const { cables, loose } = input;

    return cables.map(({ id, ends }) => {
      const places = ends.map((e) => {
        const inHand = e.mate ? null : this.pulledTo_(e.plug, input);
        if (inHand) return { ...inHand, isInHand: true };
        const key = `${id}:${e.side}`;
        const jack = e.mate ? this.jackOf(e.mate) : undefined;
        if (jack) {
          this.pulledFrom_.set(key, jack);
          this.fell_.delete(key);

          return { at: jack.at, out: jack.out };
        }
        const far = ends.map((o) => o.mate && (this.wayTo_(o.mate)?.at(-1) ?? this.jackOf(o.mate)?.at)).find((at) => at) ?? undefined;
        const { x, y } = loose.get(key) ?? this.fell_.get(key) ?? this.falls_(key, far) ?? this.freeEnd_(e.side, far);

        return { at: [x, this.top_[1] + LYING, y] as Vec3, out: null };
      });

      return {
        id,
        ends: ends.map((e, i): End => {
          const { at, ...place } = places[i];
          const far = places[1 - i]?.at ?? [at[0], at[1], at[2] - 1];
          const out = place.out ?? ('isInHand' in place ? hanging(at, far) : null);
          const toward: Vec3 = [far[0] - at[0], 0, far[2] - at[2]];

          return {
            pick: e.connId && out ? connPick(e.connId) : portPick(e.plug),
            at,
            out: out ?? (Math.hypot(...toward) > 0.001 ? unit(toward) : [1, 0, 0]),
            family: e.family,
            gender: e.gender,
          };
        }),
      };
    });
  }

  private leadOf_({ deviceId, portId }: PortRef): PartPort['lead'] {
    return this.placed_.get(deviceId)?.model.ports.get(portId)?.lead;
  }

  /** The leads that are part of the equipment: from a part to its own plug, and from a supply to the radio */
  private fixedLeads_(input: BenchInput): { id: string; ends: End[] }[] {
    const { parts, links, dcLeads = [] } = input;
    const own = parts.flatMap((p) =>
      p.ports.flatMap((port) => {
        const ref = { deviceId: p.id, portId: port.id };
        const [lead, part, end] = [this.leadOf_(ref), this.placed_.get(p.id), this.jackOf(ref)];
        if (!lead || !part || !end) return [];
        const id = `${FIXED}${p.id}:${port.id}`;
        const turn = yawTurn(part.yaw);
        const link = links.find((l) => [l.a, l.b].some((r) => portPick(r) === portPick(ref)));
        const at = add(part.at, turned(turn, lead.at));
        const inHand = this.pulledTo_(ref, input);
        const [endAt, endOut] = inHand ? [inHand.at, inHand.out ?? hanging(inHand.at, at)] : [end.at, minus(end.out)];

        return [
          {
            id,
            ends: [
              { pick: `${id}:0`, at, out: turned(turn, lead.out), family: lead.family, gender: lead.gender, model: lead.plug },
              { pick: link ? connPick(link.id) : portPick(ref), at: endAt, out: endOut, family: port.family, gender: port.gender },
            ],
          },
        ];
      })
    );
    const supply = dcLeads.flatMap(({ from, to }) => {
      const [a, b] = [this.jackOf(from), this.jackOf(to)];
      const id = `${FIXED}${from.deviceId}:dc`;

      return a && b ? [{ id, ends: [a, b].map(({ at, out, family }, i): End => ({ pick: `${id}:${i}`, at, out, family, gender: 'genderless' })) }] : [];
    });

    const stood = parts.flatMap(({ id, isOn }) => {
      const lead = isOn ? this.place.supplies?.[this.placed_.get(id)?.model.model ?? ''] : undefined;
      const item = lead && this.scenery().find((i) => i.model === lead.from);
      const mate = lead && mateOf(lead.from, lead.out);
      const b = lead && this.jackOf({ deviceId: id, portId: lead.port });
      if (!item || !mate || !b || dcLeads.some((l) => l.to.deviceId === id)) return [];
      const turn = turnOf(item.rot);
      const a = { at: add(item.at, turned(turn, mate.at as unknown as Vec3)), out: turned(turn, mate.out as unknown as Vec3), family: b.family };

      return [{ id: `${FIXED}${id}:dc`, ends: [a, b].map(({ at, out, family }, i): End => ({ pick: `${FIXED}${id}:dc:${i}`, at, out, family, gender: 'genderless' })) }];
    });

    return [...own, ...supply, ...stood];
  }

  private wood_(): Body {
    const [[x, y, z], [w, d]] = [this.top_, this.half_];

    return { key: 'worktop', low: [(x - w) * 1000, y * 1000 - WOOD, (z - d) * 1000], high: [(x + w) * 1000, y * 1000, (z + d) * 1000] };
  }

  private lay_(all: readonly PlacedCable[]): PlacedInput {
    const cables = all.filter((c) => c.id !== PULLED_ID);
    const isOnBench = cables.every(({ plugs }) => plugs.every(({ at }) => at[1] < this.top_[1] + ON_BENCH && Math.abs(at[2] - this.top_[2]) < this.half_[1]));

    return {
      kind: 'placed',
      // Between two things on the bench a cable lies on the wood, not in the holders at the wall
      room: isOnBench ? { ...this.place.layout, routes: [] } : this.place.layout,
      cables: cables.map(({ id }) => ({ id, from: `${id}:0`, to: `${id}:1`, kind: 'rx', carries: 'Receive signal' })),
      ports: cables.flatMap(({ id, plugs }) =>
        plugs.map((p, i) => [`${id}:${i}`, { at: p.at, out: p.out, connector: ROUTED_AS[p.family] ?? 'sma', gender: 'socket', reach: stiffOf(p) }] as const)
      ),
      bodies: [this.wood_(), ...this.bodies_, ...[...this.placed_.values()].filter((p) => p.at[1] < this.top_[1] + OFF_BENCH).map(bodyOf)],
    };
  }
}

/** Whether the line between two points, seen from above, comes nearer than CLEAR_MM to a box */
function crosses(x0: number, z0: number, x1: number, z1: number, low: Vec3, high: Vec3): boolean {
  for (let i = 0; i <= 40; i++) {
    const [x, z] = [x0 + ((x1 - x0) * i) / 40, z0 + ((z1 - z0) * i) / 40];
    if (x > low[0] - CLEAR_MM && x < high[0] + CLEAR_MM && z > low[2] - CLEAR_MM && z < high[2] + CLEAR_MM) return true;
  }

  return false;
}

/** Whether a box stands between two points */
export function hides(from: Vec3, to: Vec3, low: Vec3, high: Vec3): boolean {
  let [start, end] = [0, 1];
  for (let i = 0; i < 3; i++) {
    const way = to[i] - from[i];
    if (Math.abs(way) < 1e-9) {
      if (from[i] < low[i] || from[i] > high[i]) return false;
      continue;
    }
    const [a, b] = [(low[i] - from[i]) / way, (high[i] - from[i]) / way];
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
  }

  return start < end;
}

/** The room a part takes up, for the router: its box around the way it is turned */
export function bodyOf({ id, model: { size }, at, yaw }: PlacedPart): Body {
  const [c, s] = [Math.abs(Math.cos((yaw * Math.PI) / 180)), Math.abs(Math.sin((yaw * Math.PI) / 180))];
  const [w, d] = [(size[0] * c + size[2] * s) / 2, (size[0] * s + size[2] * c) / 2];

  return {
    key: devPick(id),
    low: [(at[0] - w) * 1000, at[1] * 1000, (at[2] - d) * 1000],
    high: [(at[0] + w) * 1000, (at[1] + size[1]) * 1000, (at[2] + d) * 1000],
  };
}

interface End {
  pick: string;
  at: Vec3;
  out: Vec3;
  family: PortDef['family'];
  gender?: PortDef['gender'];
  model?: string;
}

/** A cable keeps the way it comes out of the boot for this much, mm: the drawn points of a cable are 12 mm apart */
const PAST_BOOT = 12;
/** Of a plug and the cable in it, what does not bend, mm from the mating face */
const stiffOf = (plug: PlacedPlug): number => (bootEnd(plug) ?? plugFor(ROUTED_AS[plug.family] ?? 'sma', 'socket', plug.pick).reach) + PAST_BOOT;
/** Where the cable of a plug can bend */
const outOf = (plug: PlacedPlug): Tip => behind(plug, stiffOf(plug) / 1000);
/** How far the arc between two plugs keeps the way of each, meters */
const ARC_LEAVES = 0.05;

/** The plugs as the router would put them on */
const cableEnds = (plugs: readonly PlacedPlug[]): CableEnd[] =>
  plugs.map(({ at, out, family }, i) => ({ at, out, plug: plugFor(ROUTED_AS[family] ?? 'sma', 'socket', String(i)) }));

/** An arc from plug to plug */
function straight(plugs: readonly PlacedPlug[], ends = cableEnds(plugs)): { runs: CableRun[]; radius: number } {
  const [a, b] = plugs;

  return { runs: [{ points: [a.at, ...arc(outOf(a), outOf(b), 13, ARC_LEAVES), b.at], ends }], radius: 0.0025 };
}

/** A cable that hangs down to the bench lies on it */
const aboveWood = ({ runs, radius }: ReturnType<typeof straight>, floor: number): ReturnType<typeof straight> => ({
  runs: runs.map((run) => ({ ...run, points: run.points.map(([x, y, z]): Vec3 => [x, Math.max(y, floor + radius), z]) })),
  radius,
});

/** The cable as it was, with its ends taken to where the plugs are now; undefined when it has no form to bend */
function bent(old: PlacedCable, plugs: readonly PlacedPlug[], floor: number): { runs: readonly CableRun[]; radius: number } | undefined {
  if (JSON.stringify(old.plugs.map((p) => [p.at, p.out])) === JSON.stringify(plugs.map((p) => [p.at, p.out]))) {
    return { runs: old.runs, radius: old.radius };
  }
  const [run] = old.runs;
  if (old.runs.length !== 1 || run.ends.length !== 2) return undefined;

  return { runs: [{ points: bend(run.points, old.plugs, plugs, floor + old.radius), ends: run.ends.map((e, i) => follow(e, old.plugs[i], plugs[i])) }], radius: old.radius };
}
