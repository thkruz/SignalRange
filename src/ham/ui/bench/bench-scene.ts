/**
 * @file bench-scene - Clickable drawing of the equipment at the current location
 * @description Draws every visible device with bench-shapes, its ports as connector dots and each
 * connection as a cable. Click a device or a cable to select it (the close-up shows what you can
 * do with it). Click a free port to pick up that plug, then click another port to plug it in, or
 * drag from a port and drop on another (compatible connectors glow, a drop snaps to the nearest
 * one); click the same port again or press Escape to put it down. A cable is only drawn as loose
 * after the player has inspected that connection, so the drawing never gives the fault away.
 *
 * On a bench with a `build` block (free wiring) the scene also has a parts drawer, lays a coax
 * between any two RF connectors (adapters fitted automatically), draws each built coax as one wire
 * with a paper tag that opens to set type and length, lets cable ends be dragged off and on, parts be
 * moved, and undoes build actions with Ctrl+Z. The SVG holds a static group (rebuilt when the
 * state changes) and an overlay group the drag draws into, so a re-render never breaks a drag.
 *
 * Test ids: ham-bench-scene, ham-bench-dev-<deviceId>, ham-port-<deviceId>-<portId>,
 * ham-bench-conn-<connectionId>, ham-bench-live; build mode ids in bench-build-draw.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { SIGNALBENCH_NAME, SIGNALBENCH_NOT_RUNNING } from '@app/sdr/app/signalbench';
import type { BenchBuildConfig } from '../../ham-station-config';
import type { HamAction, HamStationManager } from '../../ham-station-manager';
import type { PortDef } from '../../ham-types';
import type { CoaxTypeId } from '../../rf/feedline';
import { validateConnection } from '../../rf/rf-path';
import type { DeviceRuntime } from '../../station/station-devices';
import type { PortRef } from '../../station/station-physical';
import type { HamActionResult, PanelContext } from '../station-panel';
import { h, PASSIVE_KINDS, PORTABLE_KINDS, tid } from '../ui-kit';
import {
  cableSvg,
  coilSvg,
  DRAWER_H,
  type DrawerPart,
  drawerSvg,
  looseSpot,
  partIcon,
  rulerFractionAt,
  TAG_CARD_H,
  TAG_CARD_W,
  tagCardSvg,
  tagSize,
  tagSvg,
} from './bench-build-draw';
import { type BenchLayout, cableMid, cablePath, layoutBench, type PortSpot, portKey, type SeatLink } from './bench-layout';
import { deviceShape } from './bench-shapes';
import {
  type BuiltCableView,
  builtCables,
  clampToArea,
  coaxLabel,
  coaxTypesOf,
  collapseLinks,
  connectorName,
  DRAG_THRESHOLD_PX,
  findFreeSpot,
  formatCoaxTag,
  formatLength,
  groupOf,
  hiddenBuiltIds,
  type LinkEnd,
  type LinkPlan,
  lengthAtFraction,
  lengthStops,
  type MateCandidate,
  mateHint,
  mateSnap,
  nearestFreeSpot,
  nearestTarget,
  orderTargets,
  planLink,
  planWire,
  pulledFree,
  type Rect,
  remapId,
  remapRef,
  type Spot,
  spotInDirection,
  stepLength,
  stepPreset,
  UndoStack,
} from './bench-wiring';
import { jobTags } from './job-tags';
import { LIVE_TRACE_FLOOR_DBFS, type LiveReadout, liveReadoutSource, liveReadoutWanted, meterText, onLiveReadoutSourceChange, tracePoints } from './sdr-live-readout';

export type BenchSelection = { kind: 'device'; id: string } | { kind: 'conn'; id: string } | null;

const SVG_NS = 'http://www.w3.org/2000/svg';
const esc = (s: string): string => s.replace(/[&<>"]/gu, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);
const CABLE_KINDS: readonly string[] = ['coax', 'dc-lead'];
const NUDGE = 10;
const NUDGE_BIG = 40;
/** Shelf slot ids: an authored part put away, and the coil of spare coax */
const STOWED_PREFIX = 'stowed:';
const SPARE_COAX = 'spare-coax';

export function benchDevices(m: HamStationManager): Readonly<DeviceRuntime>[] {
  return m.devices().filter((d) => !d.removed && !d.spare && (d.location === m.location || PORTABLE_KINDS.includes(d.kind)));
}

/** The SDR (if any) whose USB plug is in this laptop */
export function sdrOnLaptop(m: HamStationManager, laptopId: string): string | null {
  return sdrsOnLaptop(m, laptopId)[0] ?? null;
}

/** Every SDR whose USB is in this laptop, in plug-in order */
export function sdrsOnLaptop(m: HamStationManager, laptopId: string): string[] {
  const out: string[] = [];
  for (const c of m.connections()) {
    const ends = [c.a, c.b];
    const lap = ends.find((e) => e.deviceId === laptopId);
    const other = ends.find((e) => e.deviceId !== laptopId);
    if (lap && other && m.device(other.deviceId)?.kind === 'sdr' && !out.includes(other.deviceId)) out.push(other.deviceId);
  }

  return out;
}

/** Small job-tag text under a device's name, when the learner has tagged it */
function tagLabel(m: HamStationManager, deviceId: string, b: { x: number; y: number; w: number; h: number }): string {
  const text = jobTags.deviceTagText(m, deviceId);

  return text
    ? `<text class="bd-tag" fill="#79c0ff" font-size="11" font-family="system-ui, sans-serif" x="${(b.x + b.w / 2).toFixed(1)}" y="${(b.y + b.h + 30).toFixed(1)}" text-anchor="middle" pointer-events="none">${esc(text)}</text>`
    : '';
}

/** "an SMA to UHF adapter": the planner's label without plug/jack, with the article it is read with */
export function fittedText(label: string): string {
  const short = label.replace(/ (plug|jack)\b/gu, '');
  // Initialisms read letter by letter: "an SMA", "a UHF", "an N", "a BNC"
  const vowelSound = /^[AEFHILMNORSX](?:[A-Z]|\b)/u.test(short) || /^[aeiou]/iu.test(short);

  return `${vowelSound ? 'an' : 'a'} ${short}`;
}

/** A plug the player holds: picked off a free connector, lifted off one it was in, or a loose cable end */
interface HeldPlug {
  plug: PortRef;
  /** The mating this plug is lifted out of (null: it was free) */
  conn: { id: string; a: PortRef; b: PortRef } | null;
  /** Built cable this plug ends, and which end */
  coaxId: string | null;
  side: 'a' | 'b' | null;
  /** For a built cable: where its other end is plugged in */
  builtOther?: PortRef | null;
}

type UndoOp =
  | { op: 'add'; deviceId: string }
  | { op: 'cable'; coaxId: string }
  | { op: 'remove-part'; deviceId: string; partId: string; conns: { a: PortRef; b: PortRef }[]; pin: { x: number; y: number } | null }
  | { op: 'remove-cable'; coaxId: string; a: PortRef | null; b: PortRef | null; type: CoaxTypeId; lengthM: number; adapterIds: [string | null, string | null] }
  | { op: 'connect'; a: PortRef; b: PortRef }
  | { op: 'disconnect'; a: PortRef; b: PortRef }
  | { op: 'coax'; deviceId: string; type: CoaxTypeId; lengthM: number }
  | { op: 'move'; deviceId: string; from: { x: number; y: number } | null }
  | { op: 'loose'; key: string; from: { x: number; y: number } | null }
  /** An authored part went onto the shelf: take it out again and plug it back where it was */
  | { op: 'restore'; deviceId: string; conns: { a: PortRef; b: PortRef }[]; pin: { x: number; y: number } | null }
  /** An authored part came off the shelf: put it back */
  | { op: 'stow'; deviceId: string };

interface UndoEntry {
  label: string;
  ops: UndoOp[];
}

interface Target {
  ref: PortRef;
  spot: PortSpot;
  plan: LinkPlan;
  /** The connector the held plug is already in: dropping there changes nothing */
  home: boolean;
  /** The two parts plug straight into each other: a wire is never drawn, the hint says to move the part */
  mate?: boolean;
  /** Names of the shelf adapters a new cable here would be fitted with (the drop note names the real parts) */
  shelf?: string[];
}

type Drag =
  | { type: 'plug'; held: HeldPlug; anchor: PortSpot; targets: Map<string, Target>; snap: string | null }
  | { type: 'part'; partId: string }
  | {
      type: 'body';
      id: string;
      from: { x: number; y: number };
      grab: { x: number; y: number };
      /** What the part is plugged straight into (it comes off once pulled past PULL_FREE) */
      seat: SeatLink | null;
      start: { x: number; y: number };
      pulled: boolean;
      /** The mating it would plug into if dropped now */
      mate: MateCandidate | null;
    }
  | { type: 'cable'; coaxId: string }
  | { type: 'pan'; client: { x: number; y: number }; from: Rect; scale: number };

type PressSource =
  | { type: 'port'; ref: PortRef }
  | { type: 'plug'; coaxId: string; side: 'a' | 'b' }
  | { type: 'part'; partId: string }
  | { type: 'body'; id: string }
  | { type: 'cable'; coaxId: string }
  | { type: 'pan' };

interface View {
  layout: BenchLayout;
  cables: Map<string, { view: BuiltCableView; a: PortSpot; b: PortSpot }>;
  area: Rect | null;
  drawer: Rect | null;
  tagCard: { coaxId: string; x: number; y: number } | null;
}

export class BenchScene {
  readonly el: HTMLElement;
  private readonly svg_: SVGSVGElement;
  private readonly static_: SVGGElement;
  private readonly overlay_: SVGGElement;
  private readonly live_: HTMLElement;
  private readonly ctx_: PanelContext;
  private readonly onSelect_: (s: BenchSelection) => void;
  private readonly onInspect_: (s: BenchSelection) => void;
  private selection_: BenchSelection = null;
  private armed_: HeldPlug | null = null;
  private sig_ = '';
  private readonly boundKey_: (e: KeyboardEvent) => void;
  // Build mode UI state: session only, dropped when the station is rebuilt (Reset)
  private manager_: HamStationManager | null = null;
  /** Where the player put each part, per location: the bench is a fixed canvas after its first layout */
  private readonly pinsAt_ = new Map<string, Map<string, { x: number; y: number }>>();
  private readonly loose_ = new Map<string, { x: number; y: number }>();
  private readonly extents_ = new Map<string, Rect>();
  /** Pan and zoom per location (the viewBox); absent = the whole extent */
  private readonly views_ = new Map<string, Rect>();
  private drawerOpen_ = false;
  private tagOpen_: string | null = null;
  /** The undo entry the open tag is writing into, so one tag visit undoes as one step */
  private tagEntry_: UndoEntry | null = null;
  private pendingPin_: { x: number; y: number } | null = null;
  /** The mating a dragged part is being pulled out of: left out of the seating while the drag lasts */
  private unseat_: string | null = null;
  /** A hint left near the pointer after a drop (cleared by the next press) */
  private keepNote_: { text: string; x: number; y: number } | null = null;
  private readonly undo_ = new UndoStack<UndoEntry>();
  private readonly remap_ = new Map<string, string>();
  private view_: View | null = null;
  // Pointer
  private press_: { x: number; y: number; id: number; src: PressSource; scene: { x: number; y: number } | null } | null = null;
  private drag_: Drag | null = null;
  private suppressClick_ = false;
  private frame_: number | null = null;
  /** Stops following the current press over the window; null when nothing is pressed */
  private offPress_: (() => void) | null = null;
  private liveTimer_: ReturnType<typeof setInterval> | null = null;
  private offLiveSource_: (() => void) | null = null;
  private lastClick_: { at: number; what: BenchSelection } | null = null;

  constructor(ctx: PanelContext, onSelect: (s: BenchSelection) => void, onInspect: (s: BenchSelection) => void = onSelect) {
    this.ctx_ = ctx;
    this.onSelect_ = onSelect;
    this.onInspect_ = onInspect;
    this.svg_ = document.createElementNS(SVG_NS, 'svg');
    this.svg_.setAttribute('class', 'ham-bench-svg');
    this.svg_.setAttribute('role', 'group');
    this.svg_.setAttribute(
      'aria-label',
      'Equipment on the bench. Click a part to select it, double-click or press Enter to inspect it; drag a part to move it; click or drag from a connector to pick up the plug. Arrow keys move between connectors.'
    );
    this.static_ = document.createElementNS(SVG_NS, 'g');
    this.static_.setAttribute('class', 'bench-static');
    this.overlay_ = document.createElementNS(SVG_NS, 'g');
    this.overlay_.setAttribute('class', 'bench-overlay');
    this.overlay_.setAttribute('pointer-events', 'none');
    this.overlay_.setAttribute('aria-hidden', 'true');
    this.svg_.append(this.static_, this.overlay_);
    this.svg_.addEventListener('click', (e) => this.onClick_(e));
    this.svg_.addEventListener('dblclick', (e) => this.onDblClick_(e));
    this.svg_.addEventListener('wheel', (e) => this.onWheel_(e), { passive: false });
    this.svg_.addEventListener('keydown', (e) => this.onKey_(e));
    this.svg_.addEventListener('pointerdown', (e) => this.onPointerDown_(e));
    this.svg_.addEventListener('pointermove', (e) => this.onPointerMove_(e));
    this.svg_.addEventListener('pointerup', (e) => this.onPointerUp_(e));
    this.svg_.addEventListener('pointercancel', () => this.cancelDrag_());
    this.svg_.addEventListener('pointerleave', () => {
      if (!this.drag_) this.showNote_(null);
    });
    this.live_ = h('div', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'data-testid': 'ham-bench-live' });
    this.el = h('div', { class: 'ham-bench', id: 'ham-bench-scene', 'data-testid': 'ham-bench-scene' });
    // A quiet switch in the corner: part names and cable tags off until the pointer is over them
    const labelsBtn = h(
      'button',
      { type: 'button', class: 'ham-bench-labels', 'aria-pressed': 'true', 'data-testid': 'ham-bench-labels', title: 'Show part names and cable tags' },
      'Labels'
    );
    labelsBtn.addEventListener('click', () => {
      const on = labelsBtn.getAttribute('aria-pressed') !== 'true';
      labelsBtn.setAttribute('aria-pressed', String(on));
      this.svg_.classList.toggle('labels-off', !on);
    });
    this.el.append(this.svg_ as unknown as Node, labelsBtn, this.live_);
    this.boundKey_ = (e: KeyboardEvent) => this.onDocKey_(e);
    document.addEventListener('keydown', this.boundKey_);
    // The laptop's screen shows the SDR program's trace and meter a few times a second (sandbox only: a source exists only there)
    this.liveTimer_ = setInterval(() => this.updateLive_(), 250);
    this.offLiveSource_ = onLiveReadoutSourceChange(() => this.render(this.ctx_.manager));
  }

  /** Set the laptop screen's trace and meter from the SDR program's readout; nothing but "SDR not running" while it is stopped */
  private updateLive_(): void {
    const screen = this.svg_.querySelector('[data-live]');
    if (!screen) return;
    const src = liveReadoutSource() ?? ((): LiveReadout => ({ running: false, tunedMHz: 0, levelDbfs: null, traceDbfs: [] }));
    const [bx, by, bw, bh] = (screen.getAttribute('data-box') ?? '0,0,0,0').split(',').map(Number) as [number, number, number, number];
    const r = src();
    const on = r.running;
    screen.setAttribute('data-live', on ? 'on' : 'off');
    const set = (id: string, text: string): void => {
      const el = screen.querySelector(`[data-testid="${id}"]`);
      if (el && el.textContent !== text) el.textContent = text;
    };
    set('ham-bench-live-freq', on ? `${r.tunedMHz.toFixed(3)} MHz` : '');
    set('ham-bench-live-meter', on ? meterText(r.levelDbfs) : '');
    set('ham-bench-live-off', on ? '' : SIGNALBENCH_NOT_RUNNING);
    screen.querySelector('[data-testid="ham-bench-live-trace"]')?.setAttribute('points', on ? tracePoints(r.traceDbfs, bx, by, bw, bh) : '');
    if (on && r.levelDbfs !== null) screen.setAttribute('data-level', r.levelDbfs.toFixed(1));
    else screen.removeAttribute('data-level');
    screen.setAttribute('data-floor', String(LIVE_TRACE_FLOOR_DBFS));
  }

  private loc_(): string {
    return this.manager_?.location ?? '';
  }

  private get pins_(): Map<string, { x: number; y: number }> {
    const loc = this.loc_();
    let m = this.pinsAt_.get(loc);
    if (!m) {
      m = new Map();
      this.pinsAt_.set(loc, m);
    }

    return m;
  }

  private get extent_(): Rect | null {
    return this.extents_.get(this.loc_()) ?? null;
  }

  private set extent_(r: Rect | null) {
    if (r) this.extents_.set(this.loc_(), r);
  }

  /** The visible part of the bench: the player's pan and zoom, else the whole fixed extent */
  private viewBox_(): Rect | null {
    return this.views_.get(this.loc_()) ?? this.extent_;
  }

  get selection(): BenchSelection {
    return this.selection_;
  }

  /** Build actions that Ctrl+Z can take back */
  get undoDepth(): number {
    return this.undo_.size;
  }

  select(s: BenchSelection): void {
    this.selection_ = s;
    this.render(this.ctx_.manager, true);
    this.onSelect_(s);
  }

  /** Select and open the close-up over the bench (double-click, Enter, the Inspect tab) */
  inspect(s: BenchSelection): void {
    this.selection_ = s;
    this.render(this.ctx_.manager, true);
    this.onInspect_(s);
  }

  /** The bench is holding something (a plug, a drag, an open tag): Escape is for that first */
  get busy(): boolean {
    return this.armed_ !== null || this.drag_ !== null || this.tagOpen_ !== null;
  }

  dispose(): void {
    document.removeEventListener('keydown', this.boundKey_);
    if (this.frame_ !== null) cancelAnimationFrame(this.frame_);
    if (this.liveTimer_ !== null) clearInterval(this.liveTimer_);
    this.offLiveSource_?.();
    this.offPress_?.();
    this.el.remove();
  }

  /** Say something in the bench's own live region (what was fitted, picked up, undone) */
  announce(msg: string): void {
    this.live_.textContent = '';
    this.live_.textContent = msg;
  }

  private build_(m: HamStationManager = this.ctx_.manager): BenchBuildConfig | undefined {
    return m.config.build;
  }

  /** A new manager is a new station (launch or Reset): placements, loose ends and undo history go with the old one */
  private adoptManager_(m: HamStationManager): void {
    if (this.manager_ === m) return;
    this.manager_ = m;
    this.pinsAt_.clear();
    this.loose_.clear();
    this.undo_.clear();
    this.remap_.clear();
    this.extents_.clear();
    this.views_.clear();
    this.tagOpen_ = null;
    this.tagEntry_ = null;
    this.drawerOpen_ = false;
    this.armed_ = null;
    this.cancelDrag_();
  }

  render(m: HamStationManager, force = false): void {
    this.adoptManager_(m);
    const build = this.build_(m);
    const built = build ? m.built() : [];
    const allDevs = benchDevices(m);
    const hidden = this.hiddenIds_(m, allDevs);
    const builtIds = new Set(built.map((b) => b.cfg.id));
    const authored = allDevs.filter((d) => d.kind === 'coax' && !builtIds.has(d.id)).map((d) => d.id);
    const devs = allDevs.filter((d) => !hidden.has(d.id));
    const conns = m.connections();
    const cableViews = builtCables(
      built,
      conns,
      (id) => m.device(id)?.coax,
      (id) => m.device(id)?.label ?? id,
      authored
    );
    if (this.tagOpen_ && !cableViews.some((c) => c.coaxId === this.tagOpen_)) this.tagOpen_ = null;
    const sig = JSON.stringify([
      m.location,
      devs.map((d) => [d.id, d.powered, d.location, m.energized(d.id)]),
      conns.map((c) => [c.id, c.seated, c.a, c.b, m.events(`inspect:${c.id}`).length > 0]),
      this.selection_,
      this.armed_,
      jobTags.version(m),
      [...this.pins_],
      [cableViews, [...this.loose_], this.unseat_],
      build ? [this.drawerOpen_, this.tagOpen_] : null,
      liveReadoutWanted(),
    ]);
    if (!force && sig === this.sig_) return;
    this.sig_ = sig;
    // Drop a selection whose target is gone (moved away, unplugged)
    if (this.selection_?.kind === 'device' && !allDevs.some((d) => d.id === this.selection_?.id)) this.selection_ = null;
    if (this.selection_?.kind === 'conn' && !conns.some((c) => c.id === this.selection_?.id)) this.selection_ = null;

    const layout = this.layout_(m, devs, build, hidden);
    const vb = this.viewBox_() ?? layout.bounds;
    this.svg_.setAttribute('viewBox', `${vb.x.toFixed(0)} ${vb.y.toFixed(0)} ${vb.w.toFixed(0)} ${vb.h.toFixed(0)}`);
    const drawerH = this.drawerH_(build);
    const area = this.extent_
      ? drawerH
        ? { x: this.extent_.x + 16, y: this.extent_.y + 12, w: this.extent_.w - 32, h: this.extent_.h - drawerH - 24 }
        : { ...this.extent_ }
      : null;
    const drawer = this.extent_ && drawerH ? { x: this.extent_.x + 8, y: this.extent_.y + this.extent_.h - DRAWER_H, w: this.extent_.w - 16, h: DRAWER_H - 8 } : null;
    const cables = new Map<string, { view: BuiltCableView; a: PortSpot; b: PortSpot }>();
    for (const v of cableViews) {
      const spots = this.cableSpots_(v, layout, area);
      if (!spots) continue;
      cables.set(v.coaxId, { view: v, ...spots });
      // An authored jumper's two plugs are connectors the player handles (guided missions name them)
      if (v.authored) {
        for (const [i, spot] of [spots.a, spots.b].entries()) {
          const end = v.ends[i];
          layout.ports.set(portKey(end.plug.deviceId, end.plug.portId), { ...spot, deviceId: end.plug.deviceId, portId: end.plug.portId });
        }
      }
    }
    let tagCard: View['tagCard'] = null;
    const open = this.tagOpen_ ? cables.get(this.tagOpen_) : undefined;
    if (open && area) {
      const mid = cableMid(open.a, open.b);
      const pos = clampToArea({ x: mid.x - TAG_CARD_W / 2, y: mid.y + 14, w: TAG_CARD_W, h: TAG_CARD_H }, { ...area, h: area.h + DRAWER_H });
      tagCard = { coaxId: open.view.coaxId, ...pos };
    }
    this.view_ = { layout, cables, area, drawer, tagCard };

    // Keep keyboard focus across the rebuild (ids are stable)
    const active = document.activeElement;
    const keepId = active && active !== this.svg_ && this.svg_.contains(active) ? active.id : '';
    this.static_.innerHTML = this.markup_(m, devs, conns, layout, build, cables, drawer, tagCard, hidden);
    if (keepId) {
      const again = document.getElementById(keepId) as unknown as SVGElement | null;
      if (again && again !== document.activeElement) again.focus?.();
    }
    this.updateLive_();
    this.svg_.classList.toggle('is-arming', this.armed_ !== null);
    this.svg_.classList.toggle('is-build', !!build);
    if (this.drag_?.type === 'plug') this.decorateTargets_(this.drag_.targets, this.drag_.snap);
    if (this.keepNote_ && !this.drag_) this.showNote_(this.keepNote_);
  }

  /**
   * The automatic column layout runs once per location; after that every part stays where it is (pinned), so a
   * click, a new connection or a drag never re-ranks the columns or refits the view. A part that turns up later
   * (built from the drawer, carried in) goes to a free spot, or where it was dropped.
   */
  private layout_(m: HamStationManager, devs: readonly Readonly<DeviceRuntime>[], build: BenchBuildConfig | undefined, hidden: ReadonlySet<string>): BenchLayout {
    const portsOf = (id: string): readonly PortDef[] => m.ports(id);
    // Columns and the way two-ended art faces follow the wiring with cables taken out (a guided bench by its
    // authored wiring, so unplugging a part never flips it); parts seat on what they are plugged into now
    const live = m.connections();
    const links = collapseLinks(build ? live : (m.config.connections ?? []).map((c) => ({ id: c.id ?? '', a: c.a, b: c.b })), hidden);
    const seat = live.filter((c) => c.id !== this.unseat_ && !hidden.has(c.a.deviceId) && !hidden.has(c.b.deviceId));
    const layout = layoutBench(devs, portsOf, links, this.pins_, seat);
    if (!this.extent_) {
      const b = layout.bounds;
      if (this.drawerH_(build)) {
        const w = Math.max(b.w + 80, 980);
        this.extent_ = { x: b.x + b.w / 2 - w / 2, y: b.y - 10, w, h: b.h + 170 + DRAWER_H };
      } else this.extent_ = { ...b };
    }
    const unpinned = devs.filter((d) => !this.pins_.has(d.id));
    if (unpinned.length === 0) return layout;
    const first = this.pins_.size === 0;
    const e = this.extent_ as Rect;
    const area = this.drawerH_(build) ? { x: e.x + 16, y: e.y + 12, w: e.w - 32, h: e.h - DRAWER_H - 24 } : e;
    for (const d of unpinned) {
      const box = layout.boxes.get(d.id);
      const placed = layout.placed.get(d.id);
      if (!box || !placed) continue;
      if (first) {
        this.pins_.set(d.id, placed);
        continue;
      }
      const others = [...layout.boxes.values()].filter((b) => this.pins_.has(b.id));
      const drop = this.pendingPin_;
      this.pendingPin_ = null;
      // A part dropped from the shelf on top of another (the laptop, say) is nudged to the nearest clear spot
      const at = drop ? clampToArea({ x: drop.x - box.w / 2, y: drop.y - box.h / 2, w: box.w, h: box.h }, area) : null;
      this.pins_.set(d.id, at ? nearestFreeSpot(others, { x: at.x, y: at.y, w: box.w, h: box.h }, area) : findFreeSpot(others, box.w, box.h, area));
    }

    return first ? layout : layoutBench(devs, portsOf, links, this.pins_, seat);
  }

  /** Height kept for the parts drawer: none on a bench that builds cables only */
  private drawerH_(build: BenchBuildConfig | undefined): number {
    // Every build bench has a shelf: what the player puts away goes there, so it can come back
    return build ? DRAWER_H : 0;
  }

  /** Devices drawn as wires, not boxes: every coax (authored or laid in build mode) and the adapters made for one */
  private hiddenIds_(m: HamStationManager, devs: readonly Readonly<DeviceRuntime>[]): Set<string> {
    const hidden = hiddenBuiltIds(this.build_(m) ? m.built() : []);
    for (const d of devs) if (d.kind === 'coax' && !m.built().some((b) => b.cfg.id === d.id && b.partId)) hidden.add(d.id);

    return hidden;
  }

  /** Where a built cable's two ends are drawn: at the connectors they are in, or where a loose end was left */
  private cableSpots_(v: BuiltCableView, layout: BenchLayout, area: Rect | null): { a: PortSpot; b: PortSpot } | null {
    const mated = v.ends.map((e) => (e.mate ? (layout.ports.get(portKey(e.mate.deviceId, e.mate.portId)) ?? null) : null));
    const fallback = area ? { x: area.x + area.w / 2, y: area.y + area.h - 40 } : { x: 0, y: 0 };
    const at = v.ends.map((e, i): { x: number; y: number } => {
      if (mated[i]) return mated[i] as PortSpot;
      const stored = this.loose_.get(`${v.coaxId}:${e.side}`);
      const other = mated[1 - i];
      const pos = stored ?? (other ? { x: other.x + (other.side === 'left' ? -70 : 70), y: other.y + 80 } : { x: fallback.x + (i === 0 ? -60 : 60), y: fallback.y });

      return pos;
    });
    const a = mated[0] ?? looseSpot(v.coaxId, at[0], at[1]);
    const b = mated[1] ?? looseSpot(v.coaxId, at[1], at[0]);

    return { a, b };
  }

  private markup_(
    m: HamStationManager,
    devs: readonly Readonly<DeviceRuntime>[],
    conns: ReturnType<HamStationManager['connections']>,
    layout: BenchLayout,
    build: BenchBuildConfig | undefined,
    cables: View['cables'],
    drawer: Rect | null,
    tagCard: View['tagCard'],
    hidden: ReadonlySet<string>
  ): string {
    const parts: string[] = [];
    // Label placement: device names and cable tags keep off every connector, every part and each other
    const taken: Rect[] = [];
    // Loose cable plugs are grabbable too: their spots count as connectors
    const loosePlugs = [...cables.values()].flatMap((c) => [c.a, c.b]).filter((p) => p.portId === 'loose');
    const portBoxes: Rect[] = [...layout.ports.values(), ...loosePlugs].map((p) => ({ x: p.x - 16, y: p.y - 16, w: 32, h: 32 }));
    const boxes: Rect[] = [...layout.boxes.values()];
    const hits = (r: Rect, list: readonly Rect[]): boolean => list.some((o) => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y);
    // A name stays on the bench: not past its edges and not under the parts shelf
    const room = this.view_?.area;
    const onBench = (r: Rect): boolean => !room || (r.x >= room.x && r.x + r.w <= room.x + room.w && r.y >= room.y && r.y + r.h <= room.y + room.h);
    const placeName = (b: Rect, text: string): { x: number; y: number } => {
      const w = text.length * 6.6 + 6;
      // Clear of connectors first; a part squeezed into a corner may put its name beside one rather than on another name
      for (const strict of [true, false]) {
        for (const dx of [0, -w / 2 - 10, w / 2 + 10]) {
          for (const dy of [16, 30, 44, -b.h - 8, 60, -b.h - 22, -b.h - 36, -b.h - 50]) {
            const r = { x: b.x + b.w / 2 + dx - w / 2, y: b.y + b.h + dy - 12, w, h: 15 };
            if (onBench(r) && !(strict && hits(r, portBoxes)) && !hits(r, taken)) {
              taken.push(r);
              return { x: b.x + b.w / 2 + dx, y: b.y + b.h + dy };
            }
          }
        }
      }
      const cx = room ? Math.min(Math.max(b.x + b.w / 2, room.x + w / 2), room.x + room.w - w / 2) : b.x + b.w / 2;
      taken.push({ x: cx - w / 2, y: b.y + b.h + 4, w, h: 15 });
      return { x: cx, y: b.y + b.h + 16 };
    };
    const placeTag = (a: PortSpot, b: PortSpot, text: string): { x: number; y: number } => {
      const mid = cableMid(a, b);
      const { w, h } = tagSize(text);
      const tries = [12, -h - 12, 34, -h - 34, 58, -h - 58, 84, -h - 84].flatMap((dy) =>
        [0, -w * 0.6, w * 0.6, -w * 1.2, w * 1.2].map((dx) => ({ x: mid.x - w / 2 + dx, y: mid.y + dy }))
      );
      const at =
        tries.find((t) => {
          const r = { x: t.x - 2, y: t.y - 2, w: w + 4, h: h + 4 };
          return !hits(r, portBoxes) && !hits(r, boxes) && !hits(r, taken);
        }) ?? tries[0];
      taken.push({ x: at.x, y: at.y, w, h });
      return at;
    };
    // Devices
    for (const d of devs) {
      const b = layout.boxes.get(d.id);
      if (!b) continue;
      const passive = PASSIVE_KINDS.includes(d.kind);
      const sdr = d.kind === 'laptop' ? sdrOnLaptop(m, d.id) : null;
      const sel = this.selection_?.kind === 'device' && this.selection_.id === d.id;
      const shape = deviceShape(b, {
        powered: m.energized(d.id) || (d.kind === 'laptop' && d.powered),
        passive,
        screenActive: !!sdr && m.energized(sdr),
        liveScreen: liveReadoutWanted(),
        adapterSideA: layout.ports.get(portKey(d.id, 'a'))?.side === 'left' ? 'left' : 'right',
        display: d.kind === 'laptop' ? (sdr ? SIGNALBENCH_NAME : 'Desktop') : (m.radio(d.id)?.vfoMHz.toFixed(3) ?? (d.kind === 'power-supply' ? '13.8 V' : undefined)),
      });
      const id = tid('ham-bench-dev', d.id);
      const lifted = this.drag_?.type === 'body' && this.drag_.id === d.id;
      const nameAt = placeName(b, d.label);
      parts.push(
        `<g class="bench-dev${sel ? ' is-selected' : ''}${lifted ? ' is-lifted' : ''}" data-dev="${esc(d.id)}" data-kind="${esc(d.kind)}" id="${id}" data-testid="${id}" role="button" tabindex="0" aria-label="${esc(d.label)}" aria-pressed="${sel}">` +
          `<rect class="bench-hit" x="${b.x - 6}" y="${b.y - 6}" width="${b.w + 12}" height="${b.h + 12}" rx="8"/>` +
          shape +
          `<text class="bd-label" x="${nameAt.x.toFixed(1)}" y="${nameAt.y.toFixed(1)}" text-anchor="middle">${esc(d.label)}</text>` +
          tagLabel(m, d.id, b) +
          `<title>${esc(d.label)}</title></g>`
      );
    }
    // Matings: a part plugged straight into another, or a cable's plug in a jack, is a coupling ring at the
    // connector; only a lead that is still drawn as a box (DC) gets a wire
    const usedPorts = new Set<string>();
    for (const c of conns) {
      usedPorts.add(portKey(c.a.deviceId, c.a.portId));
      usedPorts.add(portKey(c.b.deviceId, c.b.portId));
      const a = layout.ports.get(portKey(c.a.deviceId, c.a.portId));
      const b = layout.ports.get(portKey(c.b.deviceId, c.b.portId));
      if (!a || !b) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) < 3) {
        parts.push(this.jointSvg_(m, c, a));
        continue;
      }
      const looseKnown = !c.seated && m.events(`inspect:${c.id}`).length > 0;
      const sel = this.selection_?.kind === 'conn' && this.selection_.id === c.id;
      const role = m.ports(c.a.deviceId).find((p) => p.id === c.a.portId)?.role ?? 'rf';
      const label = `${m.device(c.a.deviceId)?.label ?? c.a.deviceId} ${c.a.portId} to ${m.device(c.b.deviceId)?.label ?? c.b.deviceId} ${c.b.portId}`;
      const id = tid('ham-bench-conn', c.id);
      const d = cablePath(a, b);
      const mid = cableMid(a, b);
      const lifted = this.drag_?.type === 'plug' && this.drag_.held.conn?.id === c.id;
      parts.push(
        `<g class="bench-conn role-${role}${looseKnown ? ' is-loose' : ''}${sel ? ' is-selected' : ''}${lifted ? ' is-lifted' : ''}" data-conn="${esc(c.id)}" id="${id}" data-testid="${id}" role="button" tabindex="0" aria-label="Connection: ${esc(label)}" aria-pressed="${sel}">` +
          `<circle class="bench-conn-grip" cx="${mid.x.toFixed(1)}" cy="${mid.y.toFixed(1)}" r="10"/><path class="bench-conn-hit" d="${d}"/><path class="bench-conn-line" d="${d}"/><title>${esc(label)}</title></g>`
      );
    }
    // Built cables: one wire each, adapters as barrels
    for (const { view, a, b } of cables.values()) {
      const loose: [boolean, boolean] = [!view.ends[0].mate, !view.ends[1].mate];
      const lifted = this.drag_?.type === 'plug' && this.drag_.held.coaxId === view.coaxId;
      const sel = this.selection_?.kind === 'device' && this.selection_.id === view.coaxId;
      const wire = cableSvg(
        { coaxId: view.coaxId, a, b, adapters: [view.ends[0].adapterLabel, view.ends[1].adapterLabel], loose, selected: sel, lifted },
        `${formatCoaxTag(view.type, view.lengthM)} coax`
      );
      if (!view.authored) {
        parts.push(wire);
        continue;
      }
      // An authored jumper is the same wire with a tag. On a build bench its tag opens like any other (type and length
      // can be changed, and it can be put away); on a guided bench it is fixed and a click only selects it. Its plugs
      // are the connectors drawn on top.
      const label = m.device(view.coaxId)?.label ?? view.coaxId;
      const editable = !!build && !m.isLocked(view.coaxId);
      const anyLoose = loose[0] || loose[1];
      const text = anyLoose ? `${formatCoaxTag(view.type, view.lengthM)} · loose end` : formatCoaxTag(view.type, view.lengthM);
      const tagAria = editable
        ? `${label}: ${formatCoaxTag(view.type, view.lengthM, anyLoose)}. Enter to change type or length, Delete to put it on the shelf.`
        : `${label}: ${formatCoaxTag(view.type, view.lengthM, anyLoose)}. Fixed to the bench.`;
      const tag = this.tagOpen_ === view.coaxId ? '' : tagSvg(view.coaxId, a, b, text, anyLoose, tagAria, placeTag(a, b, text));
      const id = tid('ham-bench-dev', view.coaxId);
      const wireOut = wire.replace(/ data-plug="[^"]*"/gu, '').replace(/ (?:role|tabindex)="[^"]*"/gu, '');
      const tagOut = editable ? tag : tag.replace(/ data-tag="[^"]*"/gu, '').replace(/ (?:role|tabindex)="[^"]*"/gu, '');
      parts.push(
        `<g class="bench-dev bench-wire-dev${sel ? ' is-selected' : ''}" data-dev="${esc(view.coaxId)}" data-kind="coax" id="${id}" data-testid="${id}" role="button" tabindex="0" aria-label="${esc(`${label}, ${formatCoaxTag(view.type, view.lengthM)}`)}" aria-pressed="${sel}">` +
          `${editable ? wireOut : wireOut.replace(/ data-cable="[^"]*"/gu, '')}${tagOut}<title>${esc(label)}</title></g>`
      );
    }
    // Ports (drawn after cables so they sit on top)
    const armedTargets = this.armed_ ? this.targetsFor_(this.armed_, layout) : null;
    // Connector names show on hover or focus (the tip); the side labels appear only while a plug is held
    const labels: string[] = [];
    for (const p of layout.ports.values()) {
      const def = m.ports(p.deviceId).find((x) => x.id === p.portId);
      if (!def) continue;
      const key = portKey(p.deviceId, p.portId);
      const used = usedPorts.has(key);
      const armed = this.armed_?.plug.deviceId === p.deviceId && this.armed_.plug.portId === p.portId;
      const devLabel = m.device(p.deviceId)?.label ?? p.deviceId;
      const id = tid('ham-port', p.deviceId, p.portId);
      const target = armedTargets?.get(key);
      const showLabel = armed || (this.armed_ !== null && (!used || target?.plan.ok === true));
      // On a large box (laptop, rig) side labels go inside it so they do not cover the neighbour's name
      const inside = (layout.boxes.get(p.deviceId)?.w ?? 0) >= 120 && (p.side === 'left' || p.side === 'right');
      const lx = p.side === 'left' ? p.x + (inside ? 12 : -10) : p.side === 'right' ? p.x + (inside ? -12 : 10) : p.x;
      // A box too narrow for two inside labels side by side (the SDR) puts the right-hand one a line lower
      const narrowInside = inside && (layout.boxes.get(p.deviceId)?.w ?? 0) < 150 && p.side === 'right';
      const ly = p.side === 'top' ? p.y - 10 : p.side === 'bottom' ? p.y + 20 : p.y + (narrowInside ? 17 : 4);
      const anchor = p.side === 'left' ? (inside ? 'start' : 'end') : p.side === 'right' ? (inside ? 'end' : 'start') : 'middle';
      const state = target ? (target.plan.ok ? ' is-target' : ' is-refused') : '';
      const reason = target && target.plan.ok === false ? target.plan.reason : '';
      // A cable's plug sitting in a jack is part of the coupling there: the jack takes the pointer
      const plugEnd = hidden.has(p.deviceId);
      const seatedPlug = plugEnd && used;
      const kind = connectorName(def);
      const cls = `bench-port role-${def.role} is-${def.gender}${plugEnd ? ' is-plug-end' : ''}${seatedPlug ? ' is-mated-end' : ''}${used ? ' is-used' : ''}${armed ? ' is-armed' : ''}${state}`;
      const tipX = p.side === 'left' ? p.x - 16 : p.side === 'right' ? p.x + 16 : p.x;
      const tipY = p.side === 'top' ? p.y - 18 : p.side === 'bottom' ? p.y + 26 : p.y - 16;
      const tipAnchor = p.side === 'left' ? 'end' : p.side === 'right' ? 'start' : 'middle';
      parts.push(
        `<g class="${cls}" data-dev="${esc(p.deviceId)}" data-port="${esc(p.portId)}" id="${id}" data-testid="${id}" role="button" tabindex="${seatedPlug ? -1 : 0}" aria-label="${esc(`${devLabel}: ${def.label}, ${kind}${used ? ' (in use)' : ''}${reason ? `. ${reason}` : ''}`)}" aria-pressed="${armed}"${reason ? ` data-reason="${esc(reason)}"` : ''}>` +
          `<circle class="bench-port-glow" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="13"/>` +
          `<circle class="bench-port-hit" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="12"/>` +
          `<circle class="bench-port-dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6"/>` +
          (def.gender === 'jack' ? `<circle class="bench-port-pin" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="1.8"/>` : '') +
          `<text class="bench-port-tip" x="${tipX.toFixed(1)}" y="${tipY.toFixed(1)}" text-anchor="${tipAnchor}">${esc(kind)}</text>` +
          `<title>${esc(reason || `${devLabel}: ${def.label} (${kind})`)}</title></g>`
      );
      // Labels go in a separate top layer so they never cover a cable or another connector
      if (showLabel) labels.push(`<text class="bench-port-label" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}">${esc(def.label)}</text>`);
    }
    // Tags on built cables, above the ports, below the labels
    for (const { view, a, b } of cables.values()) {
      if (this.tagOpen_ === view.coaxId || view.authored) continue;
      const loose = !view.ends[0].mate || !view.ends[1].mate;
      const text = loose ? `${formatCoaxTag(view.type, view.lengthM)} · loose end` : formatCoaxTag(view.type, view.lengthM);
      parts.push(
        tagSvg(
          view.coaxId,
          a,
          b,
          text,
          loose,
          `Cable tag: ${formatCoaxTag(view.type, view.lengthM, loose)}. Enter to change type or length, Delete to take the cable away.`,
          placeTag(a, b, text)
        )
      );
    }
    if (build && drawer) parts.push(drawerSvg(drawer, this.drawerParts_(m, build), this.drawerOpen_));
    if (build && tagCard) {
      const c = cables.get(tagCard.coaxId);
      if (c)
        parts.push(
          tagCardSvg({
            coaxId: c.view.coaxId,
            type: c.view.type,
            lengthM: c.view.lengthM,
            types: coaxTypesOf(build),
            build,
            x: tagCard.x,
            y: tagCard.y,
            loose: !c.view.ends[0].mate || !c.view.ends[1].mate,
          })
        );
    }

    return parts.join('') + labels.join('') + this.inspectChip_(m, layout, cables, taken);
  }

  /** Two connectors mated where they meet: a coupling ring (selectable, double-click inspects) instead of a wire */
  private jointSvg_(m: HamStationManager, c: ReturnType<HamStationManager['connections']>[number], at: PortSpot): string {
    const looseKnown = !c.seated && m.events(`inspect:${c.id}`).length > 0;
    const sel = this.selection_?.kind === 'conn' && this.selection_.id === c.id;
    const role = m.ports(c.a.deviceId).find((p) => p.id === c.a.portId)?.role ?? 'rf';
    const label = `${m.device(c.a.deviceId)?.label ?? c.a.deviceId} ${c.a.portId} to ${m.device(c.b.deviceId)?.label ?? c.b.deviceId} ${c.b.portId}`;
    const id = tid('ham-bench-conn', c.id);

    return (
      `<g class="bench-conn bench-joint role-${role}${looseKnown ? ' is-loose' : ''}${sel ? ' is-selected' : ''}" data-conn="${esc(c.id)}" id="${id}" data-testid="${id}" role="button" tabindex="0" aria-label="Connection: ${esc(label)}" aria-pressed="${sel}">` +
      `<circle class="bench-joint-ring" cx="${at.x.toFixed(1)}" cy="${at.y.toFixed(1)}" r="10"/><title>${esc(label)}</title></g>`
    );
  }

  /** A small "Inspect" tab on the selected part or cable: the close-up opens over the bench from here */
  private inspectChip_(m: HamStationManager, layout: BenchLayout, cables: View['cables'], labels: readonly Rect[] = []): string {
    const s = this.selection_;
    if (!s || this.drag_) return '';
    let at: { x: number; y: number } | null = null;
    let name = '';
    if (s.kind === 'device') {
      const b = layout.boxes.get(s.id);
      const c = cables.get(s.id);
      if (b) at = { x: b.x + b.w / 2, y: b.y - 22 };
      else if (c) {
        const mid = cableMid(c.a, c.b);
        at = { x: mid.x, y: mid.y - 40 };
      }
      name = m.device(s.id)?.label ?? s.id;
    } else {
      const c = m.connections().find((x) => x.id === s.id);
      const a = c ? layout.ports.get(portKey(c.a.deviceId, c.a.portId)) : undefined;
      const b = c ? layout.ports.get(portKey(c.b.deviceId, c.b.portId)) : undefined;
      if (a && b) {
        const mid = cableMid(a, b);
        at = { x: mid.x, y: mid.y - 30 };
      }
      name = 'the connection';
    }
    if (!at) return '';
    const w = 74;
    const away = s.kind === 'device' && !!this.build_(m) && !m.isLocked(s.id) && !!m.device(s.id);
    // Keep the chips off every connector (and its hover name), off the laptop and off the other parts: try above, below
    // and to either side of the spot, and take the first that clears them all
    const avoid: Rect[] = [
      ...[...layout.ports.values(), ...[...cables.values()].flatMap((c) => [c.a, c.b]).filter((p) => p.portId === 'loose')].map((p) => ({
        x: p.x - 16,
        y: p.y - 30,
        w: 32,
        h: 46,
      })),
      ...[...layout.boxes.entries()].filter(([id]) => id !== s.id || m.device(id)?.kind === 'laptop').map(([, b]) => b),
      ...labels,
      // The open tag card (its type and length controls) is never covered
      ...(this.view_?.tagCard ? [{ x: this.view_.tagCard.x, y: this.view_.tagCard.y, w: TAG_CARD_W, h: TAG_CARD_H }] : []),
    ];
    const clear = (x: number, y: number): boolean => avoid.every((o) => x + w / 2 < o.x || x - w / 2 > o.x + o.w || y + 11 < o.y || y - 13 > o.y + o.h);
    const base = at;
    const tries = [0, -30, 70, -60, 120, -90, 160].flatMap((dy) => [0, -110, 110, -200, 200].map((dx) => ({ x: base.x + dx, y: base.y + dy })));
    at = tries.find((t) => clear(t.x, t.y) && (!away || clear(t.x + w + 6, t.y))) ?? base;
    const inspect =
      `<g class="bench-inspect" data-inspect="" id="ham-bench-inspect" data-testid="ham-bench-inspect" role="button" tabindex="0" aria-label="Inspect ${esc(name)} (Enter)">` +
      `<rect x="${(at.x - w / 2).toFixed(1)}" y="${(at.y - 13).toFixed(1)}" width="${w}" height="24" rx="5"/>` +
      `<text x="${at.x.toFixed(1)}" y="${(at.y + 4).toFixed(1)}" text-anchor="middle">Inspect</text></g>`;
    if (!away) return inspect;
    // The selected part or cable's own "put away" chip: a coil for a cable, the shelf for a part
    const ax = at.x + w + 6;
    const coil = this.view_?.cables.has(s?.id ?? '') || m.device(s?.id ?? '')?.kind === 'coax';
    const awayText = coil ? 'Coil up' : 'Put away';

    return (
      inspect +
      `<g class="bench-putaway" data-putaway="" id="ham-bench-putaway" data-testid="ham-bench-putaway" role="button" tabindex="0" aria-label="${esc(`${awayText}: ${name} goes on the shelf (Delete)`)}">` +
      `<rect x="${(ax - w / 2).toFixed(1)}" y="${(at.y - 13).toFixed(1)}" width="${w}" height="24" rx="5"/>` +
      `<text x="${ax.toFixed(1)}" y="${(at.y + 4).toFixed(1)}" text-anchor="middle">${awayText}</text></g>`
    );
  }

  /** The shelf: what the player put away first, then the parts with their counts, then the spare coax */
  private drawerParts_(m: HamStationManager, build: BenchBuildConfig): DrawerPart[] {
    const stowed: DrawerPart[] = m.stowed().map((id) => {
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
    const parts: DrawerPart[] = build.parts.map((p) => ({
      partId: p.partId,
      label: p.label,
      left: m.partsLeft(p.partId),
      kind: p.template.kind,
      ...(p.template.antenna ? { antennaKind: p.template.antenna.kind } : {}),
    }));

    return [...stowed, ...parts, { partId: SPARE_COAX, label: 'Spare coax', left: 1, kind: 'coax', note: 'drag between connectors' }];
  }

  /* ---------------- Linking ---------------- */

  private portDef_(ref: PortRef): PortDef | undefined {
    return this.ctx_.manager.ports(ref.deviceId).find((p) => p.id === ref.portId);
  }

  private isCableEnd_(deviceId: string): boolean {
    const m = this.ctx_.manager;
    const kind = m.device(deviceId)?.kind ?? '';

    return CABLE_KINDS.includes(kind) || (!!this.build_() && hiddenBuiltIds(m.built()).has(deviceId));
  }

  private heldEnd_(held: HeldPlug): LinkEnd | null {
    const port = this.portDef_(held.plug);
    if (!port) return null;
    const end: LinkEnd = { ref: held.plug, port, busy: false, cableEnd: this.isCableEnd_(held.plug.deviceId) };
    if (held.coaxId && held.builtOther !== undefined) end.builtOther = held.builtOther;

    return end;
  }

  /** Every drawn connector the held plug could go to, with the plan (or the reason it cannot) */
  /**
   * `wire`: the player is drawing a wire from a connector with the pointer, so two parts that plug straight into
   * each other are a hint, not a target. Click-click and the keyboard plug them in directly (the part then seats).
   */
  private targetsFor_(held: HeldPlug, layout: BenchLayout, wire = false): Map<string, Target> {
    const m = this.ctx_.manager;
    const out = new Map<string, Target>();
    const from = this.heldEnd_(held);
    if (!from) return out;
    const home = held.conn ? (held.conn.a.deviceId === held.plug.deviceId && held.conn.a.portId === held.plug.portId ? held.conn.b : held.conn.a) : null;
    for (const spot of layout.ports.values()) {
      if (spot.deviceId === held.plug.deviceId) continue;
      const ref = { deviceId: spot.deviceId, portId: spot.portId };
      const port = this.portDef_(ref);
      if (!port) continue;
      const isHome = !!home && home.deviceId === ref.deviceId && home.portId === ref.portId;
      const busyConn = m.connectionAt(ref.deviceId, ref.portId);
      const to: LinkEnd = { ref, port, busy: !!busyConn && busyConn.id !== held.conn?.id, cableEnd: this.isCableEnd_(ref.deviceId) };
      const route = isHome ? null : wire ? planWire(from, to, this.build_()) : planLink(from, to, this.build_());
      let plan: LinkPlan = isHome ? { ok: true, via: 'connect', replaces: false, adapters: [] } : (route as LinkPlan);
      // A new cable that needs an adapter the shelf no longer holds is refused here, naming the missing part
      if (plan.ok && plan.via === 'cable' && plan.adapters.length) {
        const short = m.cableShortfall(from.port, port);
        if (short) plan = { ok: false, reason: short };
      }
      const shelf = plan.ok && plan.via === 'cable' && plan.adapters.length ? m.cableAdapters(from.port, port) : undefined;
      const mate = !!route && 'mate' in route;
      out.set(
        portKey(ref.deviceId, ref.portId),
        mate ? { ref, spot, plan: { ok: false, reason: this.mateText_(held.plug.deviceId, ref.deviceId) }, home: false, mate } : { ref, spot, plan, home: isHome, shelf }
      );
    }

    return out;
  }

  /** "That plugs straight in. Drag the dongle to the laptop." */
  private mateText_(a: string, b: string): string {
    const m = this.ctx_.manager;
    const boxes = this.view_?.layout.boxes;
    const info = (id: string): { label: string; area: number } => {
      const box = boxes?.get(id);

      // "the laptop", "the USB SDR receiver": lower-case a leading capital only when it starts an ordinary word
      return { label: (m.device(id)?.label ?? id).replace(/^\p{Lu}(?=\p{Ll})/u, (ch) => ch.toLowerCase()), area: box ? box.w * box.h : 0 };
    };

    return mateHint(info(a), info(b));
  }

  /** Plug the held plug into `target`, by the plan's route; record one undo step */
  private link_(held: HeldPlug, target: PortRef): boolean {
    const m = this.ctx_.manager;
    const from = this.heldEnd_(held);
    const toPort = this.portDef_(target);
    if (!from || !toPort) return false;
    const busyConn = m.connectionAt(target.deviceId, target.portId);
    const to: LinkEnd = { ref: target, port: toPort, busy: !!busyConn && busyConn.id !== held.conn?.id, cableEnd: this.isCableEnd_(target.deviceId) };
    const plan = planLink(from, to, this.build_());
    if (plan.ok === false) {
      this.ctx_.feedback(plan.reason, 'warning');
      this.announce(plan.reason);

      return false;
    }
    const ops: UndoOp[] = [];
    const fail = (): boolean => {
      for (const op of [...ops].reverse()) {
        const bad = this.invert_(op);
        if (bad) {
          this.announce(bad.reason);
          break;
        }
      }

      return false;
    };
    const unplugBusy = (): boolean => {
      if (!plan.replaces || !busyConn) return true;
      const r = this.ctx_.act({ type: 'disconnect', connectionId: busyConn.id });
      if (!r.ok) return false;
      ops.push({ op: 'disconnect', a: busyConn.a, b: busyConn.b });

      return true;
    };
    let label = 'plug in';
    let done: HamActionResult | null = null;
    if (plan.via === 'recable' && held.coaxId && held.builtOther) {
      const v = this.view_?.cables.get(held.coaxId)?.view;
      if (!v) return false;
      if (!unplugBusy()) return fail();
      const removed = this.removeCable_(v, ops);
      if (!removed) return fail();
      done = this.ctx_.act({ type: 'build.cable', a: held.builtOther, b: target, coax: { type: v.type, lengthM: v.exactLengthM }, withAdapters: true });
      if (!done.ok) return fail();
      ops.push({ op: 'cable', coaxId: String(done.data?.coaxId) });
      label = 're-lay the cable';
    } else {
      if (held.conn) {
        const r = this.ctx_.act({ type: 'disconnect', connectionId: held.conn.id });
        if (!r.ok) return fail();
        ops.push({ op: 'disconnect', a: held.conn.a, b: held.conn.b });
      }
      if (!unplugBusy()) return fail();
      if (plan.via === 'cable') {
        // Dropping on a target whose note named the adapters is the player taking the offer
        done = this.ctx_.act({ type: 'build.cable', a: held.plug, b: target, withAdapters: true });
        if (!done.ok) return fail();
        ops.push({ op: 'cable', coaxId: String(done.data?.coaxId) });
        label = 'lay a cable';
      } else {
        done = this.ctx_.act({ type: 'connect', a: held.plug, b: target });
        if (!done.ok) return fail();
        ops.push({ op: 'connect', a: held.plug, b: target });
      }
    }
    if (held.coaxId && held.side) this.loose_.delete(`${held.coaxId}:${held.side}`);
    if (this.build_()) this.undo_.push({ label, ops });
    const adapters = (done?.data?.adapterIds as string[] | undefined) ?? [];
    const fitted = adapters.map((id) => fittedText(m.device(id)?.label ?? 'adapter'));
    const busyNote = plan.replaces ? ` Unplugged what was in ${toPort.label} first.` : '';
    if (fitted.length || busyNote) {
      const msg = `${done?.message ?? ''}${fitted.length ? ` Fitted ${fitted.join(' and ')}.` : ''}${busyNote}`.trim();
      this.ctx_.feedback(msg, 'success');
      this.announce(msg);
    } else if (done) this.announce(done.message);
    // Select what was made so the close-up shows it
    const coaxId = done?.data?.coaxId;
    if (typeof coaxId === 'string') this.selection_ = { kind: 'device', id: coaxId };
    else {
      const c = m.connectionAt(target.deviceId, target.portId);
      if (c) this.selection_ = { kind: 'conn', id: c.id };
    }
    this.onSelect_(this.selection_);
    this.render(m, true);

    return true;
  }

  /** Take a built cable away (its adapters go with it), recording how to lay it again */
  private removeCable_(v: BuiltCableView, ops: UndoOp[]): boolean {
    const r = this.ctx_.act({ type: 'build.remove', deviceId: v.coaxId });
    if (!r.ok) return false;
    ops.push({
      op: 'remove-cable',
      coaxId: v.coaxId,
      a: v.ends[0].mate,
      b: v.ends[1].mate,
      type: v.type,
      lengthM: v.exactLengthM,
      adapterIds: [v.ends[0].adapterId, v.ends[1].adapterId],
    });
    this.loose_.delete(`${v.coaxId}:a`);
    this.loose_.delete(`${v.coaxId}:b`);
    if (this.tagOpen_ === v.coaxId) this.tagOpen_ = null;

    return true;
  }

  /* ---------------- Build actions ---------------- */

  private addPart_(partId: string, at: { x: number; y: number } | null): void {
    const m = this.ctx_.manager;
    if (partId.startsWith(STOWED_PREFIX)) {
      this.restorePart_(partId.slice(STOWED_PREFIX.length), at);

      return;
    }
    if (partId === SPARE_COAX) {
      this.announce('Spare coax: drag from one connector to another and a cable is cut to length for you.');

      return;
    }
    this.pendingPin_ = at;
    const r = this.ctx_.act({ type: 'build.add', partId });
    this.pendingPin_ = null;
    if (!r.ok) {
      this.announce(r.message);

      return;
    }
    const id = String(r.data?.deviceId);
    this.undo_.push({ label: `add ${m.device(id)?.label ?? partId}`, ops: [{ op: 'add', deviceId: id }] });
    this.selection_ = { kind: 'device', id };
    this.onSelect_(this.selection_);
    this.render(m, true);
    this.announce(`${r.message} It is on the bench; drag from its connector to lay a cable.`);
    (document.getElementById(tid('ham-bench-dev', id)) as unknown as SVGElement | null)?.focus?.();
  }

  /**
   * Delete key, the "Put away" chip or a drop on the shelf: a built part or cable goes back to the shelf count; an
   * authored one (the jumper, the adapter, an antenna) is stowed on the shelf as it is, so it can come back. A part
   * fixed to the bench says why it stays.
   */
  private removeDevice_(id: string): void {
    const m = this.ctx_.manager;
    const v = this.view_?.cables.get(id)?.view;
    if (v && !v.authored) {
      const ops: UndoOp[] = [];
      if (this.removeCable_(v, ops)) {
        this.undo_.push({ label: 'take the cable away', ops });
        this.announce(`Coiled up the ${formatCoaxTag(v.type, v.lengthM)} cable and put it away.`);
      }
      this.selection_ = null;
      this.render(m, true);

      return;
    }
    const d = m.device(id);
    const entry = m.built().find((b) => b.cfg.id === id);
    if (!d) return;
    if (m.isLocked(id) || (entry && !entry.partId)) {
      const msg = `The ${d.label} is fixed to this bench and cannot be put away.`;
      this.ctx_.feedback(msg, 'warning');
      this.announce(msg);

      return;
    }
    const conns = m
      .connections()
      .filter((c) => c.a.deviceId === id || c.b.deviceId === id)
      .map((c) => ({ a: c.a, b: c.b }));
    const pin = this.pins_.get(id) ?? null;
    const r = this.ctx_.act({ type: 'build.remove', deviceId: id });
    if (!r.ok) {
      this.ctx_.feedback(r.message, 'warning');
      this.announce(r.message);

      return;
    }
    this.pins_.delete(id);
    if (this.tagOpen_ === id) this.tagOpen_ = null;
    this.loose_.delete(`${id}:a`);
    this.loose_.delete(`${id}:b`);
    this.selection_ = null;
    if (entry?.partId) this.undo_.push({ label: `put the ${d.label} away`, ops: [{ op: 'remove-part', deviceId: id, partId: entry.partId, conns, pin }] });
    else this.undo_.push({ label: `put the ${d.label} on the shelf`, ops: [{ op: 'restore', deviceId: id, conns, pin }] });
    this.announce(d.kind === 'coax' ? `Coiled up the ${d.label} and put it on the shelf.` : `Put the ${d.label} on the shelf.`);
    this.render(m, true);
  }

  /** Take an authored part back off the shelf (drag out, Enter or a click on its slot) */
  private restorePart_(id: string, at: { x: number; y: number } | null): void {
    const m = this.ctx_.manager;
    const r = this.ctx_.act({ type: 'build.restore', deviceId: id });
    if (!r.ok) {
      this.announce(r.message);

      return;
    }
    const box = this.view_?.layout.boxes.get(id);
    if (at) this.pendingPin_ = at;
    this.pins_.delete(id);
    if (at && box) this.pins_.set(id, { x: at.x - box.w / 2, y: at.y - box.h / 2 });
    this.undo_.push({ label: `take the ${m.device(id)?.label ?? id} off the shelf`, ops: [{ op: 'stow', deviceId: id }] });
    this.selection_ = { kind: 'device', id };
    this.onSelect_(this.selection_);
    this.render(m, true);
    this.pendingPin_ = null;
    this.announce(`${r.message} ${m.device(id)?.kind === 'coax' ? 'Plug its ends into two connectors.' : 'It is on the bench.'}`);
  }

  private setCoax_(coaxId: string, patch: { type?: CoaxTypeId; lengthM?: number }): void {
    const m = this.ctx_.manager;
    const v = this.view_?.cables.get(coaxId)?.view;
    if (!v) return;
    if ((patch.type === undefined || patch.type === v.type) && (patch.lengthM === undefined || Math.abs(patch.lengthM - v.lengthM) < 1e-6)) return;
    const r = this.ctx_.act({
      type: 'coax.set',
      deviceId: coaxId,
      ...(patch.type ? { coaxType: patch.type } : {}),
      ...(patch.lengthM !== undefined ? { lengthM: patch.lengthM } : {}),
    });
    if (!r.ok) {
      this.announce(r.message);

      return;
    }
    if (!this.tagEntry_ || this.undo_.peek() !== this.tagEntry_) {
      this.tagEntry_ = { label: 'change the cable', ops: [{ op: 'coax', deviceId: coaxId, type: v.type, lengthM: v.exactLengthM }] };
      this.undo_.push(this.tagEntry_);
    }
    const now = m.device(coaxId)?.coax;
    if (now) this.announce(`Cable set to ${formatCoaxTag(now.type, now.lengthFt * 0.3048)}.`);
    this.render(m, true);
  }

  private openTag_(coaxId: string): void {
    this.tagOpen_ = coaxId;
    this.tagEntry_ = null;
    this.render(this.ctx_.manager, true);
    (document.getElementById(tid('ham-bench-tag-len', coaxId)) as unknown as SVGElement | null)?.focus?.();
    const v = this.view_?.cables.get(coaxId)?.view;
    if (v) this.announce(`Holding the cable tag: ${formatCoaxTag(v.type, v.lengthM)}. Arrow keys change the length, Tab to the coax type, Escape to put it down.`);
  }

  private closeTag_(): void {
    const id = this.tagOpen_;
    if (!id) return;
    this.tagOpen_ = null;
    this.tagEntry_ = null;
    this.render(this.ctx_.manager, true);
    (document.getElementById(tid('ham-bench-tag', id)) as unknown as SVGElement | null)?.focus?.();
  }

  private setDrawer_(open: boolean, focusFirst = false): void {
    const build = this.build_();
    if (!build) return;
    this.drawerOpen_ = open;
    this.render(this.ctx_.manager, true);
    if (open && focusFirst) {
      const first = this.drawerParts_(this.ctx_.manager, build)[0];
      if (first) (document.getElementById(tid('ham-bench-part', first.partId)) as unknown as SVGElement | null)?.focus?.();
    }
    this.announce(
      open
        ? `Parts drawer open: ${this.drawerParts_(this.ctx_.manager, build)
            .map((p) => `${p.label}, ${p.left} left`)
            .join('; ')}.`
        : 'Parts drawer closed.'
    );
  }

  private move_(id: string, to: { x: number; y: number }, from: { x: number; y: number } | null, record: boolean): void {
    const area = this.view_?.area;
    const box = this.view_?.layout.boxes.get(id);
    const pos = area && box ? clampToArea({ x: to.x, y: to.y, w: box.w, h: box.h }, area) : to;
    this.pins_.set(id, pos);
    if (record) {
      const top = this.undo_.peek();
      const same = top?.ops.length === 1 && top.ops[0].op === 'move' && top.ops[0].deviceId === id && top.label.startsWith('nudge');
      if (!same) this.undo_.push({ label: record === true ? `move the ${this.ctx_.manager.device(id)?.label ?? id}` : 'move', ops: [{ op: 'move', deviceId: id, from }] });
    }
  }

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
      const rest = bad.retry ? e.ops.slice(0, e.ops.length - i) : e.ops.slice(0, e.ops.length - i - 1);
      if (rest.length) this.undo_.push({ label: e.label, ops: rest });
      this.render(this.ctx_.manager, true);
      this.ctx_.feedback(`Could not undo ${e.label}: ${bad.reason}`, 'warning');
      this.announce(`Could not undo ${e.label}: ${bad.reason}`);

      return;
    }
    this.render(this.ctx_.manager, true);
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
    switch (op.op) {
      case 'add':
        act({ type: 'build.remove', deviceId: remapId(op.deviceId, map) });
        this.pins_.delete(remapId(op.deviceId, map));
        break;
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
        if (op.pin) this.pins_.set(id, op.pin);
        for (const c of op.conns) act({ type: 'connect', a: remapRef(c.a, map), b: remapRef(c.b, map) });
        break;
      }
      case 'remove-cable': {
        if (!op.a || !op.b) {
          this.announce('That cable had a loose end, so it cannot be laid again by undo. Drag a new one.');
          break;
        }
        const r = act({ type: 'build.cable', a: remapRef(op.a, map), b: remapRef(op.b, map), coax: { type: op.type, lengthM: op.lengthM }, withAdapters: true });
        if (!r.ok) break;
        map.set(op.coaxId, String(r.data?.coaxId));
        const fresh = builtCables(m.built(), m.connections(), (id) => m.device(id)?.coax).find((c) => c.coaxId === r.data?.coaxId);
        op.adapterIds.forEach((old, i) => {
          const now = fresh?.ends[i].adapterId;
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
        act({ type: 'connect', a: remapRef(op.a, map), b: remapRef(op.b, map) });
        break;
      case 'coax':
        act({ type: 'coax.set', deviceId: remapId(op.deviceId, map), coaxType: op.type, lengthM: op.lengthM });
        break;
      case 'move':
        if (op.from) this.pins_.set(remapId(op.deviceId, map), op.from);
        else this.pins_.delete(remapId(op.deviceId, map));
        break;
      case 'loose':
        if (op.from) this.loose_.set(op.key, op.from);
        else this.loose_.delete(op.key);
        break;
      case 'restore': {
        const r = act({ type: 'build.restore', deviceId: op.deviceId });
        if (!r.ok) break;
        if (op.pin) this.pins_.set(op.deviceId, op.pin);
        for (const c of op.conns) act({ type: 'connect', a: remapRef(c.a, map), b: remapRef(c.b, map) });
        break;
      }
      case 'stow':
        act({ type: 'build.remove', deviceId: op.deviceId });
        this.pins_.delete(op.deviceId);
        break;
      default:
        break;
    }

    return bad;
  }

  /* ---------------- Pointer ---------------- */

  private toScene_(clientX: number, clientY: number): { x: number; y: number } | null {
    const ctm = this.svg_.getScreenCTM?.();
    if (!ctm) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());

    return { x: p.x, y: p.y };
  }

  private pressSource_(t: Element | null): PressSource | null {
    if (!t || t.closest('[data-tagcard]') || t.closest('[data-drawer-handle]') || t.closest('[data-inspect]') || t.closest('[data-putaway]')) return null;
    const build = !!this.build_();
    const port = t.closest('[data-port]');
    if (port) return { type: 'port', ref: { deviceId: port.getAttribute('data-dev') ?? '', portId: port.getAttribute('data-port') ?? '' } };
    if (!build) {
      const dev = t.closest('[data-dev]');

      return dev ? { type: 'body', id: dev.getAttribute('data-dev') ?? '' } : { type: 'pan' };
    }
    const plug = t.closest('[data-plug]');
    if (plug) {
      const [coaxId, side] = (plug.getAttribute('data-plug') ?? '').split(':');

      return { type: 'plug', coaxId, side: side === 'b' ? 'b' : 'a' };
    }
    const part = t.closest('[data-part]');
    if (part) return part.getAttribute('aria-disabled') === 'true' ? null : { type: 'part', partId: part.getAttribute('data-part') ?? '' };
    const cable = t.closest('[data-cable]') ?? t.closest('[data-tag]');
    if (cable) return { type: 'cable', coaxId: cable.getAttribute('data-cable') ?? cable.getAttribute('data-tag') ?? '' };
    const dev = t.closest('[data-dev]');
    if (dev) return { type: 'body', id: dev.getAttribute('data-dev') ?? '' };

    return { type: 'pan' };
  }

  private onPointerDown_(e: PointerEvent): void {
    if (e.button !== 0 || this.drag_) return;
    // A new press is a new gesture: a drag's click suppression must not outlive it. When the dragged element is
    // removed (stowed on the shelf) no click follows the drag, and the clearing timer can run after the next click.
    this.suppressClick_ = false;
    if (this.keepNote_) {
      this.keepNote_ = null;
      this.showNote_(null);
    }
    const src = this.pressSource_(e.target as Element | null);
    this.press_ = src ? { x: e.clientX, y: e.clientY, id: e.pointerId, src, scene: this.toScene_(e.clientX, e.clientY) } : null;
    if (this.press_) this.followPress_();
  }

  /**
   * Follow a press over the whole window until it ends. A dialog can open over the bench between the press and the first
   * move: the bench alone would miss the move and the release, and the part would follow the pointer later with no button held.
   */
  private followPress_(): void {
    this.offPress_?.();
    const outside = (e: PointerEvent): boolean => !(e.target instanceof Node && this.svg_.contains(e.target));
    const move = (e: PointerEvent): void => {
      if (this.press_?.id === e.pointerId && outside(e)) this.onPointerMove_(e);
    };
    const up = (e: PointerEvent): void => {
      if (this.press_ && this.press_.id !== e.pointerId) return;
      this.offPress_?.();
      if (outside(e)) this.onPointerUp_(e);
    };
    const cancel = (e: PointerEvent): void => {
      if (this.press_ && this.press_.id !== e.pointerId) return;
      this.offPress_?.();
      this.cancelDrag_();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    this.offPress_ = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      this.offPress_ = null;
    };
  }

  private onPointerMove_(e: PointerEvent): void {
    const p = this.toScene_(e.clientX, e.clientY);
    if (this.press_ && !this.drag_ && e.pointerId === this.press_.id) {
      if (Math.hypot(e.clientX - this.press_.x, e.clientY - this.press_.y) < DRAG_THRESHOLD_PX) return;
      this.startDrag_(this.press_.src, this.press_.scene ?? p);
      if (this.drag_) {
        try {
          this.svg_.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic pointers (tests) cannot be captured; the drag still follows svg events
        }
      }
    }
    if (this.drag_?.type === 'pan') {
      this.panTo_(this.drag_, e.clientX, e.clientY);

      return;
    }
    if (!p) return;
    if (this.drag_) this.updateDrag_(p);
    else if (this.armed_) this.hoverNote_(e.target as Element | null, p);
  }

  private onPointerUp_(e: PointerEvent): void {
    const press = this.press_;
    this.press_ = null;
    if (!this.drag_ || (press && press.id !== e.pointerId)) return;
    const p = this.toScene_(e.clientX, e.clientY);
    try {
      this.svg_.releasePointerCapture(e.pointerId);
    } catch {
      // Not captured
    }
    this.suppressClick_ = true;
    window.setTimeout(() => {
      this.suppressClick_ = false;
    }, 0);
    if (p) this.finishDrag_(p);
    else this.cancelDrag_();
  }

  private startDrag_(src: PressSource, at: { x: number; y: number } | null): void {
    const m = this.ctx_.manager;
    const view = this.view_;
    if (!view || !at) return;
    if (src.type === 'pan') {
      const from = this.viewBox_();
      const ctm = this.svg_.getScreenCTM?.();
      if (!from || !ctm || !this.press_) return;
      this.drag_ = { type: 'pan', client: { x: this.press_.x, y: this.press_.y }, from: { ...from }, scale: 1 / (ctm.a || 1) };
      this.svg_.classList.add('is-panning');

      return;
    }
    this.armed_ = null;
    this.closeTagQuiet_();
    switch (src.type) {
      case 'port': {
        const held = this.heldFromPort_(src.ref);
        if (!held) {
          // A connector of two parts plugged straight together: the part seated there moves (and can be pulled off)
          const c = m.connectionAt(src.ref.deviceId, src.ref.portId);
          const seated = c ? [...view.layout.parent].find(([, s]) => s.connId === c.id)?.[0] : undefined;
          this.startDrag_({ type: 'body', id: seated ?? src.ref.deviceId }, at);

          return;
        }
        const anchor = this.anchorFor_(held) ?? view.layout.ports.get(portKey(src.ref.deviceId, src.ref.portId));
        if (!anchor) return;
        this.drag_ = { type: 'plug', held, anchor, targets: this.targetsFor_(held, view.layout, true), snap: null };
        this.announce(`Holding ${this.plugName_(held)}. Drop it on a glowing connector${held.conn ? ', or on the bench to leave it unplugged' : ''}.`);
        break;
      }
      case 'plug': {
        const v = view.cables.get(src.coaxId)?.view;
        if (!v) return;
        const end = v.ends[src.side === 'a' ? 0 : 1];
        const other = v.ends[src.side === 'a' ? 1 : 0];
        const held: HeldPlug = { plug: end.plug, conn: null, coaxId: v.coaxId, side: src.side, builtOther: other.mate };
        const anchor = this.anchorFor_(held);
        if (!anchor) return;
        this.drag_ = { type: 'plug', held, anchor, targets: this.targetsFor_(held, view.layout), snap: null };
        this.announce(`Holding the loose end of the ${formatCoaxTag(v.type, v.lengthM)} cable.`);
        break;
      }
      case 'part':
        this.drag_ = { type: 'part', partId: src.partId };
        break;
      case 'cable':
        this.drag_ = { type: 'cable', coaxId: src.coaxId };
        break;
      case 'body': {
        const box = view.layout.boxes.get(src.id);
        if (!box) return;
        const seat = view.layout.parent.get(src.id) ?? null;
        // A seated part is where its connector puts it, not where it was last pinned
        const from = seat ? { x: box.x, y: box.y } : (this.pins_.get(src.id) ?? { x: box.x, y: box.y });
        this.drag_ = { type: 'body', id: src.id, from, grab: { x: at.x - from.x, y: at.y - from.y }, seat, start: at, pulled: false, mate: null };
        if (seat) this.announce(`Holding the ${this.ctx_.manager.device(src.id)?.label ?? src.id}. Pull it to unplug it.`);
        break;
      }
      default:
        return;
    }
    this.svg_.classList.add('is-dragging');
    this.render(m, true);
    this.updateDrag_(at);
  }

  /** Free connector pairs the dragged part could plug straight into, with the part's top-left at `to`; the closest in range */
  private mateFor_(id: string, to: { x: number; y: number }, seat: SeatLink | null): MateCandidate | null {
    const m = this.ctx_.manager;
    const layout = this.view_?.layout;
    const box = layout?.boxes.get(id);
    if (!layout || !box) return null;
    const dx = to.x - box.x;
    const dy = to.y - box.y;
    const group = groupOf(id, layout.parent);
    const free = (d: string, port: string): boolean => {
      const c = m.connectionAt(d, port);

      return !c || (!!seat && c.id === seat.connId);
    };
    const pairs: MateCandidate[] = [];
    for (const own of m.ports(id)) {
      const spot = layout.ports.get(portKey(id, own.id));
      if (!spot || !free(id, own.id)) continue;
      const ownAt = { x: spot.x + dx, y: spot.y + dy };
      for (const t of layout.ports.values()) {
        if (group.has(t.deviceId) || !layout.boxes.has(t.deviceId) || this.isCableEnd_(t.deviceId) || !free(t.deviceId, t.portId)) continue;
        const def = this.portDef_({ deviceId: t.deviceId, portId: t.portId });
        if (!def || !validateConnection(own, def).ok) continue;
        pairs.push({ own: { deviceId: id, portId: own.id }, target: { deviceId: t.deviceId, portId: t.portId }, ownAt, targetAt: { x: t.x, y: t.y } });
      }
    }

    return mateSnap(pairs);
  }

  /** A dragged part let go: plugged into what it snapped to, unplugged if it was pulled off, else just moved */
  private dropPart_(drag: Extract<Drag, { type: 'body' }>): void {
    const m = this.ctx_.manager;
    const name = (id: string): string => m.device(id)?.label ?? id;
    const ops: UndoOp[] = [{ op: 'move', deviceId: drag.id, from: drag.from }];
    const seat = drag.seat;
    if (seat && !drag.pulled) return;
    const mate = drag.mate;
    if (seat && mate && mate.target.deviceId === seat.parentId && mate.target.portId === seat.host && mate.own.portId === seat.own) {
      this.announce(`The ${name(drag.id)} is back in the ${name(seat.parentId)}.`);

      return;
    }
    if (seat) {
      const c = m.connections().find((x) => x.id === seat.connId);
      const r = this.ctx_.act({ type: 'disconnect', connectionId: seat.connId });
      if (!r.ok) {
        this.ctx_.feedback(r.message, 'warning');
        this.announce(r.message);

        return;
      }
      if (c) ops.push({ op: 'disconnect', a: c.a, b: c.b });
    }
    if (mate) {
      const r = this.ctx_.act({ type: 'connect', a: mate.own, b: mate.target });
      if (r.ok) {
        ops.push({ op: 'connect', a: mate.own, b: mate.target });
        if (this.build_()) this.undo_.push({ label: `plug in the ${name(drag.id)}`, ops });
        const msg = `Plugged the ${name(drag.id)} into the ${name(mate.target.deviceId)} ${this.portDef_(mate.target)?.label ?? mate.target.portId}.`;
        this.announce(msg);
        this.ctx_.feedback(msg, 'success');

        return;
      }
      this.ctx_.feedback(r.message, 'warning');
      this.announce(r.message);
    }
    this.settle_(drag.id);
    if (this.build_()) this.undo_.push({ label: seat ? `unplug the ${name(drag.id)}` : `move the ${name(drag.id)}`, ops });
    if (seat) this.announce(`Unplugged the ${name(drag.id)} from the ${name(seat.parentId)}. It is free on the bench.`);
  }

  /** A part put down on top of another is nudged to the nearest clear spot */
  private settle_(id: string): void {
    const layout = this.view_?.layout;
    const box = layout?.boxes.get(id);
    const pin = this.pins_.get(id);
    const area = this.view_?.area ?? this.extent_;
    if (!layout || !box || !pin || !area) return;
    const group = groupOf(id, layout.parent);
    const others = [...layout.boxes.values()].filter((b) => !group.has(b.id));
    this.pins_.set(id, nearestFreeSpot(others, { x: pin.x, y: pin.y, w: box.w, h: box.h }, area));
  }

  /** Keyboard: take the focused part off whatever it is plugged straight into */
  private unplugPart_(id: string): void {
    const m = this.ctx_.manager;
    const layout = this.view_?.layout;
    const seat = layout?.parent.get(id);
    const box = layout?.boxes.get(id);
    if (!seat || !box) {
      this.announce(`The ${m.device(id)?.label ?? id} is not plugged into anything.`);

      return;
    }
    const from = { x: box.x, y: box.y };
    this.pins_.set(id, { x: box.x, y: box.y + box.h + 30 });
    this.dropPart_({ type: 'body', id, from, grab: { x: 0, y: 0 }, seat, start: { x: 0, y: 0 }, pulled: true, mate: null });
    this.render(m, true);
    (document.getElementById(tid('ham-bench-dev', id)) as unknown as SVGElement | null)?.focus?.();
  }

  /** Which plug a press on a connector picks up: a free connector's own, or (build bench) the plug sitting in it */
  private heldFromPort_(ref: PortRef): HeldPlug | null {
    const m = this.ctx_.manager;
    const c = m.connectionAt(ref.deviceId, ref.portId);
    const cables = [...(this.view_?.cables.values() ?? [])].map((x) => x.view);
    const own = (v: BuiltCableView, i: number): PortRef | null | undefined => (v.authored ? undefined : v.ends[1 - i].mate);
    if (!c) {
      // A loose plug of a cable: the player holds that end
      for (const v of cables) {
        const i = v.ends.findIndex((e) => e.plug.deviceId === ref.deviceId && e.plug.portId === ref.portId);
        if (i >= 0) return { plug: ref, conn: null, coaxId: v.coaxId, side: v.ends[i].side, builtOther: own(v, i) };
      }

      return { plug: ref, conn: null, coaxId: null, side: null };
    }
    const conn = { id: c.id, a: c.a, b: c.b };
    // A cable's plug in this jack comes out with the drag, on every bench
    for (const v of cables) {
      const i = v.ends.findIndex((e) => e.connId === c.id);
      if (i >= 0) return { plug: v.ends[i].plug, conn, coaxId: v.coaxId, side: v.ends[i].side, builtOther: own(v, i) };
    }
    // Parts plugged straight into each other come apart by moving the part, never by a drawn wire
    if (this.view_?.layout.parent && [...this.view_.layout.parent.values()].some((s) => s.connId === c.id)) return null;
    if (!this.build_()) return null;
    const other = c.a.deviceId === ref.deviceId && c.a.portId === ref.portId ? c.b : c.a;
    const movable = (id: string): boolean => CABLE_KINDS.includes(m.device(id)?.kind ?? '');
    let plug = other;
    if (!movable(other.deviceId) && movable(ref.deviceId)) plug = ref;
    else if (!movable(other.deviceId) && this.portDef_(ref)?.gender === 'plug') plug = ref;

    return { plug, conn, coaxId: null, side: null };
  }

  /** Where the rubber band starts: the far end of a built cable, else the plug's own connector */
  private anchorFor_(held: HeldPlug): PortSpot | null {
    const view = this.view_;
    if (!view) return null;
    if (held.coaxId && held.side) {
      const c = view.cables.get(held.coaxId);
      if (c) return held.side === 'a' ? c.b : c.a;
    }

    return view.layout.ports.get(portKey(held.plug.deviceId, held.plug.portId)) ?? null;
  }

  private plugName_(held: HeldPlug): string {
    const m = this.ctx_.manager;
    if (held.coaxId) {
      const v = this.view_?.cables.get(held.coaxId)?.view;

      return v ? `the end of the ${formatCoaxTag(v.type, v.lengthM)} cable` : 'the cable end';
    }
    const d = m.device(held.plug.deviceId);

    return `the ${d?.label ?? held.plug.deviceId} ${this.portDef_(held.plug)?.label ?? held.plug.portId}`;
  }

  private inDrawer_(p: { x: number; y: number }): boolean {
    const d = this.view_?.drawer;

    return !!d && p.x >= d.x && p.x <= d.x + d.w && p.y >= d.y - 10 && p.y <= d.y + d.h;
  }

  private updateDrag_(p: { x: number; y: number }): void {
    const drag = this.drag_;
    if (!drag) return;
    const overDrawer = this.inDrawer_(p);
    this.svg_.classList.toggle('is-over-drawer', overDrawer && drag.type !== 'part');
    if (drag.type === 'plug') {
      const ok: Spot[] = [];
      for (const [key, t] of drag.targets) if (t.plan.ok) ok.push({ key, x: t.spot.x, y: t.spot.y });
      const snap = overDrawer ? null : nearestTarget(p, ok);
      if ((snap?.key ?? null) !== drag.snap) {
        drag.snap = snap?.key ?? null;
        this.decorateTargets_(drag.targets, drag.snap);
      }
      const end = snap ? drag.targets.get(snap.key)?.spot : undefined;
      const tip = end ?? looseSpot('drag', p, drag.anchor);
      let refused: Target | undefined;
      if (!snap) {
        for (const t of drag.targets.values()) if (!t.plan.ok && Math.hypot(t.spot.x - p.x, t.spot.y - p.y) < (t.mate ? 28 : 18)) refused = t;
      }
      this.drawOverlay_(
        `<path class="bench-drag-wire" d="${cablePath(drag.anchor, tip)}"/>` +
          `<circle class="bench-drag-plug${snap ? ' is-snapped' : ''}" cx="${tip.x.toFixed(1)}" cy="${tip.y.toFixed(1)}" r="${snap ? 10 : 8}"/>`
      );
      // The offer: a snapped cable that needs adapters says which ones the drop takes off the shelf
      const snapTarget = snap ? drag.targets.get(snap.key) : undefined;
      const snapPlan = snapTarget?.plan;
      const offerNames = snapTarget?.shelf?.length ? snapTarget.shelf : snapPlan?.ok ? snapPlan.adapters : [];
      const offer = snapPlan?.ok && snapPlan.adapters.length ? offerNames.map(fittedText).join(' and ') : '';
      this.showNote_(
        refused && refused.plan.ok === false
          ? { text: refused.plan.reason, x: p.x, y: p.y }
          : offer
            ? { text: `Needs ${offer}. Drop to fit it from the shelf.`, x: p.x, y: p.y }
            : overDrawer
              ? { text: drag.held.coaxId ? 'Drop to put the cable away' : 'Drop to leave it unplugged', x: p.x, y: p.y }
              : null
      );

      return;
    }
    if (drag.type === 'part') {
      const build = this.build_();
      const part = build ? this.drawerParts_(this.ctx_.manager, build).find((x) => x.partId === drag.partId) : undefined;
      if (!part || part.partId === SPARE_COAX) return;
      this.drawOverlay_(`<g class="bench-drag-ghost">${partIcon(part, { x: p.x - 40, y: p.y - 50, w: 80, h: 100 })}</g>`);
      this.showNote_(overDrawer ? { text: 'Drop on the bench to add it', x: p.x, y: p.y } : null);

      return;
    }
    if (drag.type === 'cable') {
      this.drawOverlay_(`<g class="bench-drag-ghost">${coilSvg(p.x, p.y, 18)}</g>`);
      this.showNote_({ text: overDrawer ? 'Drop to put the cable away' : 'Drag to the drawer to put it away', x: p.x, y: p.y });

      return;
    }
    if (drag.type === 'pan') return;
    // Body: a seated part stays on its connector until pulled clear, then follows the pointer (re-render once a
    // frame); near a free connector it mates with, it snaps so the two meet
    if (drag.seat && !drag.pulled) {
      if (!pulledFree(drag.start, p)) return;
      drag.pulled = true;
      this.unseat_ = drag.seat.connId;
      this.pins_.set(drag.id, drag.from);
    }
    let to = { x: p.x - drag.grab.x, y: p.y - drag.grab.y };
    drag.mate = this.mateFor_(drag.id, to, drag.seat);
    if (drag.mate) to = { x: to.x + drag.mate.targetAt.x - drag.mate.ownAt.x, y: to.y + drag.mate.targetAt.y - drag.mate.ownAt.y };
    this.drawOverlay_(drag.mate ? `<circle class="bench-mate-glow" cx="${drag.mate.targetAt.x.toFixed(1)}" cy="${drag.mate.targetAt.y.toFixed(1)}" r="16"/>` : '');
    this.move_(drag.id, to, null, false);
    this.showNote_(overDrawer ? { text: this.ctx_.manager.isLocked(drag.id) ? 'This part is fixed to the bench' : 'Drop to put it away', x: p.x, y: p.y } : null);
    if (this.frame_ === null) {
      this.frame_ = requestAnimationFrame(() => {
        this.frame_ = null;
        this.render(this.ctx_.manager, true);
      });
    }
  }

  private finishDrag_(p: { x: number; y: number }): void {
    const drag = this.drag_;
    this.endDragVisuals_();
    if (!drag) return;
    const m = this.ctx_.manager;
    const overDrawer = this.inDrawer_(p);
    switch (drag.type) {
      case 'plug': {
        const snap = drag.snap ? drag.targets.get(drag.snap) : undefined;
        if (overDrawer && drag.held.coaxId) {
          this.removeDevice_(drag.held.coaxId);
          break;
        }
        if (snap && !overDrawer) {
          if (!snap.home) this.link_(drag.held, snap.ref);
          break;
        }
        // Dropped on a connector it cannot go to (a direct mating, or a cable with no adapter left): say why
        const mate = [...drag.targets.values()].find((t) => (t.mate || t.plan.ok === false) && Math.hypot(t.spot.x - p.x, t.spot.y - p.y) < 28);
        if (mate && mate.plan.ok === false && !drag.held.conn) {
          this.announce(mate.plan.reason);
          if (!mate.mate) this.ctx_.feedback(mate.plan.reason, 'warning');
          this.keepNote_ = { text: mate.plan.reason, x: p.x, y: p.y };
          break;
        }
        if (drag.held.conn) {
          // Dropped on the bench: unplugged, the end left where it fell
          const r = this.ctx_.act({ type: 'disconnect', connectionId: drag.held.conn.id });
          if (r.ok) {
            const ops: UndoOp[] = [{ op: 'disconnect', a: drag.held.conn.a, b: drag.held.conn.b }];
            if (drag.held.coaxId && drag.held.side) {
              const key = `${drag.held.coaxId}:${drag.held.side}`;
              ops.push({ op: 'loose', key, from: this.loose_.get(key) ?? null });
              this.loose_.set(key, overDrawer ? { x: p.x, y: (this.view_?.drawer?.y ?? p.y) - 30 } : p);
            }
            this.undo_.push({ label: 'unplug', ops });
            // A plug pulled off one jack and dropped on a jack it cannot go to says why, as a fresh plug would
            const why = mate && mate.plan.ok === false ? mate.plan.reason : null;
            this.announce(`Unplugged ${this.plugName_(drag.held)}; the end is loose on the bench.${why ? ` ${why}` : ''}`);
            if (why) {
              this.ctx_.feedback(why, 'warning');
              this.keepNote_ = { text: why, x: p.x, y: p.y };
            }
          }
        } else if (drag.held.coaxId && drag.held.side) {
          const key = `${drag.held.coaxId}:${drag.held.side}`;
          this.undo_.push({ label: 'move the loose end', ops: [{ op: 'loose', key, from: this.loose_.get(key) ?? null }] });
          this.loose_.set(key, p);
        } else this.announce('Put the plug down.');
        break;
      }
      case 'part':
        if (!overDrawer) this.addPart_(drag.partId, p);
        break;
      case 'cable':
        if (overDrawer) this.removeDevice_(drag.coaxId);
        break;
      case 'pan':
        return;
      case 'body':
        this.unseat_ = null;
        if (overDrawer) {
          this.pins_.set(drag.id, drag.from);
          this.removeDevice_(drag.id);
        } else this.dropPart_(drag);
        break;
      default:
        break;
    }
    this.render(m, true);
  }

  private cancelDrag_(): void {
    const drag = this.drag_;
    this.press_ = null;
    if (!drag) return;
    if (drag.type === 'body') this.pins_.set(drag.id, drag.from);
    this.unseat_ = null;
    this.endDragVisuals_();
    this.render(this.ctx_.manager, true);
  }

  private endDragVisuals_(): void {
    this.drag_ = null;
    if (this.frame_ !== null) {
      cancelAnimationFrame(this.frame_);
      this.frame_ = null;
    }
    this.overlay_.replaceChildren();
    this.showNote_(null);
    this.svg_.classList.remove('is-dragging', 'is-over-drawer', 'is-panning');
  }

  /** Draw into the overlay. Only the drag writes here, and render() never touches it. */
  private drawOverlay_(markup: string): void {
    let layer = this.overlay_.querySelector('.bench-overlay-drag');
    if (!layer) {
      layer = document.createElementNS(SVG_NS, 'g');
      layer.setAttribute('class', 'bench-overlay-drag');
      this.overlay_.prepend(layer);
    }
    layer.innerHTML = markup;
  }

  private showNote_(note: { text: string; x: number; y: number } | null): void {
    let g = this.overlay_.querySelector<SVGGElement>('.bench-note');
    if (!note) {
      g?.remove();

      return;
    }
    if (!g) {
      g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'bench-note');
      g.innerHTML = '<rect rx="4"/><text/>';
      this.overlay_.append(g);
    }
    const w = Math.min(460, note.text.length * 7.4 + 20);
    const ext = this.extent_ ?? this.view_?.layout.bounds;
    const x = ext ? Math.min(ext.x + ext.w - w - 4, Math.max(ext.x + 4, note.x + 16)) : note.x + 16;
    // Off every connector and off the laptop (its screen is the SDR program): above the pointer first, then below
    const lay = this.view_?.layout;
    const avoid: Rect[] = lay
      ? [
          ...[...lay.ports.values()].map((p) => ({ x: p.x - 14, y: p.y - 14, w: 28, h: 28 })),
          ...[...lay.boxes.entries()].filter(([id]) => this.ctx_.manager.device(id)?.kind === 'laptop').map(([, b]) => b),
        ]
      : [];
    const free = (y: number): boolean => avoid.every((o) => x + w < o.x || x > o.x + o.w || y + 26 < o.y || y > o.y + o.h);
    const y = [note.y - 40, note.y + 28, note.y - 80, note.y + 64, note.y - 120, note.y + 100].find(free) ?? note.y - 40;
    const rect = g.querySelector('rect');
    const text = g.querySelector('text');
    rect?.setAttribute('x', x.toFixed(1));
    rect?.setAttribute('y', y.toFixed(1));
    rect?.setAttribute('width', w.toFixed(1));
    rect?.setAttribute('height', '26');
    if (text) {
      text.setAttribute('x', (x + 10).toFixed(1));
      text.setAttribute('y', (y + 18).toFixed(1));
      text.textContent = note.text;
    }
  }

  /** While a plug is held by click or keyboard, hovering a connector it cannot go to says why */
  private hoverNote_(t: Element | null, p: { x: number; y: number }): void {
    const reason = t?.closest('[data-reason]')?.getAttribute('data-reason');
    this.showNote_(reason ? { text: reason, x: p.x, y: p.y } : null);
  }

  private decorateTargets_(targets: Map<string, Target>, snap: string | null): void {
    for (const el of this.static_.querySelectorAll('.bench-port')) {
      const key = portKey(el.getAttribute('data-dev') ?? '', el.getAttribute('data-port') ?? '');
      const t = targets.get(key);
      el.classList.toggle('is-target', !!t && t.plan.ok && !t.home);
      el.classList.toggle('is-refused', !!t && !t.plan.ok && !t.mate);
      el.classList.toggle('is-mate', !!t?.mate);
      el.classList.toggle('is-snap', key === snap);
    }
  }

  private closeTagQuiet_(): void {
    if (!this.tagOpen_) return;
    this.tagOpen_ = null;
    this.tagEntry_ = null;
  }

  /** Drag on empty bench: slide the view (the parts stay where they are on the bench) */
  private panTo_(drag: Extract<Drag, { type: 'pan' }>, cx: number, cy: number): void {
    const vb = { ...drag.from, x: drag.from.x - (cx - drag.client.x) * drag.scale, y: drag.from.y - (cy - drag.client.y) * drag.scale };
    this.views_.set(this.loc_(), vb);
    this.applyViewBox_();
  }

  private applyViewBox_(): void {
    const vb = this.viewBox_();
    if (vb) this.svg_.setAttribute('viewBox', `${vb.x.toFixed(0)} ${vb.y.toFixed(0)} ${vb.w.toFixed(0)} ${vb.h.toFixed(0)}`);
  }

  /** Wheel zooms about the pointer, from a quarter of the bench to twice its size */
  private onWheel_(e: WheelEvent): void {
    const ext = this.extent_;
    const vb = this.viewBox_();
    const p = this.toScene_(e.clientX, e.clientY);
    if (!ext || !vb || !p || e.deltaY === 0) return;
    e.preventDefault();
    const k = Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0015);
    const w = Math.min(ext.w * 2, Math.max(ext.w / 4, vb.w * k));
    const f = w / vb.w;
    this.views_.set(this.loc_(), { x: p.x - (p.x - vb.x) * f, y: p.y - (p.y - vb.y) * f, w, h: vb.h * f });
    this.applyViewBox_();
  }

  /** Double-click a part or cable to look at it closely (the close-up opens over the bench) */
  private onDblClick_(e: MouseEvent): void {
    const t = e.target as Element | null;
    if (!t || t.closest('[data-port]') || t.closest('[data-tagcard]') || t.closest('[data-drawer]') || t.closest('[data-tag]')) return;
    const what = this.selectionAt_(t);
    if (what) this.inspect(what);
  }

  private selectionAt_(t: Element): BenchSelection {
    const cable = t.closest('[data-cable]');
    if (cable) return { kind: 'device', id: cable.getAttribute('data-cable') ?? '' };
    const conn = t.closest('[data-conn]');
    if (conn) return { kind: 'conn', id: conn.getAttribute('data-conn') ?? '' };
    const dev = t.closest('[data-dev]');
    if (dev) return { kind: 'device', id: dev.getAttribute('data-dev') ?? '' };

    return null;
  }

  /* ---------------- Click and keys ---------------- */

  private onClick_(e: Event): void {
    if (this.suppressClick_) {
      this.suppressClick_ = false;
      e.stopPropagation();

      return;
    }
    const t = e.target as Element | null;
    if (t?.closest('[data-live]')) {
      EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'sdr-console' });

      return;
    }
    if (t?.closest('[data-inspect]')) {
      this.inspect(this.selection_);

      return;
    }
    if (t?.closest('[data-putaway]')) {
      if (this.selection_?.kind === 'device') this.removeDevice_(this.selection_.id);

      return;
    }
    const close = t?.closest('[data-tag-close]');
    if (close) {
      this.closeTag_();

      return;
    }
    const typeEl = t?.closest('[data-coax-type]');
    if (typeEl) {
      this.setCoax_(typeEl.getAttribute('data-coax') ?? '', { type: typeEl.getAttribute('data-coax-type') as CoaxTypeId });
      (document.getElementById(typeEl.id) as unknown as SVGElement | null)?.focus?.();

      return;
    }
    const step = t?.closest('[data-len-step]');
    if (step) {
      this.stepTag_(step.getAttribute('data-coax') ?? '', Number(step.getAttribute('data-len-step')) > 0 ? 1 : -1, false);

      return;
    }
    const ruler = t?.closest('[data-ruler]');
    if (ruler && e instanceof MouseEvent) {
      const p = this.toScene_(e.clientX, e.clientY);
      const card = this.view_?.tagCard;
      const build = this.build_();
      if (p && card && build) this.setCoax_(card.coaxId, { lengthM: lengthAtFraction(rulerFractionAt(card, p.x), build) });

      return;
    }
    if (t?.closest('[data-tagcard]')) return;
    const tag = t?.closest('[data-tag]');
    if (tag) {
      this.openTag_(tag.getAttribute('data-tag') ?? '');

      return;
    }
    if (this.tagOpen_) this.closeTagQuiet_();
    if (t?.closest('[data-drawer-handle]')) {
      this.setDrawer_(!this.drawerOpen_);

      return;
    }
    const part = t?.closest('[data-part]');
    if (part) {
      if (part.getAttribute('aria-disabled') !== 'true') this.addPart_(part.getAttribute('data-part') ?? '', null);

      return;
    }
    const plug = t?.closest('[data-plug]');
    if (plug) {
      this.armPlug_(plug.getAttribute('data-plug') ?? '');

      return;
    }
    const port = t?.closest('[data-port]');
    if (port) {
      e.stopPropagation();
      this.clickPort_(port.getAttribute('data-dev') ?? '', port.getAttribute('data-port') ?? '');

      return;
    }
    const what = t ? this.selectionAt_(t) : null;
    if (what) {
      this.armed_ = null;
      // The first click re-draws the bench (the outline), so the browser's own dblclick never fires: a second
      // click on the same thing soon after is the double-click
      const now = performance.now();
      const again = this.lastClick_ !== null && now - this.lastClick_.at < 450 && JSON.stringify(this.lastClick_.what) === JSON.stringify(what);
      this.lastClick_ = again ? null : { at: now, what };
      if (again) this.inspect(what);
      else this.select(what);

      return;
    }
    if (this.armed_) {
      this.armed_ = null;
      this.ctx_.feedback('', 'info');
      this.showNote_(null);
    }
    this.render(this.ctx_.manager, true);
  }

  /** Pick up a built cable's loose end by click or Enter, then choose a connector for it */
  private armPlug_(spec: string): void {
    const [coaxId, sideRaw] = spec.split(':');
    const side = sideRaw === 'b' ? 'b' : 'a';
    const v = this.view_?.cables.get(coaxId)?.view;
    if (!v) return;
    const end = v.ends[side === 'a' ? 0 : 1];
    const other = v.ends[side === 'a' ? 1 : 0];
    this.armed_ = { plug: end.plug, conn: null, coaxId, side, builtOther: other.mate };
    const msg = `Holding the loose end of the ${formatCoaxTag(v.type, v.lengthM)} cable. Tab or arrow keys go to the connectors it can go to; Enter plugs it in; Escape puts it down.`;
    this.ctx_.feedback(msg, 'info', { sticky: true, log: false });
    this.announce(msg);
    this.render(this.ctx_.manager, true);
    this.focusTarget_(1);
  }

  private stepTag_(coaxId: string, dir: 1 | -1, preset: boolean): void {
    const build = this.build_();
    const v = this.view_?.cables.get(coaxId)?.view;
    if (!build || !v) return;
    this.setCoax_(coaxId, { lengthM: preset ? stepPreset(v.lengthM, dir, build) : stepLength(v.lengthM, dir, build) });
  }

  private onKey_(e: KeyboardEvent): void {
    const t = e.target as Element | null;
    // The "plugs straight in" hint stays up until the player does something else
    if (this.keepNote_ && e.key !== 'Tab' && e.key !== 'Shift') {
      this.keepNote_ = null;
      this.showNote_(null);
    }
    const build = this.build_();
    const key = e.key;
    // The open tag
    const len = t?.closest('[data-len]');
    if (len && build) {
      const coaxId = len.getAttribute('data-coax') ?? '';
      const v = this.view_?.cables.get(coaxId)?.view;
      const stops = lengthStops(build);
      const set = (lengthM: number): void => {
        e.preventDefault();
        this.setCoax_(coaxId, { lengthM });
      };
      if (key === 'ArrowRight' || key === 'ArrowUp') return set(stepLength(v?.lengthM ?? 0, 1, build));
      if (key === 'ArrowLeft' || key === 'ArrowDown') return set(stepLength(v?.lengthM ?? 0, -1, build));
      if (key === 'PageUp') return set(stepPreset(v?.lengthM ?? 0, 1, build));
      if (key === 'PageDown') return set(stepPreset(v?.lengthM ?? 0, -1, build));
      if (key === 'Home') return set(stops[0]);
      if (key === 'End') return set(stops[stops.length - 1]);
    }
    const typeEl = t?.closest('[data-coax-type]');
    if (typeEl && build && (key.startsWith('Arrow') || key === 'Enter' || key === ' ')) {
      e.preventDefault();
      const coaxId = typeEl.getAttribute('data-coax') ?? '';
      const types = coaxTypesOf(build);
      const cur = types.indexOf(typeEl.getAttribute('data-coax-type') as CoaxTypeId);
      const next = key === 'Enter' || key === ' ' ? cur : (cur + (key === 'ArrowRight' || key === 'ArrowDown' ? 1 : types.length - 1)) % types.length;
      this.setCoax_(coaxId, { type: types[next] });
      (document.getElementById(tid('ham-bench-tag-type', coaxId, types[next])) as unknown as SVGElement | null)?.focus?.();

      return;
    }
    if (key === 'Escape' && this.tagOpen_) {
      e.preventDefault();
      e.stopPropagation();
      this.closeTag_();

      return;
    }
    if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      const what =
        key === 'Enter' && t && !t.closest('[data-port]') && !t.closest('[data-live]') && !t.closest('[data-tag]') && !t.closest('[data-part]') && !t.closest('[data-plug]')
          ? this.selectionAt_(t)
          : null;
      if (what) this.inspect(what);
      else this.onClick_(e);

      return;
    }
    if ((key === 'u' || key === 'U') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const dev = t?.closest('[data-dev]');
      if (dev && !t?.closest('[data-port]')) {
        e.preventDefault();
        this.unplugPart_(dev.getAttribute('data-dev') ?? '');

        return;
      }
    }
    if ((key === 'Enter' || key === ' ') && t?.closest('[data-putaway]') && this.selection_?.kind === 'device') {
      e.preventDefault();
      this.removeDevice_(this.selection_.id);

      return;
    }
    if ((key === 'Delete' || key === 'Backspace') && build) {
      const sel = this.selection_?.kind === 'device' ? this.selection_.id : undefined;
      const target =
        t?.closest('[data-tag]')?.getAttribute('data-tag') ??
        t?.closest('[data-cable]')?.getAttribute('data-cable') ??
        t?.closest('[data-dev]')?.getAttribute('data-dev') ??
        (t?.closest('[data-putaway]') ? sel : undefined) ??
        (t === (this.svg_ as unknown as Element) ? sel : undefined);
      if (target && !t?.closest('[data-port]')) {
        e.preventDefault();
        this.removeDevice_(target);
      }

      return;
    }
    const arrow = key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : null;
    if (this.armed_ && (arrow || key === 'Tab')) {
      e.preventDefault();
      this.focusTarget_(key === 'Tab' ? (e.shiftKey ? -1 : 1) : arrow === 'left' || arrow === 'up' ? -1 : 1);

      return;
    }
    if (!arrow) return;
    const port = t?.closest('[data-port]');
    if (port && this.view_) {
      const from = this.view_.layout.ports.get(portKey(port.getAttribute('data-dev') ?? '', port.getAttribute('data-port') ?? ''));
      if (!from) return;
      const spots = [...this.view_.layout.ports.values()].filter((s) => s !== from).map((s) => ({ key: tid('ham-port', s.deviceId, s.portId), x: s.x, y: s.y }));
      const next = spotInDirection(from, spots, arrow);
      e.preventDefault();
      if (next) (document.getElementById(next.key) as unknown as SVGElement | null)?.focus?.();

      return;
    }
    const dev = t?.closest('[data-dev]');
    if (dev && build && !t?.closest('[data-port]')) {
      e.preventDefault();
      const id = dev.getAttribute('data-dev') ?? '';
      const box = this.view_?.layout.boxes.get(id);
      if (!box) return;
      const d = e.shiftKey ? NUDGE_BIG : NUDGE;
      const [dx, dy] = arrow === 'left' ? [-d, 0] : arrow === 'right' ? [d, 0] : arrow === 'up' ? [0, -d] : [0, d];
      const from = this.pins_.get(id) ?? { x: box.x, y: box.y };
      const top = this.undo_.peek();
      const coalesce = top?.label === `nudge ${id}`;
      this.move_(id, { x: from.x + dx, y: from.y + dy }, from, false);
      if (!coalesce) this.undo_.push({ label: `nudge ${id}`, ops: [{ op: 'move', deviceId: id, from }] });
      this.render(this.ctx_.manager, true);
      this.announce(`Moved the ${this.ctx_.manager.device(id)?.label ?? id} ${arrow}.`);
    }
  }

  /** Keyboard while a plug is held: visit only the connectors it can go to, nearest first */
  private focusTarget_(dir: 1 | -1): void {
    const held = this.armed_;
    const view = this.view_;
    if (!held || !view) return;
    const targets = [...this.targetsFor_(held, view.layout).values()].filter((t) => t.plan.ok && !t.home);
    if (targets.length === 0) {
      this.announce('There is no connector this plug can go to.');

      return;
    }
    const from = this.anchorFor_(held) ?? targets[0].spot;
    const order = orderTargets(
      from,
      targets.map((t) => ({ key: tid('ham-port', t.ref.deviceId, t.ref.portId), x: t.spot.x, y: t.spot.y }))
    );
    const cur = order.findIndex((s) => s.key === document.activeElement?.id);
    const next = order[cur < 0 ? (dir > 0 ? 0 : order.length - 1) : (cur + dir + order.length) % order.length];
    const el = document.getElementById(next.key) as unknown as SVGElement | null;
    el?.focus?.();
    const t = targets.find((x) => tid('ham-port', x.ref.deviceId, x.ref.portId) === next.key);
    if (t?.plan.ok) {
      const m = this.ctx_.manager;
      const what = t.plan.via === 'cable' ? 'lays a new coax' : t.plan.via === 'recable' ? 're-lays the cable' : 'plugs it in';
      const extra = t.plan.adapters.length ? ` with ${t.plan.adapters.map(fittedText).join(' and ')}` : '';
      this.announce(`${m.device(t.ref.deviceId)?.label ?? t.ref.deviceId} ${this.portDef_(t.ref)?.label ?? t.ref.portId}: Enter ${what}${extra}.`);
    }
  }

  private onDocKey_(e: KeyboardEvent): void {
    if (!this.el.isConnected) return;
    if (e.key === 'Escape' && this.drag_) {
      e.preventDefault();
      this.cancelDrag_();
      this.announce('Put it back.');

      return;
    }
    if (e.key === 'Escape' && this.armed_) {
      e.preventDefault();
      this.armed_ = null;
      this.ctx_.feedback('', 'info');
      this.showNote_(null);
      this.render(this.ctx_.manager, true);

      return;
    }
    if (!this.build_()) return;
    const t = e.target as HTMLElement | null;
    const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/u.test(t.tagName) || t.isContentEditable);
    const inBench = !!t && this.el.contains(t);
    const onPage = !t || t === document.body;
    if (typing || (!inBench && !(onPage && this.el.getClientRects().length > 0))) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      this.undo();

      return;
    }
    // Delete with the selection made by a click (focus left on the page): put the selected part or cable away
    if ((e.key === 'Delete' || e.key === 'Backspace') && !inBench && this.selection_?.kind === 'device') {
      e.preventDefault();
      this.removeDevice_(this.selection_.id);

      return;
    }
    if ((e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.setDrawer_(true, true);
    }
  }

  /** Public so the close-up's port list can pick up a plug the same way a click on the drawing does */
  clickPort(deviceId: string, portId: string): void {
    this.clickPort_(deviceId, portId);
  }

  private clickPort_(deviceId: string, portId: string): void {
    const m = this.ctx_.manager;
    const label = (d: string, p: string): string => `${m.device(d)?.label ?? d} ${m.ports(d).find((x) => x.id === p)?.label ?? p}`;
    const armed = this.armed_;
    if (armed && armed.plug.deviceId === deviceId && armed.plug.portId === portId) {
      this.armed_ = null;
      this.ctx_.feedback('', 'info');
      this.render(m, true);

      return;
    }
    if (!armed) {
      const existing = m.connectionAt(deviceId, portId);
      if (existing) {
        this.select({ kind: 'conn', id: existing.id });

        return;
      }
      this.armed_ = { plug: { deviceId, portId }, conn: null, coaxId: null, side: null };
      const msg = `Holding the ${label(deviceId, portId)}. Click the connector to plug it into${this.build_() ? ' (another device lays a coax)' : ''}, or Esc to put it down. Keyboard: Tab or arrows visit the connectors it fits, Enter plugs in.`;
      this.ctx_.feedback(msg, 'info', { sticky: true, log: false });
      this.announce(msg);
      this.render(m, true);

      return;
    }
    this.armed_ = null;
    this.showNote_(null);
    if (!this.link_(armed, { deviceId, portId })) this.render(m, true);
  }
}

export { coaxLabel, formatLength };
