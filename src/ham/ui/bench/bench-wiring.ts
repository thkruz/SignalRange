/**
 * @file bench-wiring - Pure rules behind node-style wiring on the bench
 * @description No DOM. What a dragged plug may join (and why not), which connector a drop snaps to,
 * how a built coax is seen as one cable with two ends, its paper-tag text and length stops, free bench
 * spots for new parts, and a bounded undo stack. The scene turns these into drawing and actions.
 */

import type { BenchBuildConfig } from '../../ham-station-config';
import type { PortDef } from '../../ham-types';
import { planAdapter } from '../../rf/adapter-plan';
import { COAX_TYPES, type CoaxTypeId } from '../../rf/feedline';
import { validateConnection } from '../../rf/rf-path';
import { CABLE_END_PORT } from '../../station/station-build';
import type { PortRef } from '../../station/station-physical';

/** A drop within this many scene units of a compatible connector plugs into it */
export const SNAP_RADIUS = 28;
/** Screen pixels a press must travel before it becomes a drag (a shorter press is a click) */
export const DRAG_THRESHOLD_PX = 4;
export const UNDO_DEPTH = 20;
export const LENGTH_STEP_M = 0.5;
const M_PER_FT = 0.3048;

/** One end of a link the player is making: the plug they hold or the connector they aim at */
export interface LinkEnd {
  ref: PortRef;
  port: PortDef;
  /** Something is plugged in here already */
  busy: boolean;
  /** The port is the end of a cable or lead (it plugs in directly; it never gets a new cable of its own) */
  cableEnd: boolean;
  /** For the plug of a cable laid in build mode: where its other end is plugged in (null when loose) */
  builtOther?: PortRef | null;
}

export type LinkPlan =
  | {
      ok: true;
      /** connect: mate the two directly; cable: lay a new coax between them; recable: re-lay a built cable to reach this port */
      via: 'connect' | 'cable' | 'recable';
      /** The target is in use: what is plugged in there comes out first */
      replaces: boolean;
      /** Adapters the new cable needs, by label */
      adapters: string[];
    }
  | { ok: false; reason: string };

/**
 * What happens if `from` is dropped on `to`. Without a build block only a direct mating into a free
 * port is possible (guided missions keep their fixed wiring rules); with one, two device RF ports get a
 * new cable (with adapters) and a busy target is unplugged first.
 */
export function planLink(from: LinkEnd, to: LinkEnd, build?: BenchBuildConfig): LinkPlan {
  if (from.ref.deviceId === to.ref.deviceId) return { ok: false, reason: 'That is the same part.' };
  if (to.busy && !build) return { ok: false, reason: `${to.port.label} already has something plugged in. Unplug it first.` };
  const replaces = to.busy;
  const direct = validateConnection(from.port, to.port);
  if (direct.ok) return { ok: true, via: 'connect', replaces, adapters: [] };
  const directReason = direct.ok === false ? direct.reason : '';
  if (!build) return { ok: false, reason: directReason };
  const mode = build.autoAdapter ?? 'auto';
  const needFor = (p: PortDef): { ok: true; labels: string[] } | { ok: false; reason: string } => {
    const plan = planAdapter(p, CABLE_END_PORT, mode);
    if (plan.ok === false) return { ok: false, reason: plan.reason };

    return { ok: true, labels: plan.adapters.map((a) => a.label) };
  };
  if (from.builtOther !== undefined) {
    // A built cable's plug that does not fit: the cable is laid again from its other end to this connector
    if (!from.builtOther) return { ok: false, reason: directReason };
    if (from.builtOther.deviceId === to.ref.deviceId) return { ok: false, reason: 'A cable cannot loop back to the same part.' };
    const t = needFor(to.port);
    if (t.ok === false) return { ok: false, reason: t.reason };

    return { ok: true, via: 'recable', replaces, adapters: t.labels };
  }
  if (from.cableEnd || to.cableEnd || from.port.role !== 'rf' || to.port.role !== 'rf') return { ok: false, reason: directReason };
  const a = needFor(from.port);
  if (a.ok === false) return { ok: false, reason: a.reason };
  const b = needFor(to.port);
  if (b.ok === false) return { ok: false, reason: b.reason };

  return { ok: true, via: 'cable', replaces, adapters: [...a.labels, ...b.labels] };
}

export interface Spot {
  key: string;
  x: number;
  y: number;
}

/** The target nearest the point, if any is within `radius` */
export function nearestTarget(p: { x: number; y: number }, targets: readonly Spot[], radius = SNAP_RADIUS): Spot | null {
  let best: Spot | null = null;
  let bestD = radius;
  for (const t of targets) {
    const d = Math.hypot(t.x - p.x, t.y - p.y);
    if (d <= bestD) {
      best = t;
      bestD = d;
    }
  }

  return best;
}

/** Targets in the order the keyboard visits them: nearest the held plug first, ties top to bottom */
export function orderTargets(from: { x: number; y: number }, targets: readonly Spot[]): Spot[] {
  return [...targets].sort((p, q) => Math.hypot(p.x - from.x, p.y - from.y) - Math.hypot(q.x - from.x, q.y - from.y) || p.y - q.y || p.x - q.x);
}

/**
 * The spot an arrow key moves focus to: the nearest one whose direction from `from` is within 60 degrees
 * of the arrow, distance weighted against sideways drift.
 */
export function spotInDirection(from: { x: number; y: number }, spots: readonly Spot[], dir: 'left' | 'right' | 'up' | 'down'): Spot | null {
  const [ux, uy] = dir === 'left' ? [-1, 0] : dir === 'right' ? [1, 0] : dir === 'up' ? [0, -1] : [0, 1];
  let best: Spot | null = null;
  let bestScore = Infinity;
  for (const s of spots) {
    const dx = s.x - from.x;
    const dy = s.y - from.y;
    const along = dx * ux + dy * uy;
    if (along <= 0.5) continue;
    const across = Math.abs(dx * uy - dy * ux);
    if (across > along * 1.75) continue;
    const score = along + across * 2;
    if (score < bestScore) {
      best = s;
      bestScore = score;
    }
  }

  return best;
}

/* ---------------- Built cables ---------------- */

export interface BuiltEntry {
  cfg: { id: string; kind: string; label: string };
  partId?: string;
  autoFor?: string;
}

export interface Conn {
  id: string;
  a: PortRef;
  b: PortRef;
}

export interface CableEndView {
  side: 'a' | 'b';
  /** The plug the player holds: the coax end, or the free side of the adapter screwed onto it */
  plug: PortRef;
  adapterId: string | null;
  adapterLabel: string | null;
  /** The device port this end is plugged into (null: loose) */
  mate: PortRef | null;
  connId: string | null;
}

export interface BuiltCableView {
  coaxId: string;
  type: CoaxTypeId;
  lengthM: number;
  ends: [CableEndView, CableEndView];
}

const otherEnd = (c: Conn, deviceId: string, portId: string): PortRef | null =>
  c.a.deviceId === deviceId && c.a.portId === portId ? c.b : c.b.deviceId === deviceId && c.b.portId === portId ? c.a : null;

/** Cables laid in build mode, each with its two ends traced through any adapter made for it */
export function builtCables(
  built: readonly BuiltEntry[],
  conns: readonly Conn[],
  coaxOf: (id: string) => { type: CoaxTypeId; lengthFt: number } | undefined,
  labelOf: (id: string) => string = (id) => id
): BuiltCableView[] {
  const out: BuiltCableView[] = [];
  for (const b of built) {
    if (b.cfg.kind !== 'coax' || b.partId) continue;
    const coax = coaxOf(b.cfg.id);
    if (!coax) continue;
    const mine = new Set(built.filter((x) => x.autoFor === b.cfg.id).map((x) => x.cfg.id));
    const endOf = (side: 'a' | 'b'): CableEndView => {
      const at = conns.find((c) => otherEnd(c, b.cfg.id, side));
      const next = at ? otherEnd(at, b.cfg.id, side) : null;
      if (next && mine.has(next.deviceId)) {
        // The adapter's other side is the plug the player sees
        const plug = { deviceId: next.deviceId, portId: next.portId === 'a' ? 'b' : 'a' };
        const outer = conns.find((c) => otherEnd(c, plug.deviceId, plug.portId));

        return {
          side,
          plug,
          adapterId: next.deviceId,
          adapterLabel: labelOf(next.deviceId),
          mate: outer ? otherEnd(outer, plug.deviceId, plug.portId) : null,
          connId: outer?.id ?? null,
        };
      }

      return { side, plug: { deviceId: b.cfg.id, portId: side }, adapterId: null, adapterLabel: null, mate: next, connId: at?.id ?? null };
    };
    out.push({ coaxId: b.cfg.id, type: coax.type, lengthM: roundLength(coax.lengthFt * M_PER_FT), ends: [endOf('a'), endOf('b')] });
  }

  return out;
}

/** Device ids the scene does not draw as boxes: built cables and the adapters made for them */
export function hiddenBuiltIds(built: readonly BuiltEntry[]): Set<string> {
  const coax = built.filter((b) => b.cfg.kind === 'coax' && !b.partId).map((b) => b.cfg.id);
  const set = new Set(coax);
  for (const b of built) if (b.autoFor && set.has(b.autoFor)) set.add(b.cfg.id);

  return set;
}

/* ---------------- Tag text and lengths ---------------- */

/** Lengths read to 0.1 m (floating point from feet would otherwise show 2.9999 m) */
export const roundLength = (m: number): number => Math.round(m * 10) / 10;

export function formatLength(m: number): string {
  const r = roundLength(m);

  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)} m`;
}

export function coaxLabel(type: CoaxTypeId): string {
  return COAX_TYPES[type]?.label ?? type;
}

/** Paper tag on a built cable: "RG-58, 3 m"; a cable with an unplugged end says so */
export function formatCoaxTag(type: CoaxTypeId, lengthM: number, loose = false): string {
  return loose ? `${coaxLabel(type)}, ${formatLength(lengthM)}, loose end` : `${coaxLabel(type)}, ${formatLength(lengthM)}`;
}

export function coaxTypesOf(build: BenchBuildConfig): CoaxTypeId[] {
  return build.coaxTypes?.length ? [...build.coaxTypes] : ['rg58'];
}

/** Every length the tag can be set to: the preset marks plus 0.5 m steps, inside the limits */
export function lengthStops(build: BenchBuildConfig): number[] {
  const min = build.limits?.minCoaxM ?? LENGTH_STEP_M;
  const max = build.limits?.maxCoaxM ?? 100;
  const stops = new Set<number>([roundLength(min), roundLength(max)]);
  for (let v = Math.ceil(min / LENGTH_STEP_M) * LENGTH_STEP_M; v <= max + 1e-9; v += LENGTH_STEP_M) stops.add(roundLength(v));
  for (const p of build.lengthPresetsM ?? []) if (p >= min && p <= max) stops.add(roundLength(p));

  return [...stops].sort((p, q) => p - q);
}

/** The next stop above (dir 1) or below (dir -1) the current length; stays put at the ends */
export function stepLength(current: number, dir: 1 | -1, build: BenchBuildConfig): number {
  const stops = lengthStops(build);
  const c = roundLength(current);
  if (dir > 0) return stops.find((s) => s > c + 1e-9) ?? stops[stops.length - 1];

  return [...stops].reverse().find((s) => s < c - 1e-9) ?? stops[0];
}

/** The next preset mark above or below (PageUp/PageDown on the tag) */
export function stepPreset(current: number, dir: 1 | -1, build: BenchBuildConfig): number {
  const presets = [...(build.lengthPresetsM ?? [])].sort((p, q) => p - q);
  if (presets.length === 0) return stepLength(current, dir, build);
  const c = roundLength(current);
  if (dir > 0) return presets.find((p) => p > c + 1e-9) ?? presets[presets.length - 1];

  return [...presets].reverse().find((p) => p < c - 1e-9) ?? presets[0];
}

/** Position 0..1 of a length on the tag's ruler (log scale, so 1 m and 3 m are as far apart as 10 m and 30 m) */
export function rulerFraction(lengthM: number, build: BenchBuildConfig): number {
  const stops = lengthStops(build);
  const lo = Math.log(stops[0]);
  const hi = Math.log(stops[stops.length - 1]);

  return hi > lo ? Math.min(1, Math.max(0, (Math.log(lengthM) - lo) / (hi - lo))) : 0;
}

/** The stop nearest a point on the ruler (inverse of rulerFraction) */
export function lengthAtFraction(f: number, build: BenchBuildConfig): number {
  const stops = lengthStops(build);
  const lo = Math.log(stops[0]);
  const hi = Math.log(stops[stops.length - 1]);
  const raw = Math.exp(lo + Math.min(1, Math.max(0, f)) * (hi - lo));
  let best = stops[0];
  for (const s of stops) if (Math.abs(Math.log(s) - Math.log(raw)) < Math.abs(Math.log(best) - Math.log(raw))) best = s;

  return best;
}

/* ---------------- Placement ---------------- */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (p: Rect, q: Rect, gap: number): boolean => p.x < q.x + q.w + gap && q.x < p.x + p.w + gap && p.y < q.y + q.h + gap && q.y < p.y + p.h + gap;

/** Keep a box inside the bench area */
export function clampToArea(r: Rect, area: Rect): { x: number; y: number } {
  return { x: Math.min(area.x + area.w - r.w, Math.max(area.x, r.x)), y: Math.min(area.y + area.h - r.h, Math.max(area.y, r.y)) };
}

/**
 * A free spot for a new part of size w x h: the first place on a coarse grid (left to right, bottom rows
 * first, so new parts gather above the drawer) that clears every existing box by `gap`.
 */
export function findFreeSpot(boxes: readonly Rect[], w: number, h: number, area: Rect, gap = 24): { x: number; y: number } {
  const step = 20;
  for (let y = area.y + area.h - h; y >= area.y; y -= step) {
    for (let x = area.x; x <= area.x + area.w - w; x += step) {
      const r = { x, y, w, h };
      if (!boxes.some((b) => overlaps(r, b, gap))) return { x, y };
    }
  }

  return { x: area.x, y: area.y };
}

/* ---------------- Undo ---------------- */

/** Last-in first-out with a fixed depth: the oldest entry drops off */
export class UndoStack<T> {
  private readonly items_: T[] = [];

  constructor(readonly depth = UNDO_DEPTH) {}

  push(item: T): void {
    this.items_.push(item);
    if (this.items_.length > this.depth) this.items_.shift();
  }

  pop(): T | undefined {
    return this.items_.pop();
  }

  peek(): T | undefined {
    return this.items_[this.items_.length - 1];
  }

  clear(): void {
    this.items_.length = 0;
  }

  get size(): number {
    return this.items_.length;
  }
}

/** A port ref through the id changes that undo makes (a part removed and added again gets a new id) */
export function remapRef(ref: PortRef, remap: ReadonlyMap<string, string>): PortRef {
  let id = ref.deviceId;
  const seen = new Set<string>();
  while (remap.has(id) && !seen.has(id)) {
    seen.add(id);
    id = remap.get(id) as string;
  }

  return id === ref.deviceId ? ref : { deviceId: id, portId: ref.portId };
}

export function remapId(id: string, remap: ReadonlyMap<string, string>): string {
  return remapRef({ deviceId: id, portId: '' }, remap).deviceId;
}
