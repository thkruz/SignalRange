/**
 * @file bench-scene - Clickable drawing of the equipment at the current location
 * @description The drawing and its pointer handling only: what the bench knows and does is in bench-model.
 * Draws every visible device with bench-shapes, its ports as connector dots and each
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
import type { HamStationManager } from '../../ham-station-manager';
import type { PortDef } from '../../ham-types';
import type { CoaxTypeId } from '../../rf/feedline';
import type { DeviceRuntime } from '../../station/station-devices';
import type { PortRef } from '../../station/station-physical';
import type { PanelContext } from '../station-panel';
import { h, PASSIVE_KINDS, tid } from '../ui-kit';
import { cableSvg, coilSvg, DRAWER_H, drawerSvg, looseSpot, partIcon, rulerFractionAt, TAG_CARD_H, TAG_CARD_W, tagCardSvg, tagSize, tagSvg } from './bench-build-draw';
import { type BenchLayout, cableMid, cablePath, layoutBench, type PortSpot, portKey, type SeatLink } from './bench-layout';
import { type BenchEvent, type BenchFocus, BenchModel, type BenchSelection, type BenchTarget, type HeldPlug, SDR_PROGRAM, SPARE_COAX, sdrOnLaptop } from './bench-model';
import { deviceShape } from './bench-shapes';
import {
  type BuiltCableView,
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
  lengthAtFraction,
  type MateCandidate,
  mateSnap,
  nearestFreeSpot,
  nearestTarget,
  pulledFree,
  type Rect,
  type Spot,
} from './bench-wiring';
import { jobTags } from './job-tags';
import { LIVE_TRACE_FLOOR_DBFS, type LiveReadout, liveReadoutSource, liveReadoutWanted, meterText, onLiveReadoutSourceChange, tracePoints } from './sdr-live-readout';

const SVG_NS = 'http://www.w3.org/2000/svg';
const esc = (s: string): string => s.replace(/[&<>"]/gu, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);

/** Small job-tag text under a device's name, when the learner has tagged it */
function tagLabel(m: HamStationManager, deviceId: string, b: { x: number; y: number; w: number; h: number }): string {
  const text = jobTags.deviceTagText(m, deviceId);

  return text
    ? `<text class="bd-tag" fill="#79c0ff" font-size="11" font-family="system-ui, sans-serif" x="${(b.x + b.w / 2).toFixed(1)}" y="${(b.y + b.h + 30).toFixed(1)}" text-anchor="middle" pointer-events="none">${esc(text)}</text>`
    : '';
}

type Target = BenchTarget & { spot: PortSpot };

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
  private readonly model_: BenchModel;
  private readonly svg_: SVGSVGElement;
  private readonly static_: SVGGElement;
  private readonly overlay_: SVGGElement;
  private readonly live_: HTMLElement;
  private readonly ctx_: PanelContext;
  private readonly onSelect_: (s: BenchSelection) => void;
  private readonly onInspect_: (s: BenchSelection) => void;
  private readonly boundKey_: (e: KeyboardEvent) => void;
  /** Times drawn, and what the last drawing showed that the model does not track */
  private draws_ = 0;
  private drawnLive_ = false;
  private drawnHeld_ = false;
  /** The fixed canvas per location, set by its first layout */
  private readonly extents_ = new Map<string, Rect>();
  /** Pan and zoom per location (the viewBox); absent = the whole extent */
  private readonly views_ = new Map<string, Rect>();
  /** A hint left near the pointer after a drop (cleared by the next press) */
  private keepNote_: { text: string; x: number; y: number } | null = null;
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

  constructor(ctx: PanelContext, onSelect: (s: BenchSelection) => void, onInspect: (s: BenchSelection) => void = onSelect) {
    this.ctx_ = ctx;
    this.onSelect_ = onSelect;
    this.onInspect_ = onInspect;
    this.model_ = new BenchModel(ctx, {
      spots: () => this.view_?.layout.ports.values() ?? [],
      anchor: (held) => this.anchorFor_(held),
      box: (id) => this.view_?.layout.boxes.get(id) ?? null,
      clamp: (id, to) => {
        const area = this.view_?.area;
        const box = this.view_?.layout.boxes.get(id);

        return area && box ? clampToArea({ x: to.x, y: to.y, w: box.w, h: box.h }, area) : to;
      },
      settle: (id, at) => this.settle_(id, at),
      seats: () => this.view_?.layout.parent ?? new Map<string, SeatLink>(),
    });
    this.model_.on((e) => this.onModel_(e));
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

  private onModel_(e: BenchEvent): void {
    switch (e.type) {
      case 'changed':
        this.draw_();
        break;
      case 'station':
        this.extents_.clear();
        this.views_.clear();
        this.press_ = null;
        if (this.drag_) this.endDragVisuals_();
        break;
      case 'selected':
        this.onSelect_(e.selection);
        break;
      case 'inspected':
        this.onInspect_(e.selection);
        break;
      case 'said':
        this.live_.textContent = '';
        this.live_.textContent = e.text;
        break;
      case 'focus':
        this.focusOn_(e.focus);
        break;
      default:
        // The close-up opens the instruments and the other programs itself
        if (e.id === SDR_PROGRAM) EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'sdr-console' });
    }
  }

  private focusOn_(f: BenchFocus): void {
    const id = ((): string => {
      switch (f.at) {
        case 'connector':
          return tid('ham-port', f.ref.deviceId, f.ref.portId);
        case 'device':
          return tid('ham-bench-dev', f.id);
        case 'part':
          return tid('ham-bench-part', f.partId);
        case 'tag':
          return tid('ham-bench-tag', f.coaxId);
        case 'tag-length':
          return tid('ham-bench-tag-len', f.coaxId);
        case 'tag-type':
          return tid('ham-bench-tag-type', f.coaxId, f.type);
        default:
          return '';
      }
    })();
    (document.getElementById(id) as unknown as SVGElement | null)?.focus?.();
  }

  private loc_(): string {
    return this.ctx_.manager.location;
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
    return this.model_.selection;
  }

  private get undo_(): { size: number } {
    return { size: this.model_.undoDepth };
  }

  /** Build actions that Ctrl+Z can take back */
  get undoDepth(): number {
    return this.undo_.size;
  }

  select(s: BenchSelection): void {
    this.model_.select(s);
  }

  /** Select and open the close-up over the bench (double-click, Enter, the Inspect tab) */
  inspect(s: BenchSelection): void {
    this.model_.inspect(s);
  }

  /** Take back the last build action */
  undo(): void {
    this.model_.undo();
  }

  /** Public so the close-up's port list can pick up a plug the same way a click on the drawing does */
  clickPort(deviceId: string, portId: string): void {
    this.model_.clickConnector({ deviceId, portId });
  }

  /** The bench is holding something (a plug, a drag, an open tag): Escape is for that first */
  get busy(): boolean {
    return this.model_.busy || this.drag_ !== null;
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
    this.model_.announce(msg);
  }

  render(_m: HamStationManager, force = false): void {
    const before = this.draws_;
    this.model_.sync();
    if (this.draws_ === before && (force || this.drawnLive_ !== liveReadoutWanted())) this.draw_();
  }

  private draw_(): void {
    const m = this.ctx_.manager;
    const build = this.model_.build;
    const hidden = this.model_.hiddenIds();
    const devs = this.model_.devices();
    const conns = m.connections();
    this.draws_++;
    this.drawnLive_ = liveReadoutWanted();
    if (this.drawnHeld_ && !this.model_.held) this.showNote_(null);
    this.drawnHeld_ = this.model_.held !== null;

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
    for (const v of this.model_.cables()) {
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
    const open = this.model_.openTagId ? cables.get(this.model_.openTagId) : undefined;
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
    this.svg_.classList.toggle('is-arming', this.model_.held !== null);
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
    const seat = live.filter((c) => c.id !== this.model_.unseat && !hidden.has(c.a.deviceId) && !hidden.has(c.b.deviceId));
    const layout = layoutBench(devs, portsOf, links, this.model_.pins, seat);
    if (!this.extent_) {
      const b = layout.bounds;
      if (this.drawerH_(build)) {
        const w = Math.max(b.w + 80, 980);
        this.extent_ = { x: b.x + b.w / 2 - w / 2, y: b.y - 10, w, h: b.h + 170 + DRAWER_H };
      } else this.extent_ = { ...b };
    }
    const unpinned = devs.filter((d) => !this.model_.pins.has(d.id));
    if (unpinned.length === 0) return layout;
    const first = this.model_.pins.size === 0;
    const e = this.extent_ as Rect;
    const area = this.drawerH_(build) ? { x: e.x + 16, y: e.y + 12, w: e.w - 32, h: e.h - DRAWER_H - 24 } : e;
    for (const d of unpinned) {
      const box = layout.boxes.get(d.id);
      const placed = layout.placed.get(d.id);
      if (!box || !placed) continue;
      if (first) {
        this.model_.pins.set(d.id, placed);
        continue;
      }
      const others = [...layout.boxes.values()].filter((b) => this.model_.pins.has(b.id));
      const drop = this.model_.takeDropPoint();
      // A part dropped from the shelf on top of another (the laptop, say) is nudged to the nearest clear spot
      const at = drop ? clampToArea({ x: drop.x - box.w / 2, y: drop.y - box.h / 2, w: box.w, h: box.h }, area) : null;
      this.model_.pins.set(d.id, at ? nearestFreeSpot(others, { x: at.x, y: at.y, w: box.w, h: box.h }, area) : findFreeSpot(others, box.w, box.h, area));
    }

    return first ? layout : layoutBench(devs, portsOf, links, this.model_.pins, seat);
  }

  /** Height kept for the parts drawer: none on a bench that builds cables only */
  private drawerH_(build: BenchBuildConfig | undefined): number {
    // Every build bench has a shelf: what the player puts away goes there, so it can come back
    return build ? DRAWER_H : 0;
  }

  /** Where a built cable's two ends are drawn: at the connectors they are in, or where a loose end was left */
  private cableSpots_(v: BuiltCableView, layout: BenchLayout, area: Rect | null): { a: PortSpot; b: PortSpot } | null {
    const mated = v.ends.map((e) => (e.mate ? (layout.ports.get(portKey(e.mate.deviceId, e.mate.portId)) ?? null) : null));
    const fallback = area ? { x: area.x + area.w / 2, y: area.y + area.h - 40 } : { x: 0, y: 0 };
    const at = v.ends.map((e, i): { x: number; y: number } => {
      if (mated[i]) return mated[i] as PortSpot;
      const stored = this.model_.loose.get(`${v.coaxId}:${e.side}`);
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
      const sel = this.model_.selection?.kind === 'device' && this.model_.selection.id === d.id;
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
      const looseKnown = this.model_.looseKnown(c);
      const sel = this.model_.selection?.kind === 'conn' && this.model_.selection.id === c.id;
      const role = m.ports(c.a.deviceId).find((p) => p.id === c.a.portId)?.role ?? 'rf';
      const label = this.model_.linkName(c);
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
      const sel = this.model_.selection?.kind === 'device' && this.model_.selection.id === view.coaxId;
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
      const tag = this.model_.openTagId === view.coaxId ? '' : tagSvg(view.coaxId, a, b, text, anyLoose, tagAria, placeTag(a, b, text));
      const id = tid('ham-bench-dev', view.coaxId);
      const wireOut = wire.replace(/ data-plug="[^"]*"/gu, '').replace(/ (?:role|tabindex)="[^"]*"/gu, '');
      const tagOut = editable ? tag : tag.replace(/ data-tag="[^"]*"/gu, '').replace(/ (?:role|tabindex)="[^"]*"/gu, '');
      parts.push(
        `<g class="bench-dev bench-wire-dev${sel ? ' is-selected' : ''}" data-dev="${esc(view.coaxId)}" data-kind="coax" id="${id}" data-testid="${id}" role="button" tabindex="0" aria-label="${esc(`${label}, ${formatCoaxTag(view.type, view.lengthM)}`)}" aria-pressed="${sel}">` +
          `${editable ? wireOut : wireOut.replace(/ data-cable="[^"]*"/gu, '')}${tagOut}<title>${esc(label)}</title></g>`
      );
    }
    // Ports (drawn after cables so they sit on top)
    const armedTargets = this.model_.held ? this.model_.targets(this.model_.held) : null;
    // Connector names show on hover or focus (the tip); the side labels appear only while a plug is held
    const labels: string[] = [];
    for (const p of layout.ports.values()) {
      const def = m.ports(p.deviceId).find((x) => x.id === p.portId);
      if (!def) continue;
      const key = portKey(p.deviceId, p.portId);
      const used = usedPorts.has(key);
      const armed = this.model_.held?.plug.deviceId === p.deviceId && this.model_.held.plug.portId === p.portId;
      const devLabel = m.device(p.deviceId)?.label ?? p.deviceId;
      const id = tid('ham-port', p.deviceId, p.portId);
      const target = armedTargets?.get(key);
      const showLabel = armed || (this.model_.held !== null && (!used || target?.plan.ok === true));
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
      if (this.model_.openTagId === view.coaxId || view.authored) continue;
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
    if (build && drawer) parts.push(drawerSvg(drawer, this.model_.shelf(), this.model_.shelfOpen));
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
    const looseKnown = this.model_.looseKnown(c);
    const sel = this.model_.selection?.kind === 'conn' && this.model_.selection.id === c.id;
    const role = m.ports(c.a.deviceId).find((p) => p.id === c.a.portId)?.role ?? 'rf';
    const label = this.model_.linkName(c);
    const id = tid('ham-bench-conn', c.id);

    return (
      `<g class="bench-conn bench-joint role-${role}${looseKnown ? ' is-loose' : ''}${sel ? ' is-selected' : ''}" data-conn="${esc(c.id)}" id="${id}" data-testid="${id}" role="button" tabindex="0" aria-label="Connection: ${esc(label)}" aria-pressed="${sel}">` +
      `<circle class="bench-joint-ring" cx="${at.x.toFixed(1)}" cy="${at.y.toFixed(1)}" r="10"/><title>${esc(label)}</title></g>`
    );
  }

  /** A small "Inspect" tab on the selected part or cable: the close-up opens over the bench from here */
  private inspectChip_(m: HamStationManager, layout: BenchLayout, cables: View['cables'], labels: readonly Rect[] = []): string {
    const s = this.model_.selection;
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
    const away = s.kind === 'device' && !!this.model_.build && !m.isLocked(s.id) && !!m.device(s.id);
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

  private toScene_(clientX: number, clientY: number): { x: number; y: number } | null {
    const ctm = this.svg_.getScreenCTM?.();
    if (!ctm) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());

    return { x: p.x, y: p.y };
  }

  private pressSource_(t: Element | null): PressSource | null {
    if (!t || t.closest('[data-tagcard]') || t.closest('[data-drawer-handle]') || t.closest('[data-inspect]') || t.closest('[data-putaway]')) return null;
    const build = !!this.model_.build;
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
    else if (this.model_.held) this.hoverNote_(e.target as Element | null, p);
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
    this.model_.beginDrag();
    switch (src.type) {
      case 'port': {
        const held = this.model_.hold(src.ref);
        if (!held) {
          // A connector of two parts plugged straight together: the part seated there moves (and can be pulled off)
          const c = m.connectionAt(src.ref.deviceId, src.ref.portId);
          const seated = c ? this.model_.seatedBy(c.id) : undefined;
          this.startDrag_({ type: 'body', id: seated ?? src.ref.deviceId }, at);

          return;
        }
        const anchor = this.anchorFor_(held) ?? view.layout.ports.get(portKey(src.ref.deviceId, src.ref.portId));
        if (!anchor) return;
        this.drag_ = { type: 'plug', held, anchor, targets: this.targetsFor_(held, true), snap: null };
        this.model_.announce(`Holding ${this.model_.heldName(held)}. Drop it on a glowing connector${held.conn ? ', or on the bench to leave it unplugged' : ''}.`);
        break;
      }
      case 'plug': {
        const v = this.model_.cable(src.coaxId);
        const held = this.model_.holdEnd(src.coaxId, src.side);
        const anchor = held && this.anchorFor_(held);
        if (!v || !held || !anchor) return;
        this.drag_ = { type: 'plug', held, anchor, targets: this.targetsFor_(held), snap: null };
        this.model_.announce(`Holding the loose end of the ${formatCoaxTag(v.type, v.lengthM)} cable.`);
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
        const from = seat ? { x: box.x, y: box.y } : (this.model_.pins.get(src.id) ?? { x: box.x, y: box.y });
        this.drag_ = { type: 'body', id: src.id, from, grab: { x: at.x - from.x, y: at.y - from.y }, seat, start: at, pulled: false, mate: null };
        if (seat) this.model_.announce(`Holding the ${this.ctx_.manager.device(src.id)?.label ?? src.id}. Pull it to unplug it.`);
        break;
      }
      default:
        return;
    }
    this.svg_.classList.add('is-dragging');
    this.render(m, true);
    this.updateDrag_(at);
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

  /** A part put down on top of another is nudged to the nearest clear spot */
  private settle_(id: string, at: { x: number; y: number }): { x: number; y: number } | null {
    const layout = this.view_?.layout;
    const box = layout?.boxes.get(id);
    const area = this.view_?.area ?? this.extent_;
    if (!layout || !box || !area) return null;
    const group = groupOf(id, layout.parent);
    const others = [...layout.boxes.values()].filter((b) => !group.has(b.id));

    return nearestFreeSpot(others, { x: at.x, y: at.y, w: box.w, h: box.h }, area);
  }

  /** The held plug's targets with where each is drawn */
  private targetsFor_(held: HeldPlug, wire = false): Map<string, Target> {
    const out = new Map<string, Target>();
    for (const [key, t] of this.model_.targets(held, wire)) {
      const spot = this.view_?.layout.ports.get(key);
      if (spot) out.set(key, { ...t, spot });
    }

    return out;
  }

  /** What the dragged part would plug straight into with its top-left at `to`: the closest in range */
  private mateFor_(id: string, to: { x: number; y: number }, seat: SeatLink | null): MateCandidate | null {
    const layout = this.view_?.layout;
    const box = layout?.boxes.get(id);
    if (!layout || !box) return null;
    const pairs = this.model_.matesFor(id, seat).flatMap(({ own, target }): MateCandidate[] => {
      const from = layout.ports.get(portKey(own.deviceId, own.portId));
      const t = layout.ports.get(portKey(target.deviceId, target.portId));

      return from && t ? [{ own, target, ownAt: { x: from.x + to.x - box.x, y: from.y + to.y - box.y }, targetAt: { x: t.x, y: t.y } }] : [];
    });

    return mateSnap(pairs);
  }

  private setCoax_(coaxId: string, patch: { type?: CoaxTypeId; lengthM?: number }): void {
    this.model_.setCoax(coaxId, patch);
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
      const offer = snapTarget ? this.model_.offerText(snapTarget) : '';
      this.showNote_(
        refused && refused.plan.ok === false
          ? { text: refused.plan.reason, x: p.x, y: p.y }
          : offer
            ? { text: offer, x: p.x, y: p.y }
            : overDrawer
              ? { text: drag.held.coaxId ? 'Drop to put the cable away' : 'Drop to leave it unplugged', x: p.x, y: p.y }
              : null
      );

      return;
    }
    if (drag.type === 'part') {
      const part = this.model_.shelf().find((x) => x.partId === drag.partId);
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
      this.model_.unseat = drag.seat.connId;
      this.model_.pins.set(drag.id, drag.from);
    }
    let to = { x: p.x - drag.grab.x, y: p.y - drag.grab.y };
    drag.mate = this.mateFor_(drag.id, to, drag.seat);
    if (drag.mate) to = { x: to.x + drag.mate.targetAt.x - drag.mate.ownAt.x, y: to.y + drag.mate.targetAt.y - drag.mate.ownAt.y };
    this.drawOverlay_(drag.mate ? `<circle class="bench-mate-glow" cx="${drag.mate.targetAt.x.toFixed(1)}" cy="${drag.mate.targetAt.y.toFixed(1)}" r="16"/>` : '');
    this.model_.move(drag.id, to);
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
          this.model_.putAway(drag.held.coaxId);
          break;
        }
        if (snap && !overDrawer) {
          if (!snap.home) this.model_.link(drag.held, snap.ref);
          break;
        }
        // Dropped on a connector it cannot go to (a direct mating, or a cable with no adapter left): say why
        const mate = [...drag.targets.values()].find((t) => (t.mate || t.plan.ok === false) && Math.hypot(t.spot.x - p.x, t.spot.y - p.y) < 28);
        if (mate && mate.plan.ok === false && !drag.held.conn) {
          this.model_.announce(mate.plan.reason);
          if (!mate.mate) this.ctx_.feedback(mate.plan.reason, 'warning');
          this.keepNote_ = { text: mate.plan.reason, x: p.x, y: p.y };
          break;
        }
        // A plug pulled off one jack and dropped on a jack it cannot go to says why, as a fresh plug would
        const why = mate && mate.plan.ok === false ? mate.plan.reason : null;
        if (this.model_.leaveLoose(drag.held, p, why) && why) this.keepNote_ = { text: why, x: p.x, y: p.y };
        break;
      }
      case 'part':
        if (!overDrawer) this.model_.addPart(drag.partId, p);
        break;
      case 'cable':
        if (overDrawer) this.model_.putAway(drag.coaxId);
        break;
      case 'pan':
        return;
      case 'body':
        this.model_.unseat = null;
        if (overDrawer) {
          this.model_.pins.set(drag.id, drag.from);
          this.model_.putAway(drag.id);
        } else this.model_.dropPart(drag);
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
    if (drag.type === 'body') this.model_.pins.set(drag.id, drag.from);
    this.model_.unseat = null;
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
    const what = this.model_.selectionAt(this.selectable_(t));
    if (what) this.model_.inspect(what);
  }

  /* ---------------- Click and keys ---------------- */

  /** What the bench calls the thing drawn here */
  private focusOf_(t: Element | null): BenchFocus {
    if (!t) return { at: 'bench' };
    const attr = (name: string): string | null => t.closest(`[${name}]`)?.getAttribute(name) ?? null;
    const coaxId = attr('data-coax') ?? this.model_.openTagId ?? '';
    if (attr('data-live') !== null) return { at: 'screen', id: attr('data-dev') ?? '' };
    if (attr('data-inspect') !== null) return { at: 'inspect' };
    if (attr('data-putaway') !== null) return { at: 'put-away' };
    if (attr('data-tag-close') !== null) return { at: 'tag-close', coaxId };
    const type = attr('data-coax-type');
    if (type !== null) return { at: 'tag-type', coaxId, type: type as CoaxTypeId };
    const step = attr('data-len-step');
    if (step !== null) return { at: 'tag-step', coaxId, dir: Number(step) > 0 ? 1 : -1 };
    if (attr('data-len') !== null) return { at: 'tag-length', coaxId };
    if (attr('data-tagcard') !== null) return { at: 'tag-card', coaxId };
    const tag = attr('data-tag');
    if (tag !== null) return { at: 'tag', coaxId: tag };
    if (attr('data-drawer-handle') !== null) return { at: 'drawer' };
    const partId = attr('data-part');
    if (partId !== null) return { at: 'part', partId };
    const plug = attr('data-plug');
    if (plug !== null) {
      const [id, side] = plug.split(':');

      return { at: 'plug', coaxId: id, side: side === 'b' ? 'b' : 'a' };
    }
    const portId = attr('data-port');
    if (portId !== null) return { at: 'connector', ref: { deviceId: attr('data-dev') ?? '', portId } };

    return this.selectable_(t);
  }

  private selectable_(t: Element): BenchFocus {
    const attr = (name: string): string | null => t.closest(`[${name}]`)?.getAttribute(name) ?? null;
    const cable = attr('data-cable');
    if (cable !== null) return { at: 'cable', id: cable };
    const conn = attr('data-conn');
    if (conn !== null) return { at: 'connection', id: conn };
    const dev = attr('data-dev');

    return dev !== null ? { at: 'device', id: dev } : { at: 'bench' };
  }

  private onClick_(e: MouseEvent): void {
    if (this.suppressClick_) {
      this.suppressClick_ = false;
      e.stopPropagation();

      return;
    }
    const t = e.target as Element | null;
    const f = this.focusOf_(t);
    if (f.at !== 'tag-step' && t?.closest('[data-ruler]')) {
      const p = this.toScene_(e.clientX, e.clientY);
      const card = this.view_?.tagCard;
      const build = this.model_.build;
      if (p && card && build) this.setCoax_(card.coaxId, { lengthM: lengthAtFraction(rulerFractionAt(card, p.x), build) });

      return;
    }
    if (f.at === 'connector') e.stopPropagation();
    this.model_.activate(f);
  }

  private onKey_(e: KeyboardEvent): void {
    // The "plugs straight in" hint stays up until the player does something else
    if (this.keepNote_ && e.key !== 'Tab' && e.key !== 'Shift') {
      this.keepNote_ = null;
      this.showNote_(null);
    }
    const f = this.focusOf_(e.target as Element | null);
    const own = (e.key === 'Escape' && this.model_.openTagId !== null) || (f.at === 'connector' && (e.key === 'Enter' || e.key === ' '));
    if (!this.model_.handleKey(e, f)) return;
    e.preventDefault();
    if (own) e.stopPropagation();
  }

  private onDocKey_(e: KeyboardEvent): void {
    if (!this.el.isConnected) return;
    if (e.key === 'Escape' && this.drag_) {
      e.preventDefault();
      this.cancelDrag_();
      this.model_.announce('Put it back.');

      return;
    }
    const t = e.target as HTMLElement | null;
    const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/u.test(t.tagName) || t.isContentEditable);
    const inBench = !!t && this.el.contains(t);
    const onPage = !t || t === document.body;
    if (e.key !== 'Escape' && (typing || (!inBench && !(onPage && this.el.getClientRects().length > 0)))) return;
    if (this.model_.handleGlobalKey(e, inBench)) e.preventDefault();
  }
}

export type { BenchSelection } from './bench-model';
export { benchDevices, fittedText, sdrOnLaptop, sdrsOnLaptop } from './bench-model';
export { coaxLabel, formatLength };
