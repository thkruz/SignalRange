/**
 * @file bench-view-3d - The bench in 3D: click, drag and close looks, all through the bench model
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { prefersReducedMotion } from '@app/game-menu/display-preferences';
import type { HamAction } from '@app/ham/ham-station-manager';
import type { AntennaPlace } from '@app/ham/ham-types';
import type { PortRef } from '@app/ham/station/station-physical';
import { h, tid } from '@app/ham/ui/ui-kit';
import { cableClient, type Laid } from '@app/site3d/cables/cable-client';
import type { PlacedInput } from '@app/site3d/cables/placed-input';
import { between, spread } from '@app/site3d/cables/quick-form';
import type { CableEnd } from '@app/site3d/cables/route-cables';
import { isInRoom, type Pose } from '@app/site3d/interaction/camera';
import type { CloseLook, PartAction, PickablePart } from '@app/site3d/interaction/place';
import { PlaceView } from '@app/site3d/interaction/place-view';
import { unit } from '@app/site3d/layout/pose';
import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';
import {
  type BenchAction,
  type BenchEvent,
  type BenchFocus,
  BenchModel,
  type BenchSelection,
  type BenchTarget,
  type HeldPlug,
  type Point,
  portKey,
  SDR_PROGRAM,
  type SeatLink,
} from '../bench/bench-model';
import { connectorName } from '../bench/bench-wiring';
import type { HamActionResult, PanelContext } from '../station-panel';
import { readBench } from './bench-input';
import { BenchSpace, type BenchState, connPick, devPick, type PlacedCable, type PlacedJack, type PulledPlug, placePick, portPick } from './bench-layout-3d';
import { type BenchView3dState, PLACE_NAMES } from './bench-scene-3d';
import { BenchScreen, SCREEN_EVERY_MS } from './bench-screen';
import { Bench3dStage } from './bench-stage-3d';
import { BuildShelf } from './build-shelf';
import { DipoleControls } from './dipole-controls';
import { InstrumentScreens } from './instrument-screens';
import type { BenchPlace } from './places';
import { ANTENNA_KIT, dipoleHead } from './sdr-parts';

/** What stands on the shelf under the bench */
const ON_SHELF: readonly string[] = ['psu-clean', 'psu-noisy', 'battery'];
/** A cable goes from its quick form to its full one in this time, ms */
const SWAP_MS = 200;
/** Travel of the pointer before a press on a part is a drag, pixels */
const DRAG_START = 6;
/** A plugged-in part comes off after this pull, meters */
const PULL_FREE = 0.04;
/** A connector this close to one it fits goes in when let go, meters */
const SNAP = 0.035;
/** A plug in the hand is this far above the bench, meters */
const IN_HAND = 0.06;
const NUDGE = 0.01;
const NUDGE_BIG_TIMES = 4;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-NUDGE, 0], ArrowRight: [NUDGE, 0], ArrowUp: [0, -NUDGE], ArrowDown: [0, NUDGE] };

/** How long a refusal stays at its part, ms */
const REFUSAL_MS = 9000;
const WHERE: Readonly<Record<AntennaPlace, string>> = { bench: 'On the bench', sill: 'On the window sill', mast: 'Up the mast' };
const PLACES: readonly AntennaPlace[] = ['bench', 'sill', 'mast'];
const STAND_PLACES: readonly AntennaPlace[] = ['bench', 'sill'];

/** A plug being dragged: a loose cable end, or the first end of a new cable */
interface EndDrag {
  /** The pointer that holds it; no other ends or steers the drag */
  pointer: number;
  /** The loose plug, or the connector a new cable comes from */
  plug: PortRef;
  /** The cable whose end it is; null for a new one */
  coax: string | null;
  side: 'a' | 'b' | null;
  down: readonly [number, number];
  isOn: boolean;
  /** Read once for each drag: nothing on the bench moves but the plug */
  targets: ReadonlyMap<string, BenchTarget> | null;
  jacks: readonly { ref: PortRef; at: Vec3 }[] | null;
  aim: Aim | null;
}

/** The connector under a plug that is dragged */
interface Aim {
  key: string;
  ref: PortRef;
  /** The clickable thing there */
  pick: string;
  /** Why the plug does not go in; null when it does */
  no: string | null;
  offer: string;
}

interface Drag {
  pointer: number;
  id: string;
  down: readonly [number, number];
  height: number;
  /** Where the pointer took hold, and where the part was */
  grab: Point;
  from: Point;
  /** Null when it had no pin: its place in the room */
  pin: Point | null;
  seat: SeatLink | null;
  isOn: boolean;
}

/** The forms of a cable between a quick and a full one. Its plugs are the same in both. */
function swapOf(from: PlacedCable, to: PlacedCable): (t: number) => PlacedCable {
  const [a, b] = [from.runs, to.runs];
  if (a.length !== 1 || b.length !== 1 || JSON.stringify(a) === JSON.stringify(b)) return () => to;
  const count = Math.max(a[0].points.length, b[0].points.length);
  const [p, q] = [spread(a[0].points, count), spread(b[0].points, count)];

  const ends = (t: number): CableEnd[] =>
    b[0].ends.map((e, i) => {
      const old = a[0].ends[i] ?? e;
      const [at, out] = between([old.at, old.out], [e.at, e.out], t);

      return { ...e, at, out: Math.hypot(...out) > 0.01 ? unit(out) : e.out };
    });

  return (t) => ({ ...to, runs: [{ points: between(p, q, t), ends: ends(t) }] });
}

/** The way from the camera through a point at 0..1 of the picture */
function rayAt(pose: Pose, aspect: number, [u, v]: readonly [number, number]): Vec3 {
  const [cy, sy, cp, sp] = [Math.cos(pose.yaw), Math.sin(pose.yaw), Math.cos(pose.pitch), Math.sin(pose.pitch)];
  const k = Math.tan((pose.fov * Math.PI) / 360);
  const [x, y] = [(u * 2 - 1) * k * aspect, (1 - v * 2) * k];

  return [cy * x + sy * sp * y - sy * cp, cp * y + sp, -sy * x + cy * sp * y - cy * cp];
}

/** Where a pointer at 0..1 of the picture meets a level plane; null when it does not */
export function onPlane(pose: Pose, aspect: number, at: readonly [number, number], height: number): Point | null {
  const dir = rayAt(pose, aspect, at);
  if (dir[1] > -0.02) return null;
  const t = (height - pose.from[1]) / dir[1];

  return { x: pose.from[0] + dir[0] * t, y: pose.from[2] + dir[2] * t };
}

/** Pointer events that go on after a press, wherever they happen on the page */
const OUTSIDE = ['pointermove', 'pointerup', 'pointercancel'] as const;

/** The part of the picture a key was pressed on, in the model's words; null off the parts */
function focusOf(pick: string): BenchFocus | null {
  const [kind, id, portId] = pick.split(':');
  if (kind === 'dev') return { at: 'device', id };
  if (kind === 'conn') return { at: 'connection', id: pick.slice(kind.length + 1) };

  return kind === 'port' ? { at: 'connector', ref: { deviceId: id, portId } } : null;
}

export class BenchView3d {
  readonly el: HTMLElement;
  private readonly model_: BenchModel;
  private readonly stage_ = Bench3dStage.getInstance();
  private readonly space_: BenchSpace;
  private readonly live_: HTMLElement;
  /** Parts and cables, on a bench that can be built on */
  private shelf_: BuildShelf | null = null;
  private view_: PlaceView | null = null;
  private state_: BenchState;
  private sig_ = '';
  private readonly laid_ = cableClient.room();
  /** The next picture of a cable on its way to its full form */
  private swap_ = 0;
  private drag_: Drag | null = null;
  private look_: string | null = null;
  /** The telescopic antenna that is looked at from near: only then does it have a close look, as a click picks it up */
  private near3d_: string | null = null;
  private readonly dipoles_ = new Map<string, DipoleControls>();
  /** The click after a drag is not a click */
  private skipClick_ = false;
  private end_: EndDrag | null = null;
  private pulled_: PulledPlug | null = null;
  /** What letting go here would do */
  private aim3d_: HTMLElement | null = null;
  /** The part the arrow keys are moving, and where it stood before */
  private nudge_: { id: string; from: Point | null } | null = null;
  /** The spot the player went to */
  private spot_: string;
  private readonly screen_ = new BenchScreen();
  private readonly instruments_ = new InstrumentScreens();
  private screenTimer_: ReturnType<typeof setInterval> | null = null;

  /** The antenna in the player's hands */
  private carry_: string | null = null;
  /** the part that was last looked at or used: a refusal is shown at it */
  private usedAt_ = '';
  private refusal3d_: HTMLElement | null = null;
  private refusalTimer_: ReturnType<typeof setTimeout> | null = null;
  private places_: HTMLElement | null = null;
  private readonly ctx_: PanelContext;
  /** Something is looked at from near */
  onLook: (() => void) | null = null;

  constructor(
    ctx: PanelContext,
    private readonly place_: BenchPlace
  ) {
    this.ctx_ = this.telling_(ctx);
    this.model_ = new BenchModel(this.ctx_, { space: 'room', clamp: (_id, to) => this.space_.clamp(to), settle: (id, at) => this.settle_(id, at), rest: (id) => this.rest_(id) });
    this.model_.sync();
    const input = readBench(this.model_, this.ctx_.manager);
    this.space_ = new BenchSpace(place_, BenchSpace.takenBy(place_, input.parts));
    this.state_ = this.space_.layOut(input);
    // The routes after these depend on them
    this.lay_(this.space_.quick(input, this.state_.cables).lay);
    this.spot_ = place_.spot;
    this.screen_.paint(this.ctx_.manager, input.parts);
    this.instruments_.paint(this.ctx_.manager, input.parts);
    this.live_ = h('div', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'data-testid': 'ham-bench-live' });
    this.el = h('div', { class: 'ham-bench ham-bench3d', id: 'ham-bench-scene', 'data-testid': 'ham-bench-scene', 'data-bench': '3d' });
    if (this.model_.build) {
      this.shelf_ = new BuildShelf(this.model_, this.ctx_);
      this.el.append(this.shelf_.el);
    }
    this.model_.on((e) => this.onModel_(e));
    this.el.addEventListener('pointerdown', this.onDown_, true);
    this.el.addEventListener('pointermove', this.onMove_, true);
    this.el.addEventListener('pointerup', this.onUp_, true);
    this.el.addEventListener('pointercancel', this.onCancel_, true);
    this.el.addEventListener('lostpointercapture', this.onCancel_, true);
    this.el.addEventListener('click', this.onClick_, true);
    this.el.addEventListener('keydown', this.onArrow_, true);
    window.addEventListener('keyup', this.onArrowUp_, true);
    window.addEventListener('blur', this.endNudge_);
    document.addEventListener('keydown', this.onEscape_, true);
    document.addEventListener('keydown', this.onKey_);
    for (const type of OUTSIDE) window.addEventListener(type, this.onOutside_, true);
  }

  /** What the scene is made from; the stage loads with it */
  sceneState(): BenchView3dState {
    return { ...this.state_, place: this.place_, scenery: this.space_.scenery(), screen: this.screen_, instruments: this.instruments_, isMoving: this.isMoving_ };
  }

  private get isMoving_(): boolean {
    return this.drag_?.isOn === true || this.end_?.isOn === true;
  }

  /** The scene is up and this is on the page */
  open(): void {
    if (this.view_) return;
    const host = h('div', {
      class: 'ham-bench3d-view',
      role: 'group',
      'aria-label': 'Equipment on the bench. Tab moves between parts and connectors, Enter uses one, Escape steps back.',
    });
    this.el.append(host, this.live_);
    this.stage_.setState(this.sceneState());
    this.view_ = new PlaceView(
      host,
      this.stage_,
      { spots: this.spots_(), parts: () => this.parts_() },
      {
        spot: this.place_.spot,
        onMove: ({ spot, look }) => {
          this.spot_ = spot;
          this.markSpot_();
          if (look === this.look_) return;
          this.look_ = look;
          if (this.near3d_ && look !== devPick(this.near3d_)) this.near3d_ = null;
          if (look === null) return;
          this.usedAt_ = look;
          this.lookedAt_(look);
        },
      }
    );
    this.el.append(this.visits_());
    this.markSpot_();
    this.paintScreen_();
    this.screenTimer_ = setInterval(() => this.paintScreen_(), SCREEN_EVERY_MS);
  }

  /** Buttons to the other places of the room, and back */
  private visits_(): HTMLElement {
    const nav = h('nav', { class: 'ham-bench3d-spots', 'aria-label': 'Places in the room' });
    const here = new Set(this.state_.parts.map((p) => p.model.model));
    for (const { spot, name, with: only } of this.place_.visits) {
      if (only === 'power-shelf' ? !ON_SHELF.some((m) => here.has(m)) : only && !here.has(only)) continue;
      const button = h('button', { type: 'button', 'data-spot': spot, 'data-testid': tid('ham-bench-spot', spot), text: name });
      button.addEventListener('click', () => this.view_?.goTo(spot));
      nav.append(button);
    }

    return nav;
  }

  private markSpot_(): void {
    for (const b of this.el.querySelectorAll<HTMLElement>('.ham-bench3d-spots button')) b.setAttribute('aria-pressed', String(b.dataset.spot === this.spot_));
  }

  private paintScreen_(): void {
    if (this.el.getClientRects().length === 0) return;
    const { parts } = readBench(this.model_, this.ctx_.manager);
    const isNew = [this.screen_.paint(this.ctx_.manager, parts), this.instruments_.paint(this.ctx_.manager, parts)].includes(true);
    this.el.dataset.screen = this.screen_.shows;
    if (isNew) this.stage_.screenPainted();
    // The receive lamp follows the simulation, which starts and stops without a change on the bench
    this.draw_();
  }

  private spots_(): readonly Spot[] {
    const spots = [...this.place_.spots, ...this.place_.layout.spots];

    // The model decides what a click does; a part never sends the player to another spot
    return spots.map((s) => ({ ...s, part: undefined }));
  }

  get selection(): BenchSelection {
    return null;
  }

  get busy(): boolean {
    return this.model_.held !== null || this.carry_ !== null || this.isMoving_ || this.look_ !== null;
  }

  get undoDepth(): number {
    return this.model_.undoDepth;
  }

  undo(): void {
    this.endNudge_();
    this.model_.undo();
  }

  select(s: BenchSelection): void {
    this.model_.select(s);
  }

  inspect(s: BenchSelection): void {
    if (s) this.view_?.lookAt(s.kind === 'device' ? devPick(s.id) : connPick(s.id));
    else this.view_?.back();
  }

  clickPort(deviceId: string, portId: string): void {
    this.click_({ deviceId, portId });
  }

  announce(text: string): void {
    this.model_.announce(text);
  }

  render(): void {
    this.model_.sync();
    this.draw_();
    this.shelf_?.render();
  }

  dispose(): void {
    document.removeEventListener('keydown', this.onEscape_, true);
    document.removeEventListener('keydown', this.onKey_);
    for (const type of OUTSIDE) window.removeEventListener(type, this.onOutside_, true);
    if (this.refusalTimer_) clearTimeout(this.refusalTimer_);
    window.removeEventListener('keyup', this.onArrowUp_, true);
    window.removeEventListener('blur', this.endNudge_);
    this.abortDrag_();
    this.endNudge_();
    if (this.screenTimer_) clearInterval(this.screenTimer_);
    cancelAnimationFrame(this.swap_);
    this.laid_.end();
    this.view_?.dispose();
    this.view_ = null;
    this.el.remove();
  }

  private onModel_(e: BenchEvent): void {
    if (e.type === 'changed' || e.type === 'station') {
      this.draw_();
      this.shelf_?.render();
    } else if (e.type === 'said') {
      this.live_.textContent = e.text;
    } else if (e.type === 'open') {
      if (e.id === SDR_PROGRAM) EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'sdr-console' });
      // The instruments open from their 2D close-up, which a mission with a 3D bench does not have yet
    } else if (e.type === 'focus' && e.focus.at === 'tag-length') {
      // The 3D bench has no tag to hold: its fields are in the list beside the picture
      this.model_.closeTag();
      this.shelf_?.openCable(e.focus.coaxId);
    } else if (e.type === 'focus' && e.focus.at === 'part') {
      this.shelf_?.openParts();
    } else if (e.type === 'focus' && e.focus.at === 'device') {
      this.view_?.focusOn(devPick(e.focus.id));
    }
  }

  private draw_(): void {
    // The model tells about a change while it is still being made here
    if (!this.space_) return;
    const input = readBench(this.model_, this.ctx_.manager, this.carry_ ? this.placesOf_(this.carry_) : [], this.pulled_);
    const { isMoving_: isMoving } = this;
    const sig = JSON.stringify([
      input.parts.map((p) => [p.id, p.label, p.isOn, p.antennaPlace, p.lit, p.elementsM, p.orientation, p.azDeg]),
      this.carry_,
      [...input.seats],
      [...input.pins],
      [...input.loose],
      input.cables,
      input.links,
      isMoving,
      this.pulled_,
    ]);
    if (sig !== this.sig_) {
      this.sig_ = sig;
      cancelAnimationFrame(this.swap_);
      const { state, lay } = this.space_.quick(input, this.state_.cables);
      this.state_ = state;
      this.el.dataset.cables = 'quick';
      this.stage_.setState(this.sceneState());
      // Only the plug in the hand moves, and its cable gets its full form when it is let go
      if (!this.pulled_) this.lay_(lay);
    }
    if (!isMoving) this.view_?.refresh();
  }

  /** The full routes come later; an answer that is too late is dropped */
  private lay_(lay: PlacedInput): void {
    this.laid_.request('route', lay).then(
      (laid) => laid && this.useRoutes_(laid),
      (error: unknown) => console.warn('The cables on the bench could not be laid:', error)
    );
  }

  private useRoutes_({ plan, ms }: Laid): void {
    const from = this.state_.cables;
    this.state_ = this.space_.routed(this.state_, plan);
    this.el.dataset.routeMs = ms.toFixed(2);
    const forms = this.state_.cables.map((c, i) => swapOf(from[i], c));
    const start = performance.now();
    const step = (): void => {
      const t = Math.min(1, (performance.now() - start) / SWAP_MS);
      if (t < 1) {
        const eased = t * t * (3 - 2 * t);
        this.stage_.setState({ ...this.sceneState(), cables: forms.map((at) => at(eased)), isMoving: true });
        this.swap_ = requestAnimationFrame(step);

        return;
      }
      this.showFull_();
    };
    const isSame = JSON.stringify(from) === JSON.stringify(this.state_.cables);
    if (isSame) this.el.dataset.cables = 'full';
    // Under the pointer the cable has to be where the part is
    else if (this.isMoving_ || prefersReducedMotion()) this.showFull_();
    else step();
  }

  private showFull_(): void {
    this.el.dataset.cables = 'full';
    // The same things can be clicked as before, so the view only looks at the picture again
    this.stage_.setState(this.sceneState());
  }

  // ─── What can be clicked ───────────────────────────────────────────────

  private parts_(): PickablePart[] {
    const held = this.end_?.isOn ? this.holds_(this.end_) : this.model_.held;
    const targets = held ? this.model_.targets(held) : null;
    const devices = this.model_.things().flatMap((t) => (t.what === 'part' || t.what === 'cable' ? [this.device_(t.id)] : []));
    const jacks = this.state_.jacks.flatMap((j) => (j.pick.startsWith('conn:') ? [this.joint_(j)] : []));
    const plugs = this.state_.cables.flatMap((c) => c.plugs.flatMap((p) => (p.pick.startsWith('conn:') ? [this.joint_(p)] : [])));
    const ports = this.model_
      .connectors()
      .filter((c) => c.connectionId === null)
      .map((c) => this.connector_(c.ref, targets, held));

    const marks = this.state_.marks.map((m) => this.mark_(m.place));

    return [...devices, ...jacks, ...plugs, ...ports, ...marks].map((part) => this.tracked_(part));
  }

  /** Remember which part was used, for the message about it */
  private tracked_(part: PickablePart): PickablePart {
    const { actions } = part;
    if (!actions) return part;

    return {
      ...part,
      actions: () =>
        actions().map((a) => ({
          ...a,
          run: (at) => {
            this.usedAt_ = part.id;
            this.clearRefusal_();
            a.run(at);
          },
        })),
    };
  }

  // ─── The antenna ───────────────────────────────────────────────────────

  /** Where the simulation has an antenna that can be carried; null for any other part */
  private antennaAt_(id: string): AntennaPlace | null {
    return this.placesOf_(id).length > 0 ? (this.ctx_.manager.device(id)?.antenna?.place ?? 'bench') : null;
  }

  /** The dipole on its stand is carried only in missions where its place counts, and has no bracket at the mast */
  private placesOf_(id: string): readonly AntennaPlace[] {
    const model = this.state_.parts.find((p) => p.id === id)?.model;
    if (model?.model === ANTENNA_KIT) return PLACES;

    return model?.dipole && this.ctx_.manager.device(id)?.antenna?.place ? STAND_PLACES : [];
  }

  /** The rods are high on the mast and out of the mast spot's picture, so a click there looks up at them first */
  private mastLook_(): CloseLook {
    const [x, y, z] = this.place_.antenna?.mast.seat ?? [0, 0, 0];

    return { size: 1, dir: [-0.35, -0.35, 1], at: [x, y, z - 0.1] };
  }

  private antennaActions_(id: string, now: AntennaPlace): PartAction[] {
    return [
      { id: 'pick-up', label: this.carry_ === id ? 'Put it back' : 'Pick up', primary: true, run: () => this.carryOn_(this.carry_ === id ? null : id) },
      ...this.placesOf_(id).map((place) => ({
        id: `put:${place}`,
        label: `Put on the ${PLACE_NAMES[place].toLowerCase()}`,
        checked: place === now,
        run: () => this.setDown_(id, place),
      })),
      { id: 'look', label: 'Look closely', run: () => this.lookNear_(id) },
    ];
  }

  private mark_(place: AntennaPlace): PickablePart {
    return {
      id: placePick(place),
      name: PLACE_NAMES[place],
      state: () => 'A place for the antenna',
      actions: () => [{ id: 'set', label: 'Put it here', primary: true, run: () => this.carry_ && this.setDown_(this.carry_, place) }],
      attrs: () => ({ 'data-testid': tid('ham-bench-place', place) }),
    };
  }

  private carryOn_(id: string | null): void {
    this.carry_ = id;
    this.places_?.remove();
    this.places_ = null;
    if (id) {
      this.places_ = h('div', { class: 'ham-bench3d-places', role: 'toolbar', 'aria-label': 'Put the antenna down' });
      const places = this.placesOf_(id);
      for (const place of places) {
        const button = h('button', { type: 'button', 'data-testid': tid('ham-bench-put', place), text: PLACE_NAMES[place] });
        button.addEventListener('click', () => {
          this.usedAt_ = devPick(id);
          this.setDown_(id, place);
        });
        this.places_.append(button);
      }
      const cancel = h('button', { type: 'button', 'data-testid': 'ham-bench-put-cancel', text: 'Cancel' });
      cancel.addEventListener('click', () => this.carryOn_(null));
      this.places_.append(cancel);
      this.el.append(this.places_);
      this.model_.announce(`Antenna picked up. Choose ${places.length > 2 ? 'the bench, the window sill or the mast' : 'the bench or the window sill'}. Escape puts it back.`);
    }
    this.draw_();
  }

  private setDown_(id: string, place: AntennaPlace): void {
    this.carryOn_(null);
    const r = this.model_.use({ type: 'antenna.place', deviceId: id, place });
    if (!r.ok) return;
    if (place !== 'bench') this.model_.pins.delete(id);
    if (r.message) this.model_.announce(r.message);
    this.draw_();
    // The view goes with it, to where all of it is in the picture
    this.lookNear_(id);
  }

  private lookNear_(id: string): void {
    this.near3d_ = id;
    this.view_?.refresh();
    this.view_?.lookAt(devPick(id));
  }

  /** What hangs on a side wall is looked at from the middle of the room over the chair and below the window, all else from the front and above */
  private deviceLook_(id: string, size: Vec3, isCable: boolean): CloseLook {
    const at = this.state_.parts.find((p) => p.id === id)?.at;
    const { eyeRoom } = this.place_;
    const x = at?.[0] ?? 0;
    if (at && eyeRoom && (x < eyeRoom.low[0] || x > eyeRoom.high[0]) && isInRoom(at, eyeRoom))
      return { size: Math.max(...size) * 1.4, dir: [-Math.sign(x), 0.65, 0.1], at: [x, at[1] - 0.43, at[2]] };

    // Near and from above, so that all that is printed on it can be read, and to the left of the panel
    if (at && this.ctx_.manager.device(id)?.kind === 'circuit-board') return { size: Math.max(...size) * 1.2, dir: [0.05, 0.9, 0.45], at: [at[0] + 0.027, at[1], at[2] + 0.012] };

    // Under the bench: from low in front, or the edge of the bench hides the front of it
    if (at && eyeRoom && !isCable && at[1] < 0.6 && at[2] < -0.6) return { size: Math.max(...size) * 1.7, dir: [0.12, 0.2, 0.97] };

    return { size: Math.max(0.16, Math.max(...size) * 1.7), dir: isCable ? [0, 0.8, 0.6] : [0.12, 0.62, 0.78] };
  }

  /** Far enough from the antenna to see it from tip to tip, wherever it stands */
  private antennaLook_(id: string): CloseLook | undefined {
    const part = this.state_.parts.find((p) => p.id === id);
    if (part?.antennaPlace === 'mast') return this.mastLook_();
    if (!part) return undefined;
    const [x, y, z] = part.at;
    const { dipole } = part.model;
    if (!dipole) return this.near3d_ === id ? { size: 0.8, dir: [-0.2, 0.25, 1], at: [x, y + 0.12, z] } : undefined;
    const [a, b] = dipole.elementsM;
    const head = y + dipoleHead(dipole);
    // Upright: from the foot to the upper tip. Level: from tip to tip, with the stand.
    if (dipole.orientation === 'vertical') return { size: Math.max(0.8, (head + a - y) * 1.15), dir: [-0.25, 0.1, 1], at: [x + 0.15, (y + head + a) / 2, z] };

    // The panel covers the right of the picture, so the middle of the look is to the right of the stand.
    const size = Math.max(0.8, (a + b) * 1.15);

    return { size, dir: [-0.1, 0.1, 1], at: [x + size * 0.3, y + 0.3, z] };
  }

  /** Why the room has no place for the antenna as this would leave it; null when it has, or when it did not fit before */
  noRoom(a: HamAction): string | null {
    if (a.type !== 'antenna.adjust' && a.type !== 'antenna.place') return null;
    const now = this.ctx_.manager.device(a.deviceId)?.antenna;
    if (now?.kind !== 'adjustable-dipole') return null;
    const why = (state: typeof now): string | null => {
      const { elementLengthsM: m, orientation, azDeg, place } = state;

      return place === 'mast' ? null : this.space_.noRoomFor({ elementsM: [m[0], m[1]], orientation, azDeg }, place ?? 'bench');
    };
    const next =
      a.type === 'antenna.place'
        ? { ...now, place: a.place }
        : { ...now, elementLengthsM: a.elementLengthsM ?? now.elementLengthsM, orientation: a.orientation ?? now.orientation, azDeg: a.azDeg ?? now.azDeg };

    return why(now) === null ? why(next) : null;
  }

  private controlsOf_(id: string): HTMLElement {
    const controls = this.dipoles_.get(id) ?? new DipoleControls(this.ctx_, id);
    this.dipoles_.set(id, controls);
    controls.sync();

    return controls.el;
  }

  // ─── Refusals ──────────────────────────────────────────────────────────

  /** The panel's context, with every refusal also shown at the part that was used */
  private telling_(ctx: PanelContext): PanelContext {
    return {
      get manager() {
        return ctx.manager;
      },
      get journal() {
        return ctx.journal;
      },
      putDown: () => ctx.putDown?.(),
      act: (a: HamAction): HamActionResult => {
        const r = ctx.act(a);
        if (!r.ok && r.message) this.refused_(r.message);

        return r;
      },
      feedback: (msg, kind, opts) => {
        ctx.feedback(msg, kind, opts);
        if (kind === 'warning' || kind === 'danger') this.refused_(msg);
      },
    };
  }

  private refused_(message: string): void {
    this.clearRefusal_();
    const bubble = h('div', { class: 'ham-bench3d-refusal', role: 'alert', 'data-testid': 'ham-bench-refusal', text: message });
    this.refusal3d_ = bubble;
    this.el.append(bubble);
    // The part may be drawn again by the same action, so it is found after that
    requestAnimationFrame(() => this.placeRefusal_(bubble));
    this.refusalTimer_ = setTimeout(() => this.clearRefusal_(), REFUSAL_MS);
  }

  private placeRefusal_(bubble: HTMLElement): void {
    const at = this.usedAt_ ? this.el.querySelector(`.pv-part[data-sel="${CSS.escape(this.usedAt_)}"]`)?.getBoundingClientRect() : undefined;
    if (!at) return;
    const box = this.el.getBoundingClientRect();
    const half = bubble.offsetWidth / 2;
    // Beside the open panel, not over it
    const panel = this.el.querySelector('.pv-panel:not([hidden])')?.getBoundingClientRect();
    const right = panel && at.x < panel.x ? panel.x - box.x : box.width;
    const x = Math.min(right - half - 8, Math.max(half + 8, at.x + at.width / 2 - box.x));
    const y = Math.max(bubble.offsetHeight + 8, at.y - box.y - 8);
    bubble.style.left = `${x}px`;
    bubble.style.top = `${y}px`;
    bubble.classList.add('is-at-part');
  }

  private clearRefusal_(): void {
    if (this.refusalTimer_) clearTimeout(this.refusalTimer_);
    this.refusalTimer_ = null;
    this.refusal3d_?.remove();
    this.refusal3d_ = null;
  }

  private actionsOf_(actions: readonly BenchAction[]): PartAction[] {
    return actions
      .filter((a) => a.id !== 'inspect')
      .map((a) => ({
        id: a.id,
        label: a.label,
        // A click on a tight connector must not pull it out
        named: a.id === 'disconnect',
        primary: a.id === 'seat' || a.id === `program:${SDR_PROGRAM}`,
        run: () => void a.run(),
      }));
  }

  private device_(id: string): PickablePart {
    const { model_: model } = this;
    const isCable = model.thing(id)?.what === 'cable';
    const isLaptop = model.thing(id)?.kind === 'laptop';
    const size = this.state_.parts.find((p) => p.id === id)?.model.size ?? [0.2, 0.1, 0.2];
    const antenna = this.antennaAt_(id);
    const isDipole = this.state_.parts.find((p) => p.id === id)?.model.dipole != null;
    const look = isLaptop ? undefined : isDipole || antenna ? this.antennaLook_(id) : this.deviceLook_(id, size, isCable);

    return {
      id: devPick(id),
      name: model.thing(id)?.name ?? id,
      state: () => {
        const t = model.thing(id);

        const now = this.antennaAt_(id);

        return [t?.state, t?.tag, now && WHERE[now], t?.clue].filter(Boolean).join('. ');
      },
      actions: () => [
        ...(antenna ? this.antennaActions_(id, this.antennaAt_(id) ?? antenna) : []),
        ...this.actionsOf_(model.thing(id)?.actions ?? []).map((a) => (antenna ? { ...a, primary: false } : a)),
        ...this.swaps_(id),
        ...model.jobs(id).flatMap((job) =>
          job.options.map((option) => ({
            id: `job:${job.fieldId}:${option}`,
            label: `${job.part}: ${option}`,
            checked: job.chosen === option,
            // The laptop has no close look, so its menu is the only way to them
            more: !isLaptop,
            named: true,
            run: () => model.tagJob(job, option),
          }))
        ),
      ],
      // A click on the laptop starts its program, one on the antenna kit picks it up; the rest is in the menu. The arms of a
      // dipole are above the picture of the bench, so a click there steps back to see all of it, with its actions beside it
      closeup: look && { ...look, room: this.place_.eyeRoom },
      controls: isDipole && !this.ctx_.manager.config.outside3d?.includes(id) ? this.controlsOf_(id) : undefined,
      attrs: () => ({ 'data-testid': tid('ham-bench-dev', id), 'data-dev': id, 'data-kind': model.thing(id)?.kind ?? '' }),
    };
  }

  /** What is on the shelf to take the place of this part */
  private swaps_(id: string): PartAction[] {
    const { model_: model } = this;
    const old = this.ctx_.manager.device(id);
    if (!old) return [];

    return this.ctx_.manager
      .devices()
      .filter((d) => d.spare && !d.removed && d.kind === old.kind)
      .map((d) => ({ id: `install:${d.id}`, label: `Swap in: ${d.label}`, run: () => void model.use({ type: 'install', spareId: d.id, replaces: id }) }));
  }

  private joint_({ pick }: Pick<PlacedJack, 'pick'>): PickablePart {
    const id = pick.slice('conn:'.length);
    const link = (): ReturnType<BenchModel['links']>[number] | undefined => this.model_.links().find((l) => l.id === id);

    const name = link();

    return {
      id: pick,
      name: name ? `${this.model_.connectorLabel(name.a)} to ${this.model_.connectorLabel(name.b)}` : 'Connection',
      state: () => {
        const l = link();

        return l?.clue || l?.state || '';
      },
      actions: () => this.actionsOf_(link()?.actions ?? []),
      closeup: { size: 0.11, dir: [0.2, 0.62, 0.76] },
      attrs: () => ({ 'data-testid': tid('ham-bench-conn', id), 'data-conn': id, ...(link()?.looseKnown ? { 'data-loose': '' } : {}) }),
    };
  }

  private connector_(ref: PortRef, targets: ReadonlyMap<string, BenchTarget> | null, held: HeldPlug | null): PickablePart {
    const isHeld = held !== null && held.plug.deviceId === ref.deviceId && held.plug.portId === ref.portId;
    const port = this.model_.portDef(ref);
    const label = isHeld ? 'Put it down' : held ? 'Plug in here' : 'Pick up';

    return {
      id: portPick(ref),
      name: this.model_.connectorLabel(ref),
      state: () => [port ? connectorName(port) : '', isHeld ? 'in your hand' : ''].filter(Boolean).join(', '),
      actions: () => [{ id: 'use', label, primary: true, run: () => this.click_(ref) }],
      attrs: () => ({
        'data-testid': tid('ham-port', ref.deviceId, ref.portId),
        ...(isHeld ? { 'data-held': '' } : targets ? { 'data-fit': targets.get(portKey(ref.deviceId, ref.portId))?.plan.ok ? 'yes' : 'no' } : {}),
      }),
    };
  }

  // ─── Actions ───────────────────────────────────────────────────────────

  private click_(ref: PortRef): void {
    const { held } = this.model_;
    const isSame = held && held.plug.deviceId === ref.deviceId && held.plug.portId === ref.portId;
    const no = held && !isSame ? this.refusal_(held.plug, ref) : null;
    if (no) {
      // The plug stays in the hand: the next try is one click
      this.ctx_.feedback(no, 'warning');
      this.model_.announce(no);

      return;
    }
    this.model_.clickConnector(ref);
    if (!held) this.hintMate_();
    const made = held && !isSame ? this.ctx_.manager.connectionAt(ref.deviceId, ref.portId) : undefined;
    this.view_?.focusOn(made ? connPick(made.id) : portPick(ref));
  }

  /** A part whose only places are ones it plugs straight into: say which of the two to move */
  private hintMate_(): void {
    const { held } = this.model_;
    if (!held) return;
    const targets = [...this.model_.targets(held, true).values()];
    const mate = targets.find((t) => t.mate);
    if (!mate || !('reason' in mate.plan) || targets.some((t) => t.plan.ok && !t.home)) return;
    this.ctx_.feedback(mate.plan.reason, 'info');
    this.model_.announce(mate.plan.reason);
  }

  /** Why a plug does not go in, naming both connectors; null when it does */
  private refusal_(plug: PortRef, into: PortRef, held = this.model_.held): string | null {
    const { model_: model } = this;
    const target = held ? model.targets(held).get(portKey(into.deviceId, into.portId)) : undefined;
    if (!held || target?.plan.ok) return null;
    const [a, b] = [model.portDef(plug), model.portDef(into)];
    if (!a || !b) return null;
    if (plug.deviceId === into.deviceId) return `Both connectors are on the ${model.thing(plug.deviceId)?.name}. Choose a connector on another part.`;
    const [from, to] = [connectorName(a), connectorName(b)];
    const why =
      a.family !== b.family
        ? a.role === 'rf' && b.role === 'rf'
          ? 'An adapter is needed.'
          : 'They are different kinds of connector.'
        : a.gender === b.gender
          ? 'One end must be a plug and the other a jack.'
          : target?.plan.ok === false
            ? target.plan.reason
            : '';

    return `The ${from} of the ${model.thing(plug.deviceId)?.name} does not fit the ${to} of the ${model.thing(into.deviceId)?.name}. ${why}`.trim();
  }

  /** A close look finds out what is wrong, as it does on the drawn bench */
  private lookedAt_(pick: string): void {
    this.onLook?.();
    const id = pick.slice(pick.indexOf(':') + 1);
    if (this.model_.run(id, 'inspect') === null) this.draw_();
  }

  // ─── Dragging ──────────────────────────────────────────────────────────

  private pointAt_(ev: PointerEvent, height: number): Point | null {
    const pose = this.stage_.pose();
    const box = this.el.getBoundingClientRect();

    return pose && onPlane(pose, box.width / box.height, [(ev.clientX - box.x) / box.width, (ev.clientY - box.y) / box.height], height);
  }

  private readonly onDown_ = (ev: PointerEvent): void => {
    // Another finger while something is carried: it neither takes over nor turns the picture
    if (this.drag_?.isOn || this.end_?.isOn) {
      ev.stopPropagation();

      return;
    }
    this.skipClick_ = false;
    this.endNudge_();
    const pick = (ev.target as Element).closest?.('.pv-part')?.getAttribute('data-sel') ?? '';
    this.end_ = null;
    if (ev.button !== 0 || this.look_ !== null || this.stage_.isWalking()) return;
    const end = this.model_.held || this.carry_ ? null : this.plugAt_(pick);
    const partOnly = end && !end.coax && this.plugsWhole_(end.plug) ? end.plug.deviceId : null;
    if (end && !partOnly) {
      this.end_ = { ...end, pointer: ev.pointerId, down: [ev.clientX, ev.clientY], isOn: false, targets: null, jacks: null, aim: null };

      return;
    }
    const id = partOnly ?? (pick.startsWith('dev:') ? pick.slice(4) : '');
    const from = this.space_.where(id);
    if (!from) return;
    const height = this.space_.height + 0.01;
    const grab = this.pointAt_(ev, height);
    if (grab)
      this.drag_ = {
        pointer: ev.pointerId,
        id,
        down: [ev.clientX, ev.clientY],
        height,
        grab,
        from,
        pin: this.model_.pins.get(id) ?? null,
        seat: this.model_.seats().get(id) ?? null,
        isOn: false,
      };
  };

  /** The loose cable end or the free connector a pick stands for */
  private plugAt_(pick: string): Pick<EndDrag, 'plug' | 'coax' | 'side'> | null {
    for (const { coaxId, ends } of this.model_.cables()) {
      const end = ends.find((e) => !e.mate && portPick(e.plug) === pick);
      if (end) return { plug: end.plug, coax: coaxId, side: end.side };
    }
    const plug = this.model_.connectors().find((c) => c.connectionId === null && portPick(c.ref) === pick)?.ref;
    if (!plug) return null;
    const isLead = this.model_.thing(plug.deviceId)?.kind === 'usb-cable';

    return { plug, coax: isLead ? plug.deviceId : null, side: isLead ? (plug.portId === 'a' ? 'a' : 'b') : null };
  }

  /** The part itself goes into the other one, with no cable between them: a drag at its connector moves the part */
  private plugsWhole_(ref: PortRef): boolean {
    const held = this.model_.hold(ref);
    if (!held || this.space_.hasLead(ref) || !this.space_.where(ref.deviceId)) return false;
    const targets = [...this.model_.targets(held, true).values()];
    const area = (id: string): number => {
      const [w, , d] = this.state_.parts.find((p) => p.id === id)?.model.size ?? [0, 0, 0];

      return w * d;
    };

    return !targets.some((t) => t.plan.ok) && targets.some((t) => t.mate && area(t.ref.deviceId) > area(ref.deviceId));
  }

  /** The plug that a drag holds, as the model sees it; null when it is gone */
  private holds_({ coax, side, plug }: EndDrag): HeldPlug | null {
    return coax && side && this.model_.cable(coax) ? this.model_.holdEnd(coax, side) : this.model_.hold(plug);
  }

  private moveEnd_(ev: PointerEvent, end: EndDrag): void {
    ev.stopPropagation();
    if (!end.isOn) {
      if (Math.hypot(ev.clientX - end.down[0], ev.clientY - end.down[1]) < DRAG_START) return;
      const held = this.holds_(end);
      if (!held) return;
      end.isOn = true;
      end.targets = this.model_.targets(held);
      this.skipClick_ = true;
      this.clearRefusal_();
      this.el.setPointerCapture(ev.pointerId);
      this.el.classList.add('is-moving-part', 'is-pulling');
      // The connectors it fits are marked
      this.view_?.refresh();
    }
    const at = this.inAir_(ev);
    if (!at) return;
    const aim = this.aimAt_(ev, end);
    this.pulled_ = { plug: end.plug, at, into: aim && !aim.no ? aim.ref : null };
    this.showAim_(ev, aim);
    this.draw_();
  }

  /** Where a plug in the hand is: under the pointer, a little above the bench, and never behind its back edge */
  private inAir_(ev: PointerEvent): Vec3 | null {
    const pose = this.stage_.pose();
    if (!pose) return null;
    const { from } = pose;
    const box = this.el.getBoundingClientRect();
    const dir = rayAt(pose, box.width / box.height, [(ev.clientX - box.x) / box.width, (ev.clientY - box.y) / box.height]);
    const ways = [dir[1] < -0.02 ? (this.space_.height + IN_HAND - from[1]) / dir[1] : 0, dir[2] < -0.02 ? (this.space_.back - from[2]) / dir[2] : 0].filter((t) => t > 0);
    if (ways.length === 0) return null;
    const t = Math.min(...ways);

    return [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t];
  }

  /** The connector under the pointer, and why the plug does not go in there */
  private aimAt_(ev: PointerEvent, end: EndDrag): Aim | null {
    end.jacks ??= this.model_.connectors().flatMap(({ ref }) => {
      const jack = portPick(ref) === portPick(end.plug) ? undefined : this.space_.jackOf(ref);

      return jack ? [{ ref, at: jack.at }] : [];
    });
    const near = end.jacks.flatMap(({ ref, at: [x, y, z] }) => {
      const at = this.pointAt_(ev, y);

      return at ? [{ ref, away: Math.hypot(at.x - x, at.y - z) }] : [];
    });
    const [best] = near.sort((a, b) => a.away - b.away);
    if (!best || best.away >= SNAP) return null;
    const key = portKey(best.ref.deviceId, best.ref.portId);
    if (end.aim?.key !== key) {
      const held = this.holds_(end);
      const target = end.targets?.get(key);
      const connId = this.ctx_.manager.connectionAt(best.ref.deviceId, best.ref.portId)?.id;
      const no = held ? this.refusal_(held.plug, best.ref, held) : null;
      end.aim = { key, ref: best.ref, no, pick: connId ? connPick(connId) : portPick(best.ref), offer: (target && this.model_.offerText(target)) || 'Let go to plug it in.' };
    }

    return end.aim;
  }

  /** The connector under the pointer lights up, with the answer beside the pointer; nothing in the air */
  private showAim_(ev: PointerEvent | null, aim: Aim | null): void {
    for (const el of this.el.querySelectorAll('.pv-part[data-aim]')) el.removeAttribute('data-aim');
    if (!ev || !aim) {
      this.aim3d_?.remove();
      this.aim3d_ = null;

      return;
    }
    this.el.querySelector(`.pv-part[data-sel="${CSS.escape(aim.pick)}"]`)?.setAttribute('data-aim', aim.no ? 'no' : 'yes');
    if (!this.aim3d_) this.el.append((this.aim3d_ = h('div', { class: 'ham-bench3d-aim', 'aria-hidden': 'true', 'data-testid': 'ham-bench-aim' })));
    const box = this.el.getBoundingClientRect();
    this.aim3d_.textContent = aim.no ?? aim.offer;
    this.aim3d_.classList.toggle('is-no', aim.no !== null);
    this.aim3d_.style.left = `clamp(9rem, ${ev.clientX - box.x}px, calc(100% - 9rem))`;
    this.aim3d_.style.top = `${Math.max(90, ev.clientY - box.y)}px`;
  }

  /** The hand is empty again */
  private letGo_(): void {
    this.pulled_ = null;
    this.showAim_(null, null);
    this.el.classList.remove('is-moving-part', 'is-pulling');
  }

  /**
   * Let go: into the connector under the pointer when it goes there, as a click there would. Else the end of a cable lies
   * where it was left, and a new cable is gone.
   */
  private dropEnd_(ev: PointerEvent, end: EndDrag): void {
    // The bench may have changed since the last move
    end.aim = end.jacks = null;
    const aim = this.aimAt_(ev, end);
    this.letGo_();
    const held = this.holds_(end);
    if (held && aim && !aim.no) {
      if (end.coax && end.side && held.coaxId) this.model_.pickUpEnd(end.coax, end.side);
      else this.model_.clickConnector(end.plug);
      this.usedAt_ = aim.pick;
      this.click_(aim.ref);
    } else if (held) {
      const at = this.pointAt_(ev, this.space_.height + 0.01);
      if (end.coax && end.side) this.model_.leaveLoose({ ...held, coaxId: end.coax, side: end.side }, at && this.space_.clamp(at));
      if (aim?.no) {
        this.usedAt_ = aim.pick;
        this.ctx_.feedback(aim.no, 'warning');
        this.model_.announce(aim.no);
      }
    }
    this.draw_();
  }

  private readonly onMove_ = (ev: PointerEvent): void => {
    const carried = this.end_ ?? this.drag_;
    if (carried && carried.pointer !== ev.pointerId) {
      if (carried.isOn) ev.stopPropagation();

      return;
    }
    if (this.end_) {
      this.moveEnd_(ev, this.end_);

      return;
    }
    const d = this.drag_;
    if (!d) return;
    // The picture does not turn while a part is held
    ev.stopPropagation();
    const at = this.pointAt_(ev, d.height);
    if (!at || (!d.isOn && Math.hypot(ev.clientX - d.down[0], ev.clientY - d.down[1]) < DRAG_START)) return;
    const pull = { x: at.x - d.grab.x, y: at.y - d.grab.y };
    if (!d.isOn) {
      this.skipClick_ = true;
      if (d.seat && Math.hypot(pull.x, pull.y) < PULL_FREE) return;
      d.isOn = true;
      this.el.setPointerCapture(ev.pointerId);
      this.el.classList.add('is-moving-part');
      if (d.seat) this.model_.unseat = d.seat.connId;
    }
    this.model_.move(d.id, { x: d.from.x + pull.x, y: d.from.y + pull.y });
    this.draw_();
  };

  /**
   * A press is not captured until it becomes a drag (a capture would take the click from the part), so a move or a
   * release over something that opened above the bench never reaches the bench by itself
   */
  private readonly onOutside_ = (ev: PointerEvent): void => {
    if (!(this.drag_ || this.end_) || this.el.contains(ev.target as Node)) return;
    if (ev.type === 'pointermove') this.onMove_(ev);
    else if (ev.type === 'pointerup') this.onUp_(ev);
    else this.onCancel_(ev);
  };

  /** The system took the pointer away: what was carried goes back, and nothing is recorded */
  private readonly onCancel_ = (ev: PointerEvent): void => {
    // Touch capture moving from the part to the bench is no loss
    if (ev.type === 'lostpointercapture' && ev.target !== this.el) return;
    if ((this.end_ ?? this.drag_)?.pointer === ev.pointerId) this.abortDrag_();
  };

  private abortDrag_(): void {
    const [end, d] = [this.end_, this.drag_];
    this.end_ = null;
    this.drag_ = null;
    if (!end?.isOn && !d?.isOn) return;
    this.letGo_();
    if (d?.isOn) {
      this.model_.unseat = null;
      if (d.pin) this.model_.pins.set(d.id, d.pin);
      else this.model_.pins.delete(d.id);
    }
    this.draw_();
  }

  private readonly onUp_ = (ev: PointerEvent): void => {
    const carried = this.end_ ?? this.drag_;
    if (carried && carried.pointer !== ev.pointerId) return;
    const end = this.end_;
    this.end_ = null;
    if (end?.isOn) this.dropEnd_(ev, end);
    const d = this.drag_;
    this.drag_ = null;
    if (!d?.isOn) return;
    this.el.classList.remove('is-moving-part');
    const mate = this.near_(d);
    this.model_.unseat = null;
    this.model_.dropPart({ id: d.id, from: d.pin, seat: d.seat, pulled: d.seat !== null, mate });
    this.draw_();
  };

  /** The connector the part was let go at */
  private near_(d: Drag): { own: PortRef; target: PortRef } | null {
    const found = this.model_.matesFor(d.id, d.seat).flatMap((m) => {
      const [own, target] = [this.space_.jackOf(m.own), this.space_.jackOf(m.target)];

      return own && target ? [{ m, away: Math.hypot(own.at[0] - target.at[0], own.at[2] - target.at[2]) }] : [];
    });
    const [best] = found.sort((a, b) => a.away - b.away);

    return best && best.away < SNAP ? best.m : null;
  }

  /** The nearest place where a part does not stand in another one */
  private settle_(id: string, at: Point): Point {
    const size = (p: { model: { size: Vec3 } }): number => Math.max(p.model.size[0], p.model.size[2]) / 2;
    const own = this.state_.parts.find((p) => p.id === id);
    if (!own) return at;
    const others = this.state_.parts.filter((p) => p.id !== id && !this.model_.seats().has(p.id));
    const isReceiver = this.model_.thing(id)?.kind === 'sdr';
    const isFree = (p: Point): boolean =>
      (!isReceiver || this.space_.isClear(id, p, this.model_.seats())) &&
      others.every((o) => Math.hypot(o.at[0] - p.x, o.at[2] - p.y) > (size(own) + size(o)) * 0.85) &&
      this.space_.hasCableRoom(id, p, (x) => (this.model_.seats().has(x) ? undefined : this.model_.thing(x)?.kind));
    for (let r = 0; r < 0.5; r += 0.03) {
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        const p = this.space_.clamp({ x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r });
        if (isFree(p)) return p;
      }
    }

    return at;
  }

  /** Where a receiver that came off has to go, null when it lies clear of everything */
  private rest_(id: string): Point | null {
    const at = this.model_.thing(id)?.kind === 'sdr' ? this.space_.where(id) : null;

    return !at || this.space_.isClear(id, at, this.model_.seats()) ? null : this.settle_(id, at);
  }

  private readonly onClick_ = (ev: MouseEvent): void => {
    if (!this.skipClick_) return;
    this.skipClick_ = false;
    ev.stopPropagation();
    ev.preventDefault();
  };

  // ─── Keyboard ──────────────────────────────────────────────────────────

  /** Arrow keys slide the part that has the keyboard along the bench */
  private readonly onArrow_ = (ev: KeyboardEvent): void => {
    const step = ARROWS[ev.key];
    const pick = (ev.target as Element).getAttribute?.('data-sel') ?? '';
    const id = pick.startsWith('dev:') ? pick.slice(4) : '';
    const from = this.space_.where(id);
    if (!step || !from || this.look_ !== null || this.model_.seats().has(id)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (this.nudge_?.id !== id) this.endNudge_();
    this.nudge_ ??= { id, from: this.model_.pins.get(id) ?? null };
    const times = ev.shiftKey ? NUDGE_BIG_TIMES : 1;
    this.model_.move(id, { x: from.x + step[0] * times, y: from.y + step[1] * times });
    this.draw_();
  };

  private readonly onArrowUp_ = (ev: KeyboardEvent): void => {
    if (ARROWS[ev.key]) this.endNudge_();
  };

  /** A keyboard move ends as a drag does: the part settles, and the whole move is one undo step */
  private readonly endNudge_ = (): void => {
    const moved = this.nudge_;
    this.nudge_ = null;
    if (!moved) return;
    this.model_.dropPart({ ...moved, seat: null, pulled: false, mate: null });
    this.draw_();
  };

  /** Delete, U, Ctrl+Z and A, as the action texts name them: the same results as the buttons */
  private readonly onKey_ = (ev: KeyboardEvent): void => {
    const isMod = ev.ctrlKey || ev.metaKey;
    const name = ev.key.toLowerCase();
    const isOurs = isMod ? name === 'z' && !ev.shiftKey : ['delete', 'backspace', 'u', 'a'].includes(name);
    if (!isOurs || ev.altKey || ev.repeat || ev.defaultPrevented || this.drag_?.isOn || this.end_?.isOn) return;
    if (this.el.getClientRects().length === 0 || document.querySelector('dialog[open], .pp-menu')) return;
    const at = ev.target instanceof Element ? ev.target : document.body;
    if ((at !== document.body && !this.el.contains(at)) || at.closest('input, select, textarea, [contenteditable="true"]')) return;
    this.endNudge_();
    const k = { key: ev.key, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey };
    const focus = focusOf(at.closest('.pv-part')?.getAttribute('data-sel') ?? '');
    if (!((focus && !isMod && this.model_.handleKey(k, focus)) || this.model_.handleGlobalKey(k, focus !== null))) return;
    ev.preventDefault();
    ev.stopPropagation();
  };

  /** Escape goes one step back: put the plug down, close a window over the bench, then leave the close look */
  private readonly onEscape_ = (ev: KeyboardEvent): void => {
    const isAway = this.spot_ !== this.place_.spot;
    if (ev.key !== 'Escape' || ev.defaultPrevented || !(this.busy || isAway) || document.querySelector('dialog[open], .pp-menu')) return;
    const at = ev.target instanceof Element ? ev.target : document.body;
    if ((at !== document.body && !this.el.contains(at)) || this.el.getClientRects().length === 0) return;
    if (this.isMoving_) {
      ev.preventDefault();
      ev.stopPropagation();
      this.abortDrag_();

      return;
    }
    // A window over the bench closes itself with this press, before the view steps back. A docked checklist covers nothing.
    const isWindowOpen = [...document.querySelectorAll('.draggable-box:not(.is-docked-left)')].some((box) => box.getClientRects().length > 0);
    if (!this.carry_ && !this.model_.held && isWindowOpen) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (this.carry_) this.carryOn_(null);
    else if (this.model_.held) this.model_.putDown();
    else if (this.look_ !== null) this.view_?.back();
    else this.view_?.goTo(this.place_.spot);
  };
}
