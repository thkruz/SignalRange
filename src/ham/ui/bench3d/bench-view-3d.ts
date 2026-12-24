/**
 * @file bench-view-3d - The bench in 3D: click, drag and close looks, all through the bench model
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import type { PortRef } from '@app/ham/station/station-physical';
import { h, tid } from '@app/ham/ui/ui-kit';
import type { Pose } from '@app/site3d/interaction/camera';
import type { PartAction, PickablePart } from '@app/site3d/interaction/place';
import { PlaceView } from '@app/site3d/interaction/place-view';
import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';
import type { SeatLink } from '../bench/bench-layout';
import { type BenchAction, type BenchEvent, BenchModel, type BenchTarget, type Point, portKey, SDR_PROGRAM } from '../bench/bench-model';
import type { BenchSelection } from '../bench/bench-scene';
import { connectorName } from '../bench/bench-wiring';
import type { PanelContext } from '../station-panel';
import { readBench } from './bench-input';
import { BenchSpace, type BenchState, connPick, devPick, type PlacedJack, portPick } from './bench-layout-3d';
import type { BenchView3dState } from './bench-scene-3d';
import { Bench3dStage } from './bench-stage-3d';
import type { BenchPlace } from './places';

/** Travel of the pointer before a press on a part is a drag, pixels */
const DRAG_START = 6;
/** A plugged-in part comes off after this pull, meters */
const PULL_FREE = 0.04;
/** A connector this close to one it fits goes in when let go, meters */
const SNAP = 0.035;
const NUDGE = 0.01;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-NUDGE, 0], ArrowRight: [NUDGE, 0], ArrowUp: [0, -NUDGE], ArrowDown: [0, NUDGE] };

interface Drag {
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

/** Where a pointer at 0..1 of the picture meets a level plane; null when it does not */
export function onPlane(pose: Pose, aspect: number, [u, v]: readonly [number, number], height: number): Point | null {
  const [cy, sy, cp, sp] = [Math.cos(pose.yaw), Math.sin(pose.yaw), Math.cos(pose.pitch), Math.sin(pose.pitch)];
  const k = Math.tan((pose.fov * Math.PI) / 360);
  const [x, y] = [(u * 2 - 1) * k * aspect, (1 - v * 2) * k];
  const dir: Vec3 = [cy * x + sy * sp * y - sy * cp, cp * y + sp, -sy * x + cy * sp * y - cy * cp];
  if (dir[1] > -0.02) return null;
  const t = (height - pose.from[1]) / dir[1];

  return { x: pose.from[0] + dir[0] * t, y: pose.from[2] + dir[2] * t };
}

export class BenchView3d {
  readonly el: HTMLElement;
  private readonly model_: BenchModel;
  private readonly stage_ = Bench3dStage.getInstance();
  private readonly space_: BenchSpace;
  private readonly live_: HTMLElement;
  private view_: PlaceView | null = null;
  private state_: BenchState;
  private sig_ = '';
  private drag_: Drag | null = null;
  private look_: string | null = null;
  /** The click after a drag is not a click */
  private skipClick_ = false;

  constructor(
    private readonly ctx_: PanelContext,
    private readonly place_: BenchPlace
  ) {
    this.model_ = new BenchModel(ctx_, { clamp: (_id, to) => this.space_.clamp(to), settle: (id, at) => this.settle_(id, at) });
    this.model_.sync();
    const input = readBench(this.model_, ctx_.manager);
    this.space_ = new BenchSpace(place_, BenchSpace.takenBy(place_, input.parts));
    this.state_ = this.space_.layOut(input);
    this.live_ = h('div', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'data-testid': 'ham-bench-live' });
    this.el = h('div', { class: 'ham-bench ham-bench3d', id: 'ham-bench-scene', 'data-testid': 'ham-bench-scene', 'data-bench': '3d' });
    this.model_.on((e) => this.onModel_(e));
    this.el.addEventListener('pointerdown', this.onDown_, true);
    this.el.addEventListener('pointermove', this.onMove_, true);
    this.el.addEventListener('pointerup', this.onUp_, true);
    this.el.addEventListener('pointercancel', this.onUp_, true);
    this.el.addEventListener('click', this.onClick_, true);
    this.el.addEventListener('keydown', this.onArrow_, true);
    document.addEventListener('keydown', this.onEscape_, true);
  }

  /** What the scene is made from; the stage loads with it */
  sceneState(): BenchView3dState {
    return { ...this.state_, place: this.place_, scenery: this.space_.scenery(), isMoving: this.drag_?.isOn === true };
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
        onMove: ({ look }) => {
          if (look === this.look_) return;
          this.look_ = look;
          if (look !== null) this.lookedAt_(look);
        },
      }
    );
  }

  private spots_(): readonly Spot[] {
    const spots = [...this.place_.spots, ...this.place_.layout.spots].filter((s) => s.room === this.place_.room);

    // The model decides what a click does; a part never sends the player to another spot
    return spots.map((s) => ({ ...s, part: undefined }));
  }

  get selection(): BenchSelection {
    return null;
  }

  get busy(): boolean {
    return this.model_.held !== null || this.drag_?.isOn === true || this.look_ !== null;
  }

  get undoDepth(): number {
    return this.model_.undoDepth;
  }

  undo(): void {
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
  }

  dispose(): void {
    document.removeEventListener('keydown', this.onEscape_, true);
    this.view_?.dispose();
    this.view_ = null;
    this.el.remove();
  }

  private onModel_(e: BenchEvent): void {
    if (e.type === 'changed' || e.type === 'station') {
      this.draw_();
    } else if (e.type === 'said') {
      this.live_.textContent = e.text;
    } else if (e.type === 'open') {
      if (e.id === SDR_PROGRAM) EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'sdr-console' });
      // The instruments open from their 2D close-up, which a mission with a 3D bench does not have yet
    } else if (e.type === 'focus' && e.focus.at === 'device') {
      this.view_?.focusOn(devPick(e.focus.id));
    }
  }

  private draw_(): void {
    // The model tells about a change while it is still being made here
    if (!this.space_) return;
    const input = readBench(this.model_, this.ctx_.manager);
    const isMoving = this.drag_?.isOn === true;
    const sig = JSON.stringify([input.parts.map((p) => [p.id, p.label, p.isOn]), [...input.seats], [...input.pins], [...input.loose], input.cables, input.links, isMoving]);
    if (sig !== this.sig_) {
      this.sig_ = sig;
      this.state_ = this.space_.layOut(input);
      this.el.dataset.routeMs = this.space_.routeMs.toFixed(2);
      this.stage_.setState(this.sceneState());
    }
    if (!isMoving) this.view_?.refresh();
  }

  // ─── What can be clicked ───────────────────────────────────────────────

  private parts_(): PickablePart[] {
    const { held } = this.model_;
    const targets = held ? this.model_.targets(held) : null;
    const devices = this.model_.things().flatMap((t) => (t.what === 'part' || t.what === 'cable' ? [this.device_(t.id)] : []));
    const jacks = this.state_.jacks.flatMap((j) => (j.pick.startsWith('conn:') ? [this.joint_(j)] : []));
    const plugs = this.state_.cables.flatMap((c) => c.plugs.flatMap((p) => (p.pick.startsWith('conn:') ? [this.joint_(p)] : [])));
    const ports = this.model_
      .connectors()
      .filter((c) => c.connectionId === null)
      .map((c) => this.connector_(c.ref, targets));

    return [...devices, ...jacks, ...plugs, ...ports];
  }

  private actionsOf_(actions: readonly BenchAction[]): PartAction[] {
    return actions
      .filter((a) => a.id !== 'inspect')
      .map((a) => ({ id: a.id, label: a.label, primary: a.id === 'seat' || a.id === `program:${SDR_PROGRAM}`, run: () => void a.run() }));
  }

  private device_(id: string): PickablePart {
    const { model_: model } = this;
    const isCable = model.thing(id)?.what === 'cable';
    const isLaptop = model.thing(id)?.kind === 'laptop';
    const size = this.state_.parts.find((p) => p.id === id)?.model.size ?? [0.2, 0.1, 0.2];

    return {
      id: devPick(id),
      name: model.thing(id)?.name ?? id,
      state: () => {
        const t = model.thing(id);

        return [t?.state, t?.tag, t?.clue].filter(Boolean).join('. ');
      },
      actions: () => [
        ...this.actionsOf_(model.thing(id)?.actions ?? []),
        ...model.jobs(id).flatMap((job) =>
          job.options.map((option) => ({
            id: `job:${job.fieldId}:${option}`,
            label: `${job.part}: ${option}`,
            checked: job.chosen === option,
            more: true,
            run: () => model.tagJob(job, option),
          }))
        ),
      ],
      // A click on the laptop starts its program; its other actions are in its menu
      closeup: isLaptop ? undefined : { size: Math.max(0.16, Math.max(...size) * 1.7), dir: isCable ? [0, 0.8, 0.6] : [0.12, 0.62, 0.78] },
      attrs: () => ({ 'data-testid': tid('ham-bench-dev', id), 'data-dev': id, 'data-kind': model.thing(id)?.kind ?? '' }),
    };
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

  private connector_(ref: PortRef, targets: ReadonlyMap<string, BenchTarget> | null): PickablePart {
    const { held } = this.model_;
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
    const made = held && !isSame ? this.ctx_.manager.connectionAt(ref.deviceId, ref.portId) : undefined;
    this.view_?.focusOn(made ? connPick(made.id) : portPick(ref));
  }

  /** Why a plug does not go in, naming both connectors; null when it does */
  private refusal_(plug: PortRef, into: PortRef): string | null {
    const { model_: model } = this;
    const held = model.held;
    const target = held ? model.targets(held).get(portKey(into.deviceId, into.portId)) : undefined;
    if (!held || target?.plan.ok) return null;
    const [a, b] = [model.portDef(plug), model.portDef(into)];
    if (!a || !b) return null;
    if (plug.deviceId === into.deviceId) return `Both connectors are on the ${model.thing(plug.deviceId)?.name}. Choose a connector on another part.`;
    const [from, to] = [connectorName(a), connectorName(b)];
    const why =
      a.family !== b.family
        ? 'An adapter is needed.'
        : a.gender === b.gender
          ? 'One end must be a plug and the other a jack.'
          : target?.plan.ok === false
            ? target.plan.reason
            : '';

    return `The ${from} of the ${model.thing(plug.deviceId)?.name} does not fit the ${to} of the ${model.thing(into.deviceId)?.name}. ${why}`.trim();
  }

  /** A close look finds out what is wrong, as it does on the drawn bench */
  private lookedAt_(pick: string): void {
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
    this.skipClick_ = false;
    const pick = (ev.target as Element).closest?.('.pv-part')?.getAttribute('data-sel') ?? '';
    const id = pick.startsWith('dev:') ? pick.slice(4) : '';
    const from = this.space_.where(id);
    if (ev.button !== 0 || !from || this.look_ !== null || this.stage_.isWalking()) return;
    const height = this.space_.height + 0.01;
    const grab = this.pointAt_(ev, height);
    if (grab)
      this.drag_ = { id, down: [ev.clientX, ev.clientY], height, grab, from, pin: this.model_.pins.get(id) ?? null, seat: this.model_.seats().get(id) ?? null, isOn: false };
  };

  private readonly onMove_ = (ev: PointerEvent): void => {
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
      if (d.seat) this.model_.unseat = d.id;
    }
    this.model_.move(d.id, { x: d.from.x + pull.x, y: d.from.y + pull.y });
    this.draw_();
    const ms = this.space_.routeMs;
    this.el.dataset.dragMs = Math.max(ms, Number(this.el.dataset.dragMs ?? 0)).toFixed(2);
  };

  private readonly onUp_ = (): void => {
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
    const isFree = (p: Point): boolean => others.every((o) => Math.hypot(o.at[0] - p.x, o.at[2] - p.y) > (size(own) + size(o)) * 0.85);
    for (let r = 0; r < 0.5; r += 0.03) {
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        const p = this.space_.clamp({ x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r });
        if (isFree(p)) return p;
      }
    }

    return at;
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
    this.model_.move(id, { x: from.x + step[0], y: from.y + step[1] });
    this.draw_();
  };

  /** Escape goes one step back: put the plug down, then leave the close look */
  private readonly onEscape_ = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || ev.defaultPrevented || !this.busy || document.querySelector('dialog[open], .pp-menu')) return;
    const at = ev.target instanceof Element ? ev.target : document.body;
    if ((at !== document.body && !this.el.contains(at)) || this.el.getClientRects().length === 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (this.model_.held) this.model_.putDown();
    else this.view_?.back();
  };
}
