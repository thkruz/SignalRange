/**
 * @file bench-model - What the campaign 3 bench knows and does, with no drawing in it
 * @description The parts, cables and connections at the current location, what the player has selected or holds,
 * which connectors a held plug may go to and why not, the parts shelf, the cable tags, undo, tools, job tags and
 * keyboard handling. A host (the 3D bench) draws from it and passes input to it.
 *
 * A host needs four things:
 * 1. `new BenchModel(ctx, geometry)`. `ctx.act()` is the only route into the station. Every `geometry` hook is
 *    optional; positions are in the host's own units and the model only stores them and hands them back.
 * 2. `on(listener)`. Redraw on `changed`; the other events are listed in BenchEvent.
 * 3. `sync()` after the station changed by another route (a tick, a panel, a restored checkpoint).
 * 4. Draw from `things()`, `links()`, `connectors()`, `cables()`, `shelf()`; send input to `activate()`, `handleKey()`
 *    and `handleGlobalKey()` with a BenchFocus, and drags to `hold()`, `targets()`, `link()`, `leaveLoose()`,
 *    `move()`, `dropPart()`, `addPart()` and `putAway()`.
 *
 * A connection reads as loose only after the player has inspected it, so nothing here gives a fault away.
 */

import type { BenchBuildConfig } from '../../ham-station-config';
import type { HamAction, HamStationManager } from '../../ham-station-manager';
import type { HamDeviceKind, PortDef } from '../../ham-types';
import type { CoaxTypeId } from '../../rf/feedline';
import { validateConnection } from '../../rf/rf-path';
import type { DeviceRuntime } from '../../station/station-devices';
import type { PortRef } from '../../station/station-physical';
import type { HamActionResult, PanelContext } from '../station-panel';
import { PASSIVE_KINDS, PORTABLE_KINDS, RADIO_KINDS, tid } from '../ui-kit';
import {
  type BuiltCableView,
  builtCables,
  coaxTypesOf,
  connectorName,
  formatCoaxTag,
  groupOf,
  hiddenBuiltIds,
  type LinkEnd,
  type LinkPlan,
  lengthAtFraction,
  lengthStops,
  type MateCandidate,
  mateHint,
  orderTargets,
  planLink,
  planWire,
  remapId,
  remapRef,
  spotInDirection,
  stepLength,
  stepPreset,
  UndoStack,
} from './bench-wiring';
import { clueStamp, looseKnown, tightKnown } from './connection-state';
import { benchSheet, jobTags, type TagTarget, tagTargets } from './job-tags';

/* ---------------- Types ---------------- */

export type BenchSelection = { kind: 'device'; id: string } | { kind: 'conn'; id: string } | null;

export interface Point {
  x: number;
  y: number;
}

export interface PlacedPort extends Point {
  deviceId: string;
  portId: string;
}

/** What the host knows about where things are drawn. Every hook is optional. */
/** A part seated on another (plugged straight in) */
export interface SeatLink {
  parentId: string;
  connId: string;
  /** The child's connector and the parent's connector it sits on */
  own: string;
  host: string;
}

export interface BenchGeometry {
  /** The coordinates the host keeps places in: each kind remembers its own */
  space?: string;
  /** Every connector on view, in drawing order. Without it connectors are visited in list order. */
  spots?(): Iterable<PlacedPort>;
  /** Where the wire of a held plug starts */
  anchor?(held: HeldPlug): Point | null;
  /** Where a part is drawn now (top-left and size); null when it is not drawn */
  box?(deviceId: string): { x: number; y: number; w: number; h: number } | null;
  /** Keep a wanted place on the bench */
  clamp?(deviceId: string, to: Point): Point;
  /** The nearest free place to where a part was put down; null keeps it where it is */
  settle?(deviceId: string, at: Point): Point | null;
  /** Where a part that came off has to go because something stands where it would lie; null leaves it there */
  rest?(deviceId: string): Point | null;
  /** Which part is held up by which (child id to seat). Without it the model works it out from part sizes. */
  seats?(): ReadonlyMap<string, SeatLink>;
  /** Whether an instrument or program applies in this mission; without it all of a device's tools are offered */
  toolAvailable?(tool: string): boolean;
}

/** A plug the player holds: picked off a free connector, lifted off one it was in, or a loose cable end */
export interface HeldPlug {
  plug: PortRef;
  /** The mating this plug is lifted out of (null: it was free) */
  conn: { id: string; a: PortRef; b: PortRef } | null;
  /** Built cable this plug ends, and which end */
  coaxId: string | null;
  side: 'a' | 'b' | null;
  /** For a built cable: where its other end is plugged in */
  builtOther?: PortRef | null;
}

/** A connector as the held plug sees it */
export interface BenchTarget {
  ref: PortRef;
  /** `plan.ok` false carries the reason */
  plan: LinkPlan;
  /** The connector the held plug is already in: dropping there changes nothing */
  home: boolean;
  /** The two parts plug straight into each other: a wire is never drawn, the hint says to move the part */
  mate?: boolean;
  /** Names of the shelf adapters a new cable here would be fitted with */
  shelf?: string[];
}

/** One thing the player's pointer or keyboard is on. The host maps what it drew to this. */
export type BenchFocus =
  | { at: 'connector'; ref: PortRef }
  | { at: 'device'; id: string }
  /** The lit screen on a laptop: using it opens the receiver program */
  | { at: 'screen'; id: string }
  | { at: 'cable'; id: string }
  | { at: 'connection'; id: string }
  | { at: 'plug'; coaxId: string; side: 'a' | 'b' }
  | { at: 'part'; partId: string }
  | { at: 'drawer' }
  | { at: 'tag'; coaxId: string }
  | { at: 'tag-card'; coaxId: string }
  | { at: 'tag-length'; coaxId: string }
  | { at: 'tag-ruler'; coaxId: string; fraction: number | null }
  | { at: 'tag-type'; coaxId: string; type: CoaxTypeId }
  | { at: 'tag-step'; coaxId: string; dir: 1 | -1 }
  | { at: 'tag-close'; coaxId: string }
  | { at: 'inspect' }
  | { at: 'put-away' }
  | { at: 'bench' };

export interface BenchKey {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export type BenchEvent =
  /** Anything drawn from the model may be different: draw again */
  | { type: 'changed' }
  /** A new station (launch or Reset): drop placements, views and drags */
  | { type: 'station' }
  | { type: 'selected'; selection: BenchSelection }
  /** The player wants to look at the selection closely */
  | { type: 'inspected'; selection: BenchSelection }
  /** Say this in the bench's live region */
  | { type: 'said'; text: string }
  /** Move keyboard focus here */
  | { type: 'focus'; focus: BenchFocus }
  /** Put this instrument in the player's hands, or start this laptop program */
  | { type: 'open'; what: 'tool' | 'program'; id: string; deviceId: string };

export interface BenchAction {
  /** Stable within one thing: inspect, power, dctest, carry:<location>, unplug, seat, disconnect, repair:<fault>, ... */
  id: string;
  label: string;
  /** Full name for a screen reader */
  aria: string;
  testId: string;
  run(): HamActionResult | null;
}

export interface BenchThing {
  id: string;
  kind: HamDeviceKind;
  name: string;
  what: 'part' | 'cable' | 'spare' | 'stowed';
  /** Location id, where the player put it (host units), and the part it is plugged straight into */
  place: { location: string; at: Point | null; on: string | null };
  /** Ids of the connections it is in */
  connections: string[];
  actions: BenchAction[];
  /** "switched off", "RG-58 · 3 m"; empty when there is nothing to say */
  state: string;
  /** The job tag the learner put on it */
  tag: string | null;
  /** What the last close look or test found, until it is out of date */
  clue: string | null;
  selected: boolean;
}

export interface BenchLinkView {
  id: string;
  name: string;
  a: PortRef;
  b: PortRef;
  role: PortDef['role'];
  /** Seen to be loose: only after it was inspected */
  looseKnown: boolean;
  /** One part is plugged straight into the other and held up by it */
  seated: boolean;
  actions: BenchAction[];
  state: string;
  clue: string | null;
  selected: boolean;
}

export interface BenchConnector {
  ref: PortRef;
  label: string;
  /** "SMA jack" */
  type: string;
  role: PortDef['role'];
  /** Connection in it, or null */
  connectionId: string | null;
}

export interface ShelfPart {
  partId: string;
  label: string;
  left: number;
  kind: HamDeviceKind;
  antennaKind?: string;
  /** Shown instead of the count ("put away" for an authored part on the shelf) */
  note?: string;
}

export interface JobTagView extends TagTarget {
  chosen: string | null;
}

/** A dragged or lifted part let go */
export interface PartDrop {
  id: string;
  /** Where it was before */
  from: Point | null;
  /** What it was plugged straight into when it was picked up */
  seat: SeatLink | null;
  /** Pulled clear of that seat */
  pulled: boolean;
  /** The mating it was dropped on */
  mate: Pick<MateCandidate, 'own' | 'target'> | null;
}

type UndoOp =
  | { op: 'add'; deviceId: string }
  | { op: 'cable'; coaxId: string }
  | { op: 'remove-part'; deviceId: string; partId: string; conns: { a: PortRef; b: PortRef }[]; pin: Point | null }
  | { op: 'remove-cable'; coaxId: string; a: PortRef | null; b: PortRef | null; type: CoaxTypeId; lengthM: number; adapterIds: [string | null, string | null] }
  | { op: 'connect'; a: PortRef; b: PortRef }
  | { op: 'disconnect'; a: PortRef; b: PortRef }
  | { op: 'coax'; deviceId: string; type: CoaxTypeId; lengthM: number }
  | { op: 'move'; deviceId: string; from: Point | null }
  | { op: 'loose'; key: string; from: Point | null }
  /** An authored part went onto the shelf: take it out again and plug it back where it was */
  | { op: 'restore'; deviceId: string; conns: { a: PortRef; b: PortRef }[]; pin: Point | null }
  /** An authored part came off the shelf: put it back */
  | { op: 'stow'; deviceId: string };

interface UndoEntry {
  label: string;
  ops: UndoOp[];
}

type Conn = ReturnType<HamStationManager['connections']>[number];
type Device = Readonly<DeviceRuntime>;

/* ---------------- Constants and helpers ---------------- */

const CABLE_KINDS: readonly string[] = ['coax', 'dc-lead'];
const NUDGE = 10;
const NUDGE_BIG = 40;
const DOUBLE_CLICK_MS = 450;
const FT_TO_M = 0.3048;
/** Shelf slot ids: an authored part put away, and the coil of spare coax */
const STOWED_PREFIX = 'stowed:';
export const SPARE_COAX = 'spare-coax';

const METER_TARGET_KINDS = ['power-supply', 'battery', 'dc-lead', 'circuit-board'];
/** What the player does with each instrument */
const TOOL_VERBS: Record<string, string> = {
  radio: 'Operate',
  meter: 'Pick up the multimeter',
  swr: 'Read',
  analyzer: 'Use',
  antenna: 'Adjust',
  board: 'Work on',
  dc: 'Check',
};
const PROGRAM_NAMES: Record<string, string> = { packet: 'Packet terminal', satellite: 'Satellite tracker' };
/** The receiver program: every laptop has it */
export const SDR_PROGRAM = 'signalbench';

export const portKey = (deviceId: string, portId: string): string => `${deviceId}::${portId}`;
const same = (a: PortRef, b: PortRef): boolean => a.deviceId === b.deviceId && a.portId === b.portId;
const refused = (message: string): HamActionResult => ({ ok: false, message });

export function benchDevices(m: HamStationManager): Device[] {
  return m.devices().filter((d) => !d.removed && !d.spare && (d.location === m.location || PORTABLE_KINDS.includes(d.kind)));
}

/** The SDR (if any) whose USB plug is in this laptop */
export function sdrOnLaptop(m: HamStationManager, laptopId: string): string | null {
  return sdrsOnLaptop(m, laptopId)[0] ?? null;
}

/** Every SDR whose USB is in this laptop, in plug-in order */
export function sdrsOnLaptop(m: HamStationManager, laptopId: string): string[] {
  const out: string[] = [];
  const conns = m.connections();
  for (const c of conns) {
    const ends = [c.a, c.b];
    const lap = ends.find((e) => e.deviceId === laptopId);
    let other = ends.find((e) => e.deviceId !== laptopId);
    if (lap && other && m.device(other.deviceId)?.kind === 'usb-cable') {
      // Through a USB cable: the SDR is whatever its far end is in
      const cable = other;
      const farPort = cable.portId === 'a' ? 'b' : 'a';
      const far = conns.find((x) => [x.a, x.b].some((e) => e.deviceId === cable.deviceId && e.portId === farPort));
      other = far && [far.a, far.b].find((e) => e.deviceId !== cable.deviceId);
    }
    if (lap && other && m.device(other.deviceId)?.kind === 'sdr' && !out.includes(other.deviceId)) out.push(other.deviceId);
  }

  return out;
}

/** "an SMA to UHF adapter": the planner's label without plug/jack, with the article it is read with */
export function fittedText(label: string): string {
  const short = label.replace(/ (plug|jack)\b/gu, '');
  // Initialisms read letter by letter: "an SMA", "a UHF", "an N", "a BNC"
  const vowelSound = /^[AEFHILMNORSX](?:[A-Z]|\b)/u.test(short) || /^[aeiou]/iu.test(short);

  return `${vowelSound ? 'an' : 'a'} ${short}`;
}

/**
 * Instruments and programs that belong to a kind of device. A mission without a multimeter on the bench still has
 * one in the toolbox: it opens on the things it measures (`toolMeter`).
 */
export function toolsFor(kind: string, toolMeter = false): string[] {
  const own = ((): string[] => {
    if (RADIO_KINDS.includes(kind)) return ['radio'];
    switch (kind) {
      case 'laptop':
        return ['packet', 'satellite'];
      case 'multimeter':
        return ['meter'];
      case 'swr-meter':
      case 'dummy-load':
        return ['swr'];
      case 'analyzer':
      case 'cal-load':
        return ['analyzer'];
      case 'antenna':
        return ['antenna'];
      case 'circuit-board':
        return ['board'];
      case 'power-supply':
      case 'battery':
      case 'charger':
      case 'dc-lead':
        return ['dc'];
      case 'audio-interface':
        return ['packet'];
      default:
        return [];
    }
  })();

  return toolMeter && METER_TARGET_KINDS.includes(kind) ? [...own, 'meter'] : own;
}

/** Rough size order, used when the host does not say how large things are drawn: the smaller part moves to the larger */
function sizeRank(kind: string | undefined): number {
  if (kind === 'adapter') return 1;
  if (kind === 'sdr') return 2;
  if (kind === 'antenna') return 4;
  if (kind === 'laptop') return 5;

  return 3;
}

/* ---------------- The model ---------------- */

/** Where the player left things. It outlives the view, one set per coordinate space of a station. */
interface Kept {
  pins: Map<string, Map<string, Point>>;
  loose: Map<string, Point>;
}

const keptBy = new WeakMap<HamStationManager, Map<string, Kept>>();

function keptFor(m: HamStationManager, space: string): Kept {
  let spaces = keptBy.get(m);
  if (!spaces) keptBy.set(m, (spaces = new Map()));
  let kept = spaces.get(space);
  if (!kept) spaces.set(space, (kept = { pins: new Map(), loose: new Map() }));

  return kept;
}

export class BenchModel {
  /** A dragged part's mating being pulled apart: the host leaves it out of the seating while the drag lasts */
  unseat: string | null = null;
  private readonly ctx_: PanelContext;
  private readonly geo_: BenchGeometry;
  private readonly listeners_ = new Set<(e: BenchEvent) => void>();
  private manager_: HamStationManager | null = null;
  private selection_: BenchSelection = null;
  private held_: HeldPlug | null = null;
  private kept_: Kept = { pins: new Map(), loose: new Map() };
  private shelfOpen_ = false;
  private tagOpen_: string | null = null;
  /** The undo entry the open tag is writing into, so one tag visit undoes as one step */
  private tagEntry_: UndoEntry | null = null;
  private pendingPin_: Point | null = null;
  private readonly undo_ = new UndoStack<UndoEntry>();
  private readonly remap_ = new Map<string, string>();
  private readonly clues_ = new Map<string, { text: string; stamp: string | null }>();
  private lastClick_: { at: number; what: BenchSelection } | null = null;
  private sig_ = '';
  private version_ = -1;
  private wiring_ = '';
  private said_ = '';

  constructor(ctx: PanelContext, geometry: BenchGeometry = {}) {
    this.ctx_ = ctx;
    this.geo_ = geometry;
  }

  /* ---------------- Events and state ---------------- */

  /** Listen for changes; returns the function that stops listening */
  on(listener: (e: BenchEvent) => void): () => void {
    this.listeners_.add(listener);

    return () => this.listeners_.delete(listener);
  }

  get selection(): BenchSelection {
    return this.selection_;
  }

  /** The plug picked up by click or keyboard (a pointer drag keeps its own from `hold()`) */
  get held(): HeldPlug | null {
    return this.held_;
  }

  /** The cable whose tag is in the player's hand */
  get openTagId(): string | null {
    return this.tagOpen_;
  }

  get shelfOpen(): boolean {
    return this.shelfOpen_;
  }

  /** Build actions that Ctrl+Z can take back */
  get undoDepth(): number {
    return this.undo_.size;
  }

  /** The bench is holding something (a plug, an open tag): Escape is for that first */
  get busy(): boolean {
    return this.held_ !== null || this.tagOpen_ !== null;
  }

  /** The last thing said in the live region */
  get lastSaid(): string {
    return this.said_;
  }

  /** The free-wiring rules, or undefined on a guided bench */
  get build(): BenchBuildConfig | undefined {
    return this.ctx_.manager.config.build;
  }

  /** Where the player put each part at this location. The host fills in the places it chose itself. */
  get loose(): Map<string, Point> {
    return this.kept_.loose;
  }

  get pins(): Map<string, Point> {
    const loc = this.ctx_.manager.location;
    let pins = this.kept_.pins.get(loc);
    if (!pins) {
      pins = new Map();
      this.kept_.pins.set(loc, pins);
    }

    return pins;
  }

  /** Where the part that has just come off the shelf was dropped (its middle); reading it uses it up */
  takeDropPoint(): Point | null {
    const p = this.pendingPin_;
    this.pendingPin_ = null;

    return p;
  }

  /** Catch up with the station. True (and a `changed` event) when anything on the bench is different. */
  sync(): boolean {
    this.adopt_();
    this.checkRestored_();
    if (this.signature_() === this.sig_) return false;
    this.changed_();

    return true;
  }

  announce(text: string): void {
    this.said_ = text;
    this.emit_({ type: 'said', text });
  }

  select(s: BenchSelection): void {
    this.selection_ = s;
    this.changed_();
    this.emit_({ type: 'selected', selection: s });
  }

  /** Select and look at it closely */
  inspect(s: BenchSelection): void {
    this.selection_ = s;
    this.changed_();
    this.emit_({ type: 'inspected', selection: s });
  }

  private emit_(e: BenchEvent): void {
    for (const l of [...this.listeners_]) l(e);
  }

  private changed_(): void {
    this.adopt_();
    this.checkRestored_();
    this.prune_();
    this.sig_ = this.signature_();
    this.emit_({ type: 'changed' });
  }

  /** A new manager is a new station (launch or Reset): it has its own placements, and undo history starts again */
  private adopt_(): void {
    const m = this.ctx_.manager;
    if (this.manager_ === m) return;
    this.manager_ = m;
    this.clues_.clear();
    this.shelfOpen_ = false;
    this.forgetHands_();
    this.kept_ = keptFor(m, this.geo_.space ?? 'board');
    this.version_ = -1;
    this.emit_({ type: 'station' });
  }

  private forgetHands_(): void {
    this.loose.clear();
    this.undo_.clear();
    this.remap_.clear();
    this.tagOpen_ = null;
    this.tagEntry_ = null;
    this.held_ = null;
    this.unseat = null;
    this.pendingPin_ = null;
  }

  /**
   * A restored checkpoint puts an older state into the same manager: its version goes back, or stays while the wiring
   * is different. Undo steps and what the player held belong to the state that is gone.
   */
  private checkRestored_(): void {
    const m = this.ctx_.manager;
    const wiring = JSON.stringify([m.connections().map((c) => [c.id, c.seated]), m.built().map((b) => b.cfg.id), m.stowed()]);
    if (m.stateVersion < this.version_ || (m.stateVersion === this.version_ && wiring !== this.wiring_)) {
      this.forgetHands_();
      this.clues_.clear();
    }
    this.version_ = m.stateVersion;
    this.wiring_ = wiring;
  }

  /** Drop what points at something that is gone (moved away, unplugged, put away) */
  private prune_(): void {
    const m = this.ctx_.manager;
    const s = this.selection_;
    if (s?.kind === 'device' && !benchDevices(m).some((d) => d.id === s.id)) this.selection_ = null;
    if (s?.kind === 'conn' && !m.connections().some((c) => c.id === s.id)) this.selection_ = null;
    if (this.tagOpen_ && !this.cable(this.tagOpen_)) this.tagOpen_ = null;
    const h = this.held_;
    if (h && (!this.portDef(h.plug) || (!h.conn && m.connectionAt(h.plug.deviceId, h.plug.portId)))) this.held_ = null;
  }

  private signature_(): string {
    const m = this.ctx_.manager;

    return JSON.stringify([
      m.location,
      this.devices().map((d) => [d.id, d.powered, d.location, m.energized(d.id)]),
      m.connections().map((c) => [c.id, c.seated, c.a, c.b, this.looseKnown(c), tightKnown(m, c)]),
      this.selection_,
      this.held_,
      jobTags.version(m),
      [...this.pins],
      [this.cables(), [...this.loose], this.unseat],
      this.build ? [this.shelfOpen_, this.tagOpen_] : null,
    ]);
  }

  /* ---------------- What is on the bench ---------------- */

  /** Parts that stand on the bench as themselves (a coax and the adapters made for one are part of a cable) */
  devices(): Device[] {
    const hidden = this.hiddenIds();

    return benchDevices(this.ctx_.manager).filter((d) => !hidden.has(d.id));
  }

  /** Devices shown as wires: every coax (authored or laid by the player) and the adapters made for one */
  hiddenIds(): Set<string> {
    const m = this.ctx_.manager;
    const hidden = hiddenBuiltIds(this.build ? m.built() : []);
    for (const d of benchDevices(m)) if (d.kind === 'coax' && !m.built().some((b) => b.cfg.id === d.id && b.partId)) hidden.add(d.id);

    return hidden;
  }

  /** Every cable, with its two ends traced through any adapter fitted for it */
  cables(): BuiltCableView[] {
    const m = this.ctx_.manager;
    const built = this.build ? m.built() : [];
    const mine = new Set(built.map((b) => b.cfg.id));
    const authored = benchDevices(m)
      .filter((d) => d.kind === 'coax' && !mine.has(d.id))
      .map((d) => d.id);

    return builtCables(
      built,
      m.connections(),
      (id) => m.device(id)?.coax,
      (id) => m.device(id)?.label ?? id,
      authored
    );
  }

  cable(id: string): BuiltCableView | undefined {
    return this.cables().find((c) => c.coaxId === id);
  }

  /** The player may change this cable's type and length and put it away */
  isEditable(coaxId: string): boolean {
    return !!this.build && !this.ctx_.manager.isLocked(coaxId);
  }

  /** Which parts are plugged straight into, and held up by, another: child id to seat */
  seats(): ReadonlyMap<string, SeatLink> {
    return this.geo_.seats?.() ?? this.deriveSeats_();
  }

  /** In each group of directly mated parts the largest stays put and the others hang off it, outward */
  private deriveSeats_(): Map<string, SeatLink> {
    const m = this.ctx_.manager;
    const rigid = new Map(
      this.devices()
        .filter((d) => !CABLE_KINDS.includes(d.kind) && d.kind !== 'usb-cable')
        .map((d) => [d.id, d.kind])
    );
    const adj = new Map<string, { other: string; own: string; host: string; connId: string }[]>();
    for (const c of m.connections()) {
      if (c.id === this.unseat || c.a.deviceId === c.b.deviceId || !rigid.has(c.a.deviceId) || !rigid.has(c.b.deviceId)) continue;
      for (const [p, q] of [
        [c.a, c.b],
        [c.b, c.a],
      ])
        adj.set(p.deviceId, [...(adj.get(p.deviceId) ?? []), { other: q.deviceId, own: q.portId, host: p.portId, connId: c.id }]);
    }
    const parent = new Map<string, SeatLink>();
    const done = new Set<string>();
    for (const root of [...adj.keys()].sort((p, q) => this.area_(q) - this.area_(p) || (p < q ? -1 : 1))) {
      if (done.has(root)) continue;
      done.add(root);
      const queue = [root];
      for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
        for (const e of adj.get(at) ?? []) {
          if (done.has(e.other)) continue;
          done.add(e.other);
          parent.set(e.other, { parentId: at, connId: e.connId, own: e.own, host: e.host });
          queue.push(e.other);
        }
      }
    }

    return parent;
  }

  /** The part that comes off when this connection is pulled apart, when one is seated on the other */
  seatedBy(connId: string): string | undefined {
    return [...this.seats()].find(([, s]) => s.connId === connId)?.[0];
  }

  looseKnown(c: Conn): boolean {
    return looseKnown(this.ctx_.manager, c);
  }

  /** Every connector on view: the parts' own, then the two plugs of each authored cable */
  connectors(): BenchConnector[] {
    const m = this.ctx_.manager;
    const refs = [
      ...this.devices().flatMap((d) => m.ports(d.id).map((p) => ({ deviceId: d.id, portId: p.id }))),
      // Both plugs of an authored cable, and a laid cable's loose one (no mate): each can be picked up
      ...this.cables().flatMap((c) => c.ends.filter((e) => c.authored || !e.mate).map((e) => e.plug)),
    ];

    return refs.flatMap((ref) => {
      const def = this.portDef(ref);

      return def ? [{ ref, label: this.connectorLabel(ref), type: connectorName(def), role: def.role, connectionId: m.connectionAt(ref.deviceId, ref.portId)?.id ?? null }] : [];
    });
  }

  /** The parts and cables in keyboard order, then spares, then what was put on the shelf */
  things(): BenchThing[] {
    const m = this.ctx_.manager;
    const stowed = new Set(m.stowed());

    return [
      ...this.devices().map((d) => this.thing_(d, 'part')),
      ...this.cables().flatMap((c) => {
        const d = m.device(c.coaxId);

        return d ? [this.thing_(d, 'cable')] : [];
      }),
      ...m
        .devices()
        .filter((d) => d.spare && !d.removed)
        .map((d) => this.thing_(d, 'spare')),
      ...m
        .devices()
        .filter((d) => stowed.has(d.id))
        .map((d) => this.thing_(d, 'stowed')),
    ];
  }

  thing(id: string): BenchThing | undefined {
    return this.things().find((t) => t.id === id);
  }

  /** Every connection between two things on view. A cable's own matings are in `cables()` too. */
  links(): BenchLinkView[] {
    const m = this.ctx_.manager;
    const here = new Set(benchDevices(m).map((d) => d.id));

    return m
      .connections()
      .filter((c) => here.has(c.a.deviceId) && here.has(c.b.deviceId))
      .map((c) => ({
        id: c.id,
        name: this.linkName(c),
        a: c.a,
        b: c.b,
        role: this.portDef(c.a)?.role ?? 'rf',
        looseKnown: this.looseKnown(c),
        seated: this.seatedBy(c.id) !== undefined,
        actions: this.linkActions_(c),
        state: this.looseKnown(c) ? 'loose' : tightKnown(m, c) ? 'plugged in and tight' : 'plugged in',
        clue: this.clueFor(c.id),
        selected: this.selection_?.kind === 'conn' && this.selection_.id === c.id,
      }));
  }

  linkName(c: Pick<Conn, 'a' | 'b'>): string {
    return `${this.name_(c.a.deviceId)} ${c.a.portId} to ${this.name_(c.b.deviceId)} ${c.b.portId}`;
  }

  /** Tab order for a host that builds its own: parts, connections, cables, connectors, tags, then the shelf */
  keyboardOrder(): BenchFocus[] {
    const cables = this.cables();
    const inCable = new Set(cables.flatMap((c) => c.ends.flatMap((e) => (e.connId ? [e.connId] : []))));
    const s = this.selection_;

    return [
      ...this.devices().map((d): BenchFocus => ({ at: 'device', id: d.id })),
      ...this.links()
        .filter((l) => !inCable.has(l.id))
        .map((l): BenchFocus => ({ at: 'connection', id: l.id })),
      ...cables.map((c): BenchFocus => ({ at: 'cable', id: c.coaxId })),
      ...this.connectors().map((c): BenchFocus => ({ at: 'connector', ref: c.ref })),
      ...cables.filter((c) => !c.authored).flatMap((c) => c.ends.filter((e) => !e.mate).map((e): BenchFocus => ({ at: 'plug', coaxId: c.coaxId, side: e.side }))),
      ...(this.build ? cables.filter((c) => this.isEditable(c.coaxId)).map((c): BenchFocus => ({ at: 'tag', coaxId: c.coaxId })) : []),
      ...(this.build ? [{ at: 'drawer' } as const] : []),
      ...(this.shelfOpen_ ? this.shelf().map((p): BenchFocus => ({ at: 'part', partId: p.partId })) : []),
      ...(s ? [{ at: 'inspect' } as const] : []),
      ...(s?.kind === 'device' && this.isEditable(s.id) ? [{ at: 'put-away' } as const] : []),
    ];
  }

  /** The shelf: what the player put away first, then the parts with their counts, then the spare coax */
  shelf(): ShelfPart[] {
    const m = this.ctx_.manager;
    const build = this.build;
    if (!build) return [];
    const stowed: ShelfPart[] = m.stowed().map((id) => {
      const d = m.device(id);

      return {
        partId: `${STOWED_PREFIX}${id}`,
        label: d?.label ?? id,
        left: 1,
        kind: d?.kind ?? 'adapter',
        note: 'put away',
        ...(d?.antenna ? { antennaKind: d.antenna.kind } : {}),
      };
    });
    const parts: ShelfPart[] = build.parts.map((p) => ({
      partId: p.partId,
      label: p.label,
      left: m.partsLeft(p.partId),
      kind: p.template.kind,
      ...(p.template.antenna ? { antennaKind: p.template.antenna.kind } : {}),
    }));

    return [...stowed, ...parts, { partId: SPARE_COAX, label: 'Spare coax', left: 1, kind: 'coax', note: 'drag between connectors' }];
  }

  portDef(ref: PortRef): PortDef | undefined {
    return this.ctx_.manager.ports(ref.deviceId).find((p) => p.id === ref.portId);
  }

  /** "USB SDR Antenna (SMA)" */
  connectorLabel(ref: PortRef): string {
    return `${this.name_(ref.deviceId)} ${this.portDef(ref)?.label ?? ref.portId}`;
  }

  private name_(id: string): string {
    return this.ctx_.manager.device(id)?.label ?? id;
  }

  private area_(id: string): number {
    const box = this.geo_.box?.(id);
    if (box) return box.w * box.h;

    return this.geo_.box ? 0 : sizeRank(this.ctx_.manager.device(id)?.kind);
  }

  private thing_(d: Device, what: BenchThing['what']): BenchThing {
    const m = this.ctx_.manager;
    const s = this.selection_;

    return {
      id: d.id,
      kind: d.kind,
      name: d.label,
      what,
      place: { location: d.location, at: this.pins.get(d.id) ?? null, on: this.seats().get(d.id)?.parentId ?? null },
      connections: m
        .connections()
        .filter((c) => c.a.deviceId === d.id || c.b.deviceId === d.id)
        .map((c) => c.id),
      actions: this.thingActions_(d, what),
      state: this.stateText_(d, what),
      tag: jobTags.deviceTagText(m, d.id) || null,
      clue: this.clueFor(d.id),
      selected: s?.kind === 'device' && s.id === d.id,
    };
  }

  private stateText_(d: Device, what: BenchThing['what']): string {
    const m = this.ctx_.manager;
    if (what === 'spare') return 'spare';
    if (what === 'stowed') return 'put away';
    if (d.kind === 'coax') {
      const c = this.cable(d.id);

      return c
        ? formatCoaxTag(
            c.type,
            c.lengthM,
            c.ends.some((e) => !e.mate)
          )
        : '';
    }
    if (PASSIVE_KINDS.includes(d.kind)) return '';
    const live = m.energized(d.id);
    if (d.kind === 'sdr') return live ? 'on' : 'off';
    if (!d.powered) return 'switched off';
    if (!live && d.kind !== 'laptop') return 'switched on, no power';
    const mhz = RADIO_KINDS.includes(d.kind) ? m.radio(d.id)?.vfoMHz : undefined;

    return mhz === undefined ? 'on' : `on, ${mhz.toFixed(3)} MHz`;
  }

  /* ---------------- Actions, tools and tests ---------------- */

  /** Run any station action for a control or an instrument (radio.set, meter.read, antenna.adjust, ...) and catch up */
  use(a: HamAction): HamActionResult {
    const r = this.ctx_.act(a);
    this.sync();

    return r;
  }

  /** What the last close look found stays in view, so the player sees the thing with its new power too: that is another look */
  private power_(id: string, on: boolean): HamActionResult {
    const isInView = this.clueFor(id) !== null;
    const r = this.use({ type: 'power', deviceId: id, on });
    if (r.ok && isInView) this.look_({ type: 'inspect', targetId: id }, id);

    return r;
  }

  /** Run one action of a thing or a connection by its id */
  run(targetId: string, actionId: string): HamActionResult | null {
    const target = this.thing(targetId) ?? this.links().find((l) => l.id === targetId);
    const action = target?.actions.find((a) => a.id === actionId);

    return action ? action.run() : refused(`${this.name_(targetId)} has no "${actionId}" action now.`);
  }

  /** What the last close look or test found, unless the connector or a fault there has changed since */
  clueFor(id: string): string | null {
    const c = this.clues_.get(id);

    return c && (c.stamp === null || c.stamp === clueStamp(this.ctx_.manager, id)) ? c.text : null;
  }

  /** An action whose answer stays with the thing as its clue */
  private look_(a: HamAction, id: string): HamActionResult {
    const r = this.ctx_.act(a);
    if (r.ok) this.clues_.set(id, { text: r.message, stamp: clueStamp(this.ctx_.manager, id) });
    this.changed_();

    return r;
  }

  private act_(id: string, label: string, aria: string, testId: string, run: () => HamActionResult | null): BenchAction {
    return { id, label, aria, testId, run };
  }

  private thingActions_(d: Device, what: BenchThing['what']): BenchAction[] {
    const m = this.ctx_.manager;
    const id = (suffix: string): string => tid('ham-conn', d.id, suffix);
    const out: BenchAction[] = [];
    if (what === 'stowed') {
      const partId = `${STOWED_PREFIX}${d.id}`;

      return [this.act_('take-out', 'Take it out', `Take the ${d.label} off the shelf`, tid('ham-bench-part', partId), () => this.addPart(partId, null))];
    }
    if (what === 'spare') {
      const s = this.selection_;
      const old = s?.kind === 'device' ? m.device(s.id) : undefined;
      if (!old || old.kind !== d.kind) return [];

      return [this.act_('install', 'Swap in', `Install ${d.label} in place of ${old.label}`, id('install'), () => this.use({ type: 'install', spareId: d.id, replaces: old.id }))];
    }
    out.push(this.act_('inspect', 'Look closely', `Inspect ${d.label}`, id('inspect'), () => this.look_({ type: 'inspect', targetId: d.id }, d.id)));
    if (d.kind !== 'sdr' && !PASSIVE_KINDS.includes(d.kind)) {
      const label = d.powered ? 'Switch off' : 'Switch on';
      out.push(this.act_('power', label, `${label} ${d.label}`, id('power'), () => this.power_(d.id, !d.powered)));
    }
    if (d.kind === 'coax') out.push(this.act_('dctest', 'Continuity test', `DC test ${d.label}`, id('dctest'), () => this.look_({ type: 'coax.dcTest', deviceId: d.id }, d.id)));
    out.push(...this.toolActions_(d));
    if (m.config.locations.length > 1 && !PORTABLE_KINDS.includes(d.kind)) {
      for (const loc of m.config.locations) {
        if (loc.id === d.location) continue;
        out.push(
          this.act_(`carry:${loc.id}`, `Carry to ${loc.label}`, `Carry ${d.label} to ${loc.label}`, tid('ham-conn', d.id, 'move', loc.id), () =>
            this.use({ type: 'move', deviceId: d.id, location: loc.id })
          )
        );
      }
    }
    if (what === 'part' && this.seats().has(d.id))
      out.push(this.act_('unplug', 'Unplug', `Unplug the ${d.label} from what it is plugged into (key U)`, id('unplug'), () => this.unplugPart(d.id)));
    if (what === 'cable' && this.isEditable(d.id)) {
      out.push(
        this.act_('tag', 'Change type or length', `Change the type or length of the ${d.label}`, tid('ham-bench-tag', d.id), () => {
          this.openTag(d.id);

          return null;
        })
      );
    }
    if (this.isEditable(d.id)) {
      const away = d.kind === 'coax' ? 'Coil up' : 'Put away';
      out.push(this.act_('put-away', away, `${away}: ${d.label} goes on the shelf (Delete)`, id('put-away'), () => this.putAway(d.id)));
    }
    out.push(...this.repairs_(d.id));

    return out;
  }

  private toolActions_(d: Device): BenchAction[] {
    const m = this.ctx_.manager;
    const toolMeter = !m.devices().some((x) => x.kind === 'multimeter' && !x.spare && !x.removed);
    const open = (what: 'tool' | 'program', tool: string): null => {
      this.emit_({ type: 'open', what, id: tool, deviceId: d.id });

      return null;
    };
    const out = toolsFor(d.kind, toolMeter)
      .filter((t) => this.geo_.toolAvailable?.(t) ?? true)
      .map((t) => {
        const program = PROGRAM_NAMES[t];
        const label = program ? `Run ${program}` : (TOOL_VERBS[t] ?? 'Use');

        return this.act_(program ? `program:${t}` : `tool:${t}`, label, `${label}: ${d.label}`, tid('ham-conn', d.id, program ? 'program' : 'tool', t), () =>
          open(program ? 'program' : 'tool', t)
        );
      });
    if (d.kind === 'laptop')
      out.push(
        this.act_(`program:${SDR_PROGRAM}`, 'Run the receiver program', `Run the receiver program: ${d.label}`, tid('ham-conn', d.id, 'program', SDR_PROGRAM), () =>
          open('program', SDR_PROGRAM)
        )
      );

    return out;
  }

  private linkActions_(c: Conn): BenchAction[] {
    const end = (e: PortRef): string => `${this.name_(e.deviceId)} (${this.portDef(e)?.label ?? e.portId})`;
    const name = `${end(c.a)} to ${end(c.b)}`;

    return [
      this.act_('inspect', 'Look closely', `Inspect connection ${name}`, tid('ham-conn', c.id, 'inspect'), () => this.look_({ type: 'inspect', targetId: c.id }, c.id)),
      ...(tightKnown(this.ctx_.manager, c)
        ? []
        : [this.act_('seat', 'Tighten', `Seat connection ${name}`, tid('ham-conn', c.id, 'seat'), () => this.use({ type: 'seat', connectionId: c.id }))]),
      this.act_('disconnect', 'Unplug', `Disconnect ${name}`, tid('ham-conn', c.id, 'disconnect'), () => this.disconnect(c.id)),
      ...this.repairs_(c.id),
    ];
  }

  /** Repairs the player has earned: the fault was seen and then located */
  private repairs_(target: string): BenchAction[] {
    const m = this.ctx_.manager;

    return m
      .faults()
      .filter((f) => !f.cleared && f.target === target && f.clearedBy.action === 'repair' && m.events(`inspect:${f.target}`).length > 0 && m.faultLocated(f))
      .map((f) => this.act_(`repair:${f.id}`, 'Repair', `Repair ${this.name_(f.target)}`, tid('ham-conn', f.id, 'repair'), () => this.use({ type: 'repair', faultId: f.id })));
  }

  /** Take a connection apart; on a free-wiring bench this can be undone */
  disconnect(connId: string): HamActionResult {
    const c = this.ctx_.manager.connection(connId);
    const wasOn = new Set(this.seats().keys());
    const r = this.ctx_.act({ type: 'disconnect', connectionId: connId });
    if (r.ok && c && this.build) this.undo_.push({ label: 'unplug', ops: [{ op: 'disconnect', a: c.a, b: c.b }] });
    const seats = this.seats();
    const freed = r.ok && c ? [c.a.deviceId, c.b.deviceId].filter((id) => wasOn.has(id) && !seats.has(id)) : [];
    this.changed_();
    for (const id of freed) this.rest_(id);

    return r;
  }

  /** A part that came off lies where it was before; when something stands there now, beside it */
  private rest_(id: string): void {
    const at = this.geo_.rest?.(id);
    if (!at) return;
    this.pins.set(id, at);
    this.changed_();
  }

  /* ---------------- Job tags ---------------- */

  /** The open "what does this do?" questions about one device, or about every device */
  jobs(deviceId?: string): JobTagView[] {
    const m = this.ctx_.manager;

    return tagTargets(m, true)
      .filter((t) => deviceId === undefined || t.deviceId === deviceId)
      .map((t) => ({ ...t, chosen: jobTags.get(m, t.worksheetId, t.fieldId, t.part) ?? null }));
  }

  /** Tie a job tag on a part; the job it already has takes the tag off */
  tagJob(t: Pick<TagTarget, 'worksheetId' | 'fieldId' | 'part'>, job: string): void {
    jobTags.set(this.ctx_.manager, t.worksheetId, t.fieldId, t.part, job);
    this.changed_();
  }

  /** Check a worksheet answered with tags alone; the answer stays with `deviceId` as its clue. Null: not such a sheet. */
  checkJobs(worksheetId: string, deviceId: string): string | null {
    const m = this.ctx_.manager;
    const ws = m.config.worksheets.find((w) => w.id === worksheetId);
    const sheet = ws ? benchSheet(m, ws) : null;
    if (!sheet) return null;
    let text = `Not checked yet: pick a job for the ${sheet.missing.join(', ')} first.`;
    if (sheet.missing.length === 0) {
      const r = this.ctx_.act({ type: 'worksheet.answer', id: worksheetId, values: sheet.values });
      text = r.ok && r.data?.correct === true ? `Correct. ${r.message}` : r.message;
    }
    this.clues_.set(deviceId, { text, stamp: null });
    this.changed_();

    return text;
  }

  /* ---------------- Holding a plug ---------------- */

  isCableEnd(deviceId: string): boolean {
    const m = this.ctx_.manager;

    return CABLE_KINDS.includes(m.device(deviceId)?.kind ?? '') || (!!this.build && hiddenBuiltIds(m.built()).has(deviceId));
  }

  /** Which plug comes away from a connector: a free connector's own, or the plug sitting in it. Null: nothing does. */
  hold(ref: PortRef): HeldPlug | null {
    const m = this.ctx_.manager;
    const c = m.connectionAt(ref.deviceId, ref.portId);
    const cables = this.cables();
    const other = (v: BuiltCableView, i: number): PortRef | null | undefined => (v.authored ? undefined : v.ends[1 - i].mate);
    if (!c) {
      for (const v of cables) {
        const i = v.ends.findIndex((e) => same(e.plug, ref));
        if (i >= 0) return { plug: ref, conn: null, coaxId: v.coaxId, side: v.ends[i].side, builtOther: other(v, i) };
      }

      return { plug: ref, conn: null, coaxId: null, side: null };
    }
    const conn = { id: c.id, a: c.a, b: c.b };
    // A cable's plug in this jack comes out, on every bench
    for (const v of cables) {
      const i = v.ends.findIndex((e) => e.connId === c.id);
      if (i >= 0) return { plug: v.ends[i].plug, conn, coaxId: v.coaxId, side: v.ends[i].side, builtOther: other(v, i) };
    }
    // Parts plugged straight into each other come apart by moving the part, never by a drawn wire
    if (this.seatedBy(c.id) !== undefined || !this.build) return null;
    const far = same(c.a, ref) ? c.b : c.a;
    const movable = (id: string): boolean => CABLE_KINDS.includes(m.device(id)?.kind ?? '');
    const plug = !movable(far.deviceId) && (movable(ref.deviceId) || this.portDef(ref)?.gender === 'plug') ? ref : far;

    return { plug, conn, coaxId: null, side: null };
  }

  /** A cable's loose end in the hand */
  holdEnd(coaxId: string, side: 'a' | 'b'): HeldPlug | null {
    const v = this.cable(coaxId);
    if (!v) return null;
    const i = side === 'a' ? 0 : 1;

    return { plug: v.ends[i].plug, conn: null, coaxId, side, builtOther: v.ends[1 - i].mate };
  }

  /** "the end of the RG-58 · 3 m cable", "the USB SDR Antenna" */
  heldName(held: HeldPlug): string {
    if (!held.coaxId) return `the ${this.connectorLabel(held.plug)}`;
    const v = this.cable(held.coaxId);

    return v ? `the end of the ${formatCoaxTag(v.type, v.lengthM)} cable` : 'the cable end';
  }

  private heldEnd_(held: HeldPlug): LinkEnd | null {
    const port = this.portDef(held.plug);
    if (!port) return null;
    const end: LinkEnd = { ref: held.plug, port, busy: false, cableEnd: this.isCableEnd(held.plug.deviceId) };
    if (held.coaxId && held.builtOther !== undefined) end.builtOther = held.builtOther;

    return end;
  }

  private spots_(): PlacedPort[] {
    const drawn = this.geo_.spots?.();

    return drawn ? [...drawn] : this.connectors().map((c, i) => ({ ...c.ref, x: i, y: 0 }));
  }

  private targetEnd_(held: HeldPlug, ref: PortRef, port: PortDef): LinkEnd {
    const c = this.ctx_.manager.connectionAt(ref.deviceId, ref.portId);

    return { ref, port, busy: !!c && c.id !== held.conn?.id, cableEnd: this.isCableEnd(ref.deviceId) };
  }

  /**
   * Every connector the held plug could go to, by `portKey`, with the plan or the reason it cannot. `wire`: the player
   * is drawing a wire with the pointer, so two parts that plug straight into each other are a hint, not a target.
   * Click-click and the keyboard plug those in directly.
   */
  targets(held: HeldPlug, wire = false): Map<string, BenchTarget> {
    const m = this.ctx_.manager;
    const out = new Map<string, BenchTarget>();
    const from = this.heldEnd_(held);
    if (!from) return out;
    const home = held.conn ? (same(held.conn.a, held.plug) ? held.conn.b : held.conn.a) : null;
    for (const spot of this.spots_()) {
      if (spot.deviceId === held.plug.deviceId) continue;
      const ref = { deviceId: spot.deviceId, portId: spot.portId };
      const port = this.portDef(ref);
      if (!port) continue;
      const key = portKey(ref.deviceId, ref.portId);
      if (home && same(home, ref)) {
        out.set(key, { ref, plan: { ok: true, via: 'connect', replaces: false, adapters: [] }, home: true });
        continue;
      }
      const to = this.targetEnd_(held, ref, port);
      const route = wire ? planWire(from, to, this.build) : planLink(from, to, this.build);
      if ('mate' in route) {
        out.set(key, { ref, plan: { ok: false, reason: this.mateText_(held.plug.deviceId, ref.deviceId) }, home: false, mate: true });
        continue;
      }
      const fits = route.ok && route.via === 'cable' && route.adapters.length > 0;
      // A new cable that needs an adapter the shelf no longer holds is refused here, naming the missing part
      const short = fits ? m.cableShortfall(from.port, port) : null;
      if (short) out.set(key, { ref, plan: { ok: false, reason: short }, home: false });
      else out.set(key, { ref, plan: route, home: false, shelf: fits ? m.cableAdapters(from.port, port) : undefined });
    }

    return out;
  }

  /** The offer beside a connector whose cable needs adapters; empty when it needs none */
  offerText(t: BenchTarget): string {
    if (!t.plan.ok || t.plan.adapters.length === 0) return '';
    const names = t.shelf?.length ? t.shelf : t.plan.adapters;

    return `Needs ${names.map(fittedText).join(' and ')}. Drop to fit it from the shelf.`;
  }

  /** "That plugs straight in. Drag the dongle to the laptop." */
  private mateText_(a: string, b: string): string {
    // "the laptop", "the USB SDR receiver": lower-case a leading capital only when it starts an ordinary word
    const info = (id: string): { label: string; area: number } => ({
      label: this.name_(id).replace(/^\p{Lu}(?=\p{Ll})/u, (ch) => ch.toLowerCase()),
      area: this.area_(id),
    });

    return mateHint(info(a), info(b));
  }

  /** Free connector pairs a carried part could plug straight into (its own group and cable ends left out) */
  matesFor(id: string, seat: SeatLink | null = null): Pick<MateCandidate, 'own' | 'target'>[] {
    const m = this.ctx_.manager;
    const parts = new Set(this.devices().map((d) => d.id));
    const group = groupOf(id, this.seats());
    const free = (r: PortRef): boolean => {
      const c = m.connectionAt(r.deviceId, r.portId);

      return !c || (!!seat && c.id === seat.connId);
    };
    const spots = this.spots_().filter((t) => parts.has(t.deviceId) && !group.has(t.deviceId) && !this.isCableEnd(t.deviceId));

    return m.ports(id).flatMap((own) => {
      const ownRef = { deviceId: id, portId: own.id };
      if (!free(ownRef)) return [];

      return spots.flatMap((t) => {
        const target = { deviceId: t.deviceId, portId: t.portId };
        const def = this.portDef(target);

        return def && free(target) && validateConnection(own, def).ok ? [{ own: ownRef, target }] : [];
      });
    });
  }

  /** Pick up the plug at a connector, or plug the held one in there: a click on the drawing or in a list */
  clickConnector(ref: PortRef): void {
    const held = this.held_;
    if (held && same(held.plug, ref)) {
      this.putDown();

      return;
    }
    if (!held) {
      const existing = this.ctx_.manager.connectionAt(ref.deviceId, ref.portId);
      if (existing) {
        this.select({ kind: 'conn', id: existing.id });

        return;
      }
      // A laid cable's loose plug is held as that cable's end, so plugging it in fits any adapter it needs
      for (const v of this.cables()) {
        const end = v.authored ? undefined : v.ends.find((e) => !e.mate && same(e.plug, ref));
        if (end) {
          this.pickUpEnd(v.coaxId, end.side);

          return;
        }
      }
      this.held_ = { plug: { ...ref }, conn: null, coaxId: null, side: null };
      const msg = `Holding the ${this.connectorLabel(ref)}. Click the connector to plug it into${this.build ? ' (another device lays a coax)' : ''}, or Esc to put it down. Keyboard: Tab or arrows visit the connectors it fits, Enter plugs in.`;
      this.ctx_.feedback(msg, 'info', { sticky: true, log: false });
      this.announce(msg);
      this.changed_();

      return;
    }
    this.held_ = null;
    if (!this.link(held, ref).ok) this.changed_();
  }

  /** Pick up a cable's loose end by click or Enter, then choose a connector for it */
  pickUpEnd(coaxId: string, side: 'a' | 'b'): void {
    const v = this.cable(coaxId);
    const held = this.holdEnd(coaxId, side);
    if (!v || !held) return;
    this.held_ = held;
    const msg = `Holding the loose end of the ${formatCoaxTag(v.type, v.lengthM)} cable. Tab or arrow keys go to the connectors it can go to; Enter plugs it in; Escape puts it down.`;
    this.ctx_.feedback(msg, 'info', { sticky: true, log: false });
    this.announce(msg);
    this.changed_();
    this.focusTarget_(1, null);
  }

  /** Put the held plug down where it was */
  putDown(): void {
    if (!this.held_) return;
    this.held_ = null;
    this.ctx_.feedback('', 'info');
    this.changed_();
  }

  /** A pointer drag starts: nothing stays in the other hand. Quiet: the host draws the drag next. */
  beginDrag(): void {
    this.held_ = null;
    this.closeTagQuiet_();
  }

  /** Plug the held plug into `target` by the plan's route; one undo step. A refusal says why. */
  link(held: HeldPlug, target: PortRef): HamActionResult {
    const m = this.ctx_.manager;
    const from = this.heldEnd_(held);
    const toPort = this.portDef(target);
    if (!from || !toPort) return refused('There is no such connector on the bench.');
    const inTheWay = m.connectionAt(target.deviceId, target.portId);
    const plan = planLink(from, this.targetEnd_(held, target, toPort), this.build);
    if (plan.ok === false) {
      this.ctx_.feedback(plan.reason, 'warning');
      this.announce(plan.reason);

      return refused(plan.reason);
    }
    const ops: UndoOp[] = [];
    let last: HamActionResult = refused('The cable is gone.');
    const act = (a: HamAction, op?: UndoOp): boolean => {
      last = this.ctx_.act(a);
      if (last.ok && op) ops.push(op);

      return last.ok;
    };
    const fail = (): HamActionResult => {
      const why = last;
      for (const op of [...ops].reverse()) {
        const bad = this.invert_(op);
        if (bad) {
          this.announce(bad.reason);
          break;
        }
      }

      return why;
    };
    const clearJack = (): boolean => !plan.replaces || !inTheWay || act({ type: 'disconnect', connectionId: inTheWay.id }, { op: 'disconnect', a: inTheWay.a, b: inTheWay.b });
    let label = 'plug in';
    if (plan.via === 'recable' && held.coaxId && held.builtOther) {
      const v = this.cable(held.coaxId);
      if (!v) return last;
      if (!clearJack()) return fail();
      const away = this.removeCable_(v, ops);
      if (!away.ok) {
        last = away;

        return fail();
      }
      if (!act({ type: 'build.cable', a: held.builtOther, b: target, coax: { type: v.type, lengthM: v.exactLengthM }, withAdapters: true })) return fail();
      label = 're-lay the cable';
    } else {
      if (held.conn && !act({ type: 'disconnect', connectionId: held.conn.id }, { op: 'disconnect', a: held.conn.a, b: held.conn.b })) return fail();
      if (!clearJack()) return fail();
      if (plan.via === 'cable') {
        // Dropping on a target whose note named the adapters is the player taking the offer
        if (!act({ type: 'build.cable', a: held.plug, b: target, withAdapters: true })) return fail();
        label = 'lay a cable';
      } else if (!act({ type: 'connect', a: held.plug, b: target }, { op: 'connect', a: held.plug, b: target })) return fail();
    }
    const done = last;
    const coaxId = done.data?.coaxId;
    if (typeof coaxId === 'string') ops.push({ op: 'cable', coaxId });
    if (held.coaxId && held.side) this.loose.delete(`${held.coaxId}:${held.side}`);
    if (this.build) this.undo_.push({ label, ops });
    const fitted = ((done.data?.adapterIds as string[] | undefined) ?? []).map((id) => fittedText(m.device(id)?.label ?? 'adapter'));
    const replaced = plan.replaces ? ` Unplugged what was in ${toPort.label} first.` : '';
    let msg = done.message;
    if (fitted.length || replaced) {
      msg = `${done.message}${fitted.length ? ` Fitted ${fitted.join(' and ')}.` : ''}${replaced}`.trim();
      this.ctx_.feedback(msg, 'success');
    }
    this.announce(msg);
    // Select what was made so the close-up shows it
    const made = m.connectionAt(target.deviceId, target.portId);
    if (typeof coaxId === 'string') this.selection_ = { kind: 'device', id: coaxId };
    else if (made) this.selection_ = { kind: 'conn', id: made.id };
    this.emit_({ type: 'selected', selection: this.selection_ });
    this.changed_();

    return { ...done, message: msg };
  }

  /**
   * The held plug let go away from any connector it fits. A plug that was in a jack is now unplugged with its end left
   * `at` that place; `why` is the reason the connector under it refused. The host draws afterward. False: the station would not unplug it.
   */
  leaveLoose(held: HeldPlug, at: Point | null, why: string | null = null): boolean {
    const key = held.coaxId && held.side ? `${held.coaxId}:${held.side}` : null;
    const drop = (): UndoOp[] => {
      if (!key || !at) return [];
      const op: UndoOp = { op: 'loose', key, from: this.loose.get(key) ?? null };
      this.loose.set(key, at);

      return [op];
    };
    if (!held.conn) {
      if (key) this.undo_.push({ label: 'move the loose end', ops: drop() });
      else this.announce('Put the plug down.');

      return true;
    }
    if (!this.ctx_.act({ type: 'disconnect', connectionId: held.conn.id }).ok) return false;
    this.undo_.push({ label: 'unplug', ops: [{ op: 'disconnect', a: held.conn.a, b: held.conn.b }, ...drop()] });
    this.announce(`Unplugged ${this.heldName(held)}; the end is loose on the bench.${why ? ` ${why}` : ''}`);
    if (why) this.ctx_.feedback(why, 'warning');

    return true;
  }

  /* ---------------- Shelf, cables and moving parts ---------------- */

  /** Take a part off the shelf, dropped with its middle at `at` (null: a free place) */
  addPart(partId: string, at: Point | null): HamActionResult {
    if (partId.startsWith(STOWED_PREFIX)) return this.restorePart_(partId.slice(STOWED_PREFIX.length), at);
    if (partId === SPARE_COAX) {
      const how = 'Spare coax: drag from one connector to another and a cable is cut to length for you.';
      this.announce(how);

      return refused(how);
    }
    this.pendingPin_ = at;
    const r = this.ctx_.act({ type: 'build.add', partId });
    if (!r.ok) {
      this.pendingPin_ = null;
      this.announce(r.message);

      return r;
    }
    const id = String(r.data?.deviceId);
    this.undo_.push({ label: `add ${this.ctx_.manager.device(id)?.label ?? partId}`, ops: [{ op: 'add', deviceId: id }] });
    this.pickedUp_(id);
    this.announce(`${r.message} It is on the bench; drag from its connector to lay a cable.`);
    this.emit_({ type: 'focus', focus: { at: 'device', id } });

    return r;
  }

  private restorePart_(id: string, at: Point | null): HamActionResult {
    const r = this.ctx_.act({ type: 'build.restore', deviceId: id });
    if (!r.ok) {
      this.announce(r.message);

      return r;
    }
    const box = this.geo_.box?.(id);
    this.pendingPin_ = at;
    this.pins.delete(id);
    if (at && box) this.pins.set(id, { x: at.x - box.w / 2, y: at.y - box.h / 2 });
    this.undo_.push({ label: `take the ${this.name_(id)} off the shelf`, ops: [{ op: 'stow', deviceId: id }] });
    this.pickedUp_(id);
    this.announce(`${r.message} ${this.ctx_.manager.device(id)?.kind === 'coax' ? 'Plug its ends into two connectors.' : 'It is on the bench.'}`);

    return r;
  }

  private pickedUp_(id: string): void {
    this.selection_ = { kind: 'device', id };
    this.emit_({ type: 'selected', selection: this.selection_ });
    this.changed_();
    this.pendingPin_ = null;
  }

  /** Take a laid cable away (its adapters go with it), recording how to lay it again */
  private removeCable_(v: BuiltCableView, ops: UndoOp[]): HamActionResult {
    const r = this.ctx_.act({ type: 'build.remove', deviceId: v.coaxId });
    if (!r.ok) return r;
    ops.push({
      op: 'remove-cable',
      coaxId: v.coaxId,
      a: v.ends[0].mate,
      b: v.ends[1].mate,
      type: v.type,
      lengthM: v.exactLengthM,
      adapterIds: [v.ends[0].adapterId, v.ends[1].adapterId],
    });
    this.forgetEnds_(v.coaxId);

    return r;
  }

  private forgetEnds_(id: string): void {
    this.loose.delete(`${id}:a`);
    this.loose.delete(`${id}:b`);
    if (this.tagOpen_ === id) this.tagOpen_ = null;
  }

  /**
   * Put a part or cable on the shelf: one the player took goes back to the shelf count; an authored one is stowed as it
   * is, so it can come back. A part fixed to the bench says why it stays.
   */
  putAway(id: string): HamActionResult {
    const m = this.ctx_.manager;
    const v = this.cable(id);
    if (v && !v.authored) {
      const ops: UndoOp[] = [];
      const r = this.removeCable_(v, ops);
      if (r.ok) {
        this.undo_.push({ label: 'take the cable away', ops });
        this.announce(`Coiled up the ${formatCoaxTag(v.type, v.lengthM)} cable and put it away.`);
      }
      this.selection_ = null;
      this.changed_();

      return r;
    }
    const d = m.device(id);
    if (!d) return refused('That is not on the bench.');
    const refuse = (msg: string): HamActionResult => {
      this.ctx_.feedback(msg, 'warning');
      this.announce(msg);

      return refused(msg);
    };
    const entry = m.built().find((b) => b.cfg.id === id);
    if (m.isLocked(id) || (entry && !entry.partId)) return refuse(`The ${d.label} is fixed to this bench and cannot be put away.`);
    const conns = m
      .connections()
      .filter((c) => c.a.deviceId === id || c.b.deviceId === id)
      .map((c) => ({ a: c.a, b: c.b }));
    const pin = this.pins.get(id) ?? null;
    const r = this.ctx_.act({ type: 'build.remove', deviceId: id });
    if (!r.ok) return refuse(r.message);
    this.pins.delete(id);
    this.forgetEnds_(id);
    this.selection_ = null;
    this.undo_.push(
      entry?.partId
        ? { label: `put the ${d.label} away`, ops: [{ op: 'remove-part', deviceId: id, partId: entry.partId, conns, pin }] }
        : { label: `put the ${d.label} on the shelf`, ops: [{ op: 'restore', deviceId: id, conns, pin }] }
    );
    this.announce(d.kind === 'coax' ? `Coiled up the ${d.label} and put it on the shelf.` : `Put the ${d.label} on the shelf.`);
    this.changed_();

    return r;
  }

  /** Change a cable's type or length */
  setCoax(coaxId: string, patch: { type?: CoaxTypeId; lengthM?: number }): HamActionResult | null {
    const v = this.cable(coaxId);
    if (!v) return null;
    if ((patch.type === undefined || patch.type === v.type) && (patch.lengthM === undefined || Math.abs(patch.lengthM - v.lengthM) < 1e-6)) return null;
    const r = this.ctx_.act({
      type: 'coax.set',
      deviceId: coaxId,
      ...(patch.type ? { coaxType: patch.type } : {}),
      ...(patch.lengthM !== undefined ? { lengthM: patch.lengthM } : {}),
    });
    if (!r.ok) {
      this.announce(r.message);

      return r;
    }
    if (!this.tagEntry_ || this.undo_.peek() !== this.tagEntry_) {
      this.tagEntry_ = { label: 'change the cable', ops: [{ op: 'coax', deviceId: coaxId, type: v.type, lengthM: v.exactLengthM }] };
      this.undo_.push(this.tagEntry_);
    }
    const now = this.ctx_.manager.device(coaxId)?.coax;
    if (now) this.announce(`Cable set to ${formatCoaxTag(now.type, now.lengthFt * FT_TO_M)}.`);
    this.changed_();

    return r;
  }

  /** Take a cable's tag in the hand to change its type or length */
  openTag(coaxId: string): void {
    this.tagOpen_ = coaxId;
    this.tagEntry_ = null;
    this.changed_();
    this.emit_({ type: 'focus', focus: { at: 'tag-length', coaxId } });
    const v = this.cable(coaxId);
    if (v) this.announce(`Holding the cable tag: ${formatCoaxTag(v.type, v.lengthM)}. Set its type and length in Parts and cables; Tab moves between them.`);
  }

  closeTag(): void {
    const coaxId = this.tagOpen_;
    if (!coaxId) return;
    this.closeTagQuiet_();
    this.changed_();
    this.emit_({ type: 'focus', focus: { at: 'tag', coaxId } });
  }

  private closeTagQuiet_(): void {
    if (!this.tagOpen_) return;
    this.tagOpen_ = null;
    this.tagEntry_ = null;
  }

  setShelfOpen(open: boolean, focusFirst = false): void {
    if (!this.build) return;
    this.shelfOpen_ = open;
    this.changed_();
    const parts = this.shelf();
    if (open && focusFirst && parts[0]) this.emit_({ type: 'focus', focus: { at: 'part', partId: parts[0].partId } });
    this.announce(open ? `Parts drawer open: ${parts.map((p) => `${p.label}, ${p.left} left`).join('; ')}.` : 'Parts drawer closed.');
  }

  /** Put a part at a place, kept on the bench. No undo step: `dropPart` records the whole move. */
  move(id: string, to: Point): void {
    this.pins.set(id, this.geo_.clamp?.(id, to) ?? to);
  }

  /** A carried part let go: plugged into what it was dropped on, unplugged if it was pulled off, else just moved */
  dropPart(drop: PartDrop): HamActionResult | null {
    const { id, seat, mate } = drop;
    const name = (x: string): string => this.name_(x);
    const ops: UndoOp[] = [{ op: 'move', deviceId: id, from: drop.from }];
    if (seat && !drop.pulled) return null;
    if (seat && mate && same(mate.target, { deviceId: seat.parentId, portId: seat.host }) && mate.own.portId === seat.own) {
      this.announce(`The ${name(id)} is back in the ${name(seat.parentId)}.`);

      return null;
    }
    const warn = (r: HamActionResult): HamActionResult => {
      this.ctx_.feedback(r.message, 'warning');
      this.announce(r.message);

      return r;
    };
    let result: HamActionResult | null = null;
    if (seat) {
      const c = this.ctx_.manager.connection(seat.connId);
      const r = this.ctx_.act({ type: 'disconnect', connectionId: seat.connId });
      if (!r.ok) return warn(r);
      if (c) ops.push({ op: 'disconnect', a: c.a, b: c.b });
      result = r;
    }
    if (mate) {
      const r = this.ctx_.act({ type: 'connect', a: mate.own, b: mate.target });
      if (r.ok) {
        ops.push({ op: 'connect', a: mate.own, b: mate.target });
        // The way to the connector is not a place it was put: unplugged, it goes back to where it lay
        if (drop.from) this.pins.set(id, drop.from);
        else this.pins.delete(id);
        if (this.build) this.undo_.push({ label: `plug in the ${name(id)}`, ops });
        const msg = `Plugged the ${name(id)} into the ${this.connectorLabel(mate.target)}.`;
        this.announce(msg);
        this.ctx_.feedback(msg, 'success');

        return { ...r, message: msg };
      }
      result = warn(r);
    }
    const pin = this.pins.get(id);
    const at = pin ? this.geo_.settle?.(id, pin) : null;
    if (at) this.pins.set(id, at);
    if (this.build) this.undo_.push({ label: seat ? `unplug the ${name(id)}` : `move the ${name(id)}`, ops });
    if (seat) this.announce(`Unplugged the ${name(id)} from the ${name(seat.parentId)}. It is free on the bench.`);

    return result;
  }

  /** Take a part off whatever it is plugged straight into */
  unplugPart(id: string): HamActionResult | null {
    const seat = this.seats().get(id);
    const box = this.geo_.box?.(id) ?? null;
    if (!seat || (this.geo_.box && !box)) {
      const msg = `The ${this.name_(id)} is not plugged into anything.`;
      this.announce(msg);

      return refused(msg);
    }
    const from = box ? { x: box.x, y: box.y } : (this.pins.get(id) ?? null);
    if (box) this.pins.set(id, { x: box.x, y: box.y + box.h + 30 });
    const r = this.dropPart({ id, from, seat, pulled: true, mate: null });
    this.changed_();
    if (r?.ok) this.rest_(id);
    this.emit_({ type: 'focus', focus: { at: 'device', id } });

    return r;
  }

  private nudge_(id: string, dir: 'left' | 'right' | 'up' | 'down', big: boolean): void {
    const box = this.geo_.box?.(id);
    const from = this.pins.get(id) ?? (box ? { x: box.x, y: box.y } : null);
    if (!from || (this.geo_.box && !box)) return;
    const d = big ? NUDGE_BIG : NUDGE;
    const [dx, dy] = dir === 'left' ? [-d, 0] : dir === 'right' ? [d, 0] : dir === 'up' ? [0, -d] : [0, d];
    // A run of nudges undoes as one step
    const label = `nudge ${id}`;
    const running = this.undo_.peek()?.label === label;
    this.move(id, { x: from.x + dx, y: from.y + dy });
    if (!running) this.undo_.push({ label, ops: [{ op: 'move', deviceId: id, from }] });
    this.changed_();
    this.announce(`Moved the ${this.name_(id)} ${dir}.`);
  }

  /* ---------------- Undo ---------------- */

  /** Take back the last build action by running its inverse */
  undo(): void {
    const e = this.undo_.pop();
    if (!e) {
      this.announce('Nothing to undo.');

      return;
    }
    if (this.tagEntry_ === e) this.tagEntry_ = null;
    const ops = [...e.ops].reverse();
    for (const [i, op] of ops.entries()) {
      const bad = this.invert_(op);
      if (!bad) continue;
      // Refused by the station: keep what has not been undone so Ctrl+Z can try again, and say why
      const rest = e.ops.slice(0, e.ops.length - i - (bad.retry ? 0 : 1));
      if (rest.length) this.undo_.push({ label: e.label, ops: rest });
      this.changed_();
      this.ctx_.feedback(`Could not undo ${e.label}: ${bad.reason}`, 'warning');
      this.announce(`Could not undo ${e.label}: ${bad.reason}`);

      return;
    }
    this.changed_();
    this.ctx_.feedback(`Undone: ${e.label}.`, 'info');
    this.announce(`Undone: ${e.label}.`);
  }

  /** Run the inverse of one step; a station refusal comes back (retry when nothing of the step was done yet) */
  private invert_(op: UndoOp): { reason: string; retry: boolean } | null {
    const m = this.ctx_.manager;
    const map = this.remap_;
    let bad: { reason: string; retry: boolean } | null = null;
    let acts = 0;
    const act = (a: HamAction): HamActionResult => {
      const r = this.ctx_.act(a);
      acts++;
      if (!r.ok && !bad) bad = { reason: r.message, retry: acts === 1 };

      return r;
    };
    const replug = (conns: { a: PortRef; b: PortRef }[]): void => {
      for (const c of conns) act({ type: 'connect', a: remapRef(c.a, map), b: remapRef(c.b, map) });
    };
    switch (op.op) {
      case 'add':
      case 'stow': {
        const id = op.op === 'add' ? remapId(op.deviceId, map) : op.deviceId;
        act({ type: 'build.remove', deviceId: id });
        this.pins.delete(id);
        break;
      }
      case 'cable':
        act({ type: 'build.remove', deviceId: remapId(op.coaxId, map) });
        break;
      case 'remove-part': {
        this.pendingPin_ = op.pin;
        const r = act({ type: 'build.add', partId: op.partId });
        this.pendingPin_ = null;
        if (!r.ok) break;
        const id = String(r.data?.deviceId);
        map.set(op.deviceId, id);
        if (op.pin) this.pins.set(id, op.pin);
        replug(op.conns);
        break;
      }
      case 'remove-cable': {
        if (!op.a || !op.b) {
          this.announce('That cable had a loose end, so it cannot be laid again by undo. Drag a new one.');
          break;
        }
        const r = act({ type: 'build.cable', a: remapRef(op.a, map), b: remapRef(op.b, map), coax: { type: op.type, lengthM: op.lengthM }, withAdapters: true });
        if (!r.ok) break;
        const fresh = String(r.data?.coaxId);
        map.set(op.coaxId, fresh);
        const ends = this.cable(fresh)?.ends;
        op.adapterIds.forEach((old, i) => {
          const now = ends?.[i].adapterId;
          if (old && now) map.set(old, now);
        });
        break;
      }
      case 'connect': {
        const a = remapRef(op.a, map);
        const c = m.connectionAt(a.deviceId, a.portId);
        if (c) act({ type: 'disconnect', connectionId: c.id });
        break;
      }
      case 'disconnect':
        replug([op]);
        break;
      case 'coax':
        act({ type: 'coax.set', deviceId: remapId(op.deviceId, map), coaxType: op.type, lengthM: op.lengthM });
        break;
      case 'move':
        if (op.from) this.pins.set(remapId(op.deviceId, map), op.from);
        else this.pins.delete(remapId(op.deviceId, map));
        break;
      case 'loose':
        if (op.from) this.loose.set(op.key, op.from);
        else this.loose.delete(op.key);
        break;
      case 'restore': {
        if (!act({ type: 'build.restore', deviceId: op.deviceId }).ok) break;
        if (op.pin) this.pins.set(op.deviceId, op.pin);
        replug(op.conns);
        break;
      }
      default:
        break;
    }

    return bad;
  }

  /* ---------------- Pointer clicks and keys ---------------- */

  /** What a click (or Space, or Enter on a control) does. Twice on the same thing soon after is a close look. */
  activate(f: BenchFocus): void {
    switch (f.at) {
      case 'screen':
        this.emit_({ type: 'open', what: 'program', id: SDR_PROGRAM, deviceId: f.id });

        return;
      case 'inspect':
        this.inspect(this.selection_);

        return;
      case 'put-away':
        if (this.selection_?.kind === 'device') this.putAway(this.selection_.id);

        return;
      case 'tag-close':
        this.closeTag();

        return;
      case 'tag-type':
        this.setCoax(f.coaxId, { type: f.type });
        this.emit_({ type: 'focus', focus: f });

        return;
      case 'tag-step':
        this.stepTag_(f.coaxId, f.dir, false);

        return;
      case 'tag-ruler':
        if (f.fraction !== null && this.build) this.setCoax(f.coaxId, { lengthM: lengthAtFraction(f.fraction, this.build) });

        return;
      case 'tag-card':
      case 'tag-length':
        return;
      case 'tag':
        this.openTag(f.coaxId);

        return;
      default:
        break;
    }
    this.closeTagQuiet_();
    switch (f.at) {
      case 'drawer':
        this.setShelfOpen(!this.shelfOpen_);

        return;
      case 'part':
        if ((this.shelf().find((p) => p.partId === f.partId)?.left ?? 0) > 0) this.addPart(f.partId, null);

        return;
      case 'plug':
        this.pickUpEnd(f.coaxId, f.side);

        return;
      case 'connector':
        this.clickConnector(f.ref);

        return;
      case 'bench':
        if (this.held_) this.putDown();
        else this.changed_();

        return;
      default:
        break;
    }
    const what = this.selectionAt(f);
    this.held_ = null;
    // The first click redraws the bench, so a host's own double-click may never fire
    const now = performance.now();
    const again = this.lastClick_ !== null && now - this.lastClick_.at < DOUBLE_CLICK_MS && JSON.stringify(this.lastClick_.what) === JSON.stringify(what);
    this.lastClick_ = again ? null : { at: now, what };
    if (again) this.inspect(what);
    else this.select(what);
  }

  /** The thing a focus stands for, when it is one the player can select */
  selectionAt(f: BenchFocus): BenchSelection {
    if (f.at === 'device' || f.at === 'cable') return { kind: 'device', id: f.id };

    return f.at === 'connection' ? { kind: 'conn', id: f.id } : null;
  }

  private stepTag_(coaxId: string, dir: 1 | -1, preset: boolean): void {
    const build = this.build;
    const v = this.cable(coaxId);
    if (build && v) this.setCoax(coaxId, { lengthM: preset ? stepPreset(v.lengthM, dir, build) : stepLength(v.lengthM, dir, build) });
  }

  /** A key pressed on something on the bench. True: the bench used it, so the host stops the browser's own action. */
  handleKey(k: BenchKey, f: BenchFocus): boolean {
    const { key } = k;
    if (f.at === 'tag-length' && this.lengthKey_(key, f.coaxId)) return true;
    const press = key === 'Enter' || key === ' ';
    if (f.at === 'tag-type' && this.build && (key.startsWith('Arrow') || press)) {
      const types = coaxTypesOf(this.build);
      const cur = types.indexOf(f.type);
      const type = press ? f.type : types[(cur + (key === 'ArrowRight' || key === 'ArrowDown' ? 1 : types.length - 1)) % types.length];
      this.setCoax(f.coaxId, { type });
      this.emit_({ type: 'focus', focus: { ...f, type } });

      return true;
    }
    if (key === 'Escape' && this.tagOpen_) {
      this.closeTag();

      return true;
    }
    if (press) {
      const what = key === 'Enter' ? this.selectionAt(f) : null;
      if (what) this.inspect(what);
      else this.activate(f);

      return true;
    }
    if ((key === 'u' || key === 'U') && !k.ctrlKey && !k.metaKey && !k.altKey && (f.at === 'device' || f.at === 'screen')) {
      this.unplugPart(f.id);

      return true;
    }
    if (key === 'Delete' || key === 'Backspace') {
      const id = this.build ? this.deleteTarget_(f) : null;
      if (id) this.putAway(id);

      return id !== null;
    }
    const dir = key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : null;
    if (this.held_ && (dir || key === 'Tab')) {
      const back = key === 'Tab' ? k.shiftKey : dir === 'left' || dir === 'up';
      this.focusTarget_(back ? -1 : 1, f.at === 'connector' ? portKey(f.ref.deviceId, f.ref.portId) : null);

      return true;
    }
    if (!dir) return false;
    if (f.at === 'connector') return this.focusNeighbor_(f.ref, dir);
    if (this.build && (f.at === 'device' || f.at === 'screen')) {
      this.nudge_(f.id, dir, !!k.shiftKey);

      return true;
    }

    return false;
  }

  /**
   * A key pressed anywhere on the page while the bench is in view. `inBench`: the focus is on something on the bench
   * (`handleKey` has seen the key already). The host does not call this while the player is typing in a field.
   */
  handleGlobalKey(k: BenchKey, inBench: boolean): boolean {
    const { key } = k;
    if (key === 'Escape' && this.held_) {
      this.putDown();

      return true;
    }
    if (!this.build) return false;
    if ((k.ctrlKey || k.metaKey) && !k.shiftKey && (key === 'z' || key === 'Z')) {
      this.undo();

      return true;
    }
    // Delete with the selection made by a click (focus left on the page): put the selected part or cable away
    if ((key === 'Delete' || key === 'Backspace') && !inBench && this.selection_?.kind === 'device') {
      this.putAway(this.selection_.id);

      return true;
    }
    if ((key === 'a' || key === 'A') && !k.ctrlKey && !k.metaKey && !k.altKey) {
      this.setShelfOpen(true, true);

      return true;
    }

    return false;
  }

  private lengthKey_(key: string, coaxId: string): boolean {
    const build = this.build;
    if (!build) return false;
    const now = this.cable(coaxId)?.lengthM ?? 0;
    const stops = lengthStops(build);
    const next: Record<string, () => number> = {
      ArrowRight: () => stepLength(now, 1, build),
      ArrowUp: () => stepLength(now, 1, build),
      ArrowLeft: () => stepLength(now, -1, build),
      ArrowDown: () => stepLength(now, -1, build),
      PageUp: () => stepPreset(now, 1, build),
      PageDown: () => stepPreset(now, -1, build),
      Home: () => stops[0],
      End: () => stops[stops.length - 1],
    };
    const lengthM = Object.hasOwn(next, key) ? next[key]() : null;
    if (lengthM === null) return false;
    this.setCoax(coaxId, { lengthM });

    return true;
  }

  private deleteTarget_(f: BenchFocus): string | null {
    if (f.at === 'device' || f.at === 'screen' || f.at === 'cable') return f.id;
    if (f.at === 'tag') return f.coaxId;

    return (f.at === 'put-away' || f.at === 'bench') && this.selection_?.kind === 'device' ? this.selection_.id : null;
  }

  private focusNeighbor_(ref: PortRef, dir: 'left' | 'right' | 'up' | 'down'): boolean {
    const spots = this.spots_().map((s) => ({ ...s, key: portKey(s.deviceId, s.portId) }));
    const from = spots.find((s) => same(s, ref));
    if (!from) return false;
    const next = spotInDirection(
      from,
      spots.filter((s) => s !== from),
      dir
    );
    const to = spots.find((s) => s.key === next?.key);
    if (to) this.emit_({ type: 'focus', focus: { at: 'connector', ref: { deviceId: to.deviceId, portId: to.portId } } });

    return true;
  }

  /** Keyboard while a plug is held: visit only the connectors it can go to, nearest first */
  private focusTarget_(dir: 1 | -1, current: string | null): void {
    const held = this.held_;
    if (!held) return;
    const spots = this.spots_();
    const targets = [...this.targets(held).values()].filter((t) => t.plan.ok && !t.home);
    const at = (r: PortRef): Point | undefined => spots.find((s) => same(s, r));
    if (targets.length === 0) {
      this.announce('There is no connector this plug can go to.');

      return;
    }
    const placed = targets.flatMap((t) => {
      const p = at(t.ref);

      return p ? [{ key: portKey(t.ref.deviceId, t.ref.portId), x: p.x, y: p.y }] : [];
    });
    const from = this.geo_.anchor?.(held) ?? at(held.plug) ?? placed[0];
    const order = orderTargets(from, placed);
    const cur = order.findIndex((s) => s.key === current);
    const next = order[cur < 0 ? (dir > 0 ? 0 : order.length - 1) : (cur + dir + order.length) % order.length];
    const t = targets.find((x) => portKey(x.ref.deviceId, x.ref.portId) === next.key);
    if (!t?.plan.ok) return;
    this.emit_({ type: 'focus', focus: { at: 'connector', ref: t.ref } });
    const what = t.plan.via === 'cable' ? 'lays a new coax' : t.plan.via === 'recable' ? 're-lays the cable' : 'plugs it in';
    const extra = t.plan.adapters.length ? ` with ${t.plan.adapters.map(fittedText).join(' and ')}` : '';
    this.announce(`${this.connectorLabel(t.ref)}: Enter ${what}${extra}.`);
  }
}
