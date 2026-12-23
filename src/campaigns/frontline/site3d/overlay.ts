/**
 * @file overlay - Puts the hotspots and close-up points of the painted views onto the 3D scene
 * @description Same ids, labels, close-ups and plant targets as the paintings; only where they sit on screen comes from the
 * scene. Pure: it needs a camera pose and the outline points of the objects.
 */

import type { ActiveLayer } from '@app/physical/ui/closeup-evidence';
import type { CloseupDef, CloseupId, CloseupRegion, SiteHotspot, SiteShape } from '@app/physical/ui/site-types';
import { alongPath, distance, inFrame, lookPose, type Pose, standPose, viewProjection } from './camera';
import campLayout from './camp.json';
import type { Area } from './pick-areas';
import postLayout from './post.json';
import { type Point2, projectPoint, type Vec3 } from './projection';
import { cordKey, hasFocus, isMarked, LABELS, type Look, lookAt, type SceneView, type SiteMode3d, STANDS, TARGETS, targetKey } from './site3d-map';
import type { CableHarm } from './site3d-state';

interface Marks {
  points: Record<string, number[]>;
  boxes: Record<string, number[][]>;
  cables: Record<string, number[][]>;
}

/** What the player sees while the camera is still: where from, and the area on screen of each target that is not hidden */
export interface Sight {
  pose: Pose;
  areas: (keys: readonly string[]) => ReadonlyMap<string, Area>;
}

export interface OutlinePoints {
  /** World points around an object */
  (part: string): readonly Vec3[];
  /** Null while the camera moves */
  sight?: () => Sight | null;
}

const MARKS: Record<SiteMode3d, Marks> = { camp: campLayout.marks as unknown as Marks, post: postLayout.marks as unknown as Marks };
const world = (p: ArrayLike<number>): Vec3 => [p[0], p[2], -p[1]];
const middle = (points: readonly Vec3[]): Vec3 =>
  [0, 1, 2].map((k) => {
    const v = points.map((p) => p[k]);

    return (Math.min(...v) + Math.max(...v)) / 2;
  }) as unknown as Vec3;

export const modeOf = (view: SceneView): SiteMode3d => (view === 'forward' ? 'post' : 'camp');

/** The whole run of a cable from the dish to the router or modem */
export function cablePath(mode: SiteMode3d, cable: string): Vec3[] {
  const { cables } = MARKS[mode];

  return [...(cables[cable] ?? []), ...(cables[`${cable}-inside`] ?? [])].map(world);
}

/** Where a cable goes under the tent wall, as a share of its run (0.5 when it never does) */
export function entryShare(mode: SiteMode3d, cable: string): number {
  const length = (path: number[][] | undefined): number => (path ?? []).reduce((s, p, i, all) => (i === 0 ? 0 : s + distance(world(all[i - 1]), world(p))), 0);
  const [out, within] = [length(MARKS[mode].cables[cable]), length(MARKS[mode].cables[`${cable}-inside`])];

  return within > 0 ? out / (out + within) : 0.5;
}

/** Where harm to a cable shows: water shows where the cable comes in, everything else where it happened */
export function harmSpot(mode: SiteMode3d, harm: CableHarm): { at: Vec3; dir: Vec3 } {
  const share = harm.kind === 'water' && mode === 'camp' ? entryShare(mode, harm.cable) + 0.04 : harm.share;

  return alongPath(cablePath(mode, harm.cable), share);
}

/** World corners of the box or point the build marked for a connection */
export function markCorners(mode: SiteMode3d, key: string): Vec3[] {
  const { points, boxes } = MARKS[mode];

  return (boxes[key] ?? (points[key] ? [points[key]] : [])).map(world);
}

/** The sheet across the tent door */
export const doorSheet = (): Vec3[] => ('corners' in TARGETS.door ? TARGETS.door.corners.map(world) : []);

/** World points of a target: outline points of its objects, box corners, or a single point */
function pointsOf(mode: SiteMode3d, key: string, parts: OutlinePoints): Vec3[] {
  const anchor = TARGETS[key];
  const marks = MARKS[mode];
  if (!anchor) {
    return [];
  }
  if ('parts' in anchor) {
    return anchor.parts.flatMap((p) => [...parts(p)]);
  }
  if ('box' in anchor) {
    return (marks.boxes[anchor.box] ?? []).map(world);
  }
  if ('point' in anchor) {
    return marks.points[anchor.point] ? [world(marks.points[anchor.point])] : [];
  }
  if ('cable' in anchor) {
    return cablePath(mode, anchor.cable);
  }

  return anchor.corners.map(world);
}

const { half, length: depth } = campLayout.tent;

/** Whether a place (world axes) is inside the camp's tent */
export const indoors = ([x, , z]: Vec3): boolean => Math.abs(x) < half && z < 0 && z > -depth;

/** The way through the door between two places, empty when both are on the same side */
export const doorWalk = (a: Vec3, b: Vec3): Vec3[] => {
  const steps: Vec3[] = [world([0, -1.3, 1.6]), world([0, 1.2, 1.6])];
  if (indoors(a) === indoors(b)) {
    return [];
  }

  return indoors(b) ? steps : steps.reverse();
};

export const viewPose = (view: SceneView, aspect: number): Pose => {
  const { from, to, fov } = STANDS[view];

  return standPose(world(from), world(to), fov, aspect);
};

/** A plug at least this large, compared with its own look, is close enough */
const CLOSE_ENOUGH = 0.6;
/** Less of a plug than this (pixels, the narrow way) counts as hidden */
const SLIVER = 14;

/** Whether a plug can be seen well from where the camera is, so that selecting it does not have to move the camera */
function seenWell(mode: SiteMode3d, id: CloseupId, key: string, at: Vec3, parts: OutlinePoints): boolean {
  const sight = hasFocus(mode, id, key) ? parts.sight?.() : null;
  const area = sight?.areas([key]).get(key);
  if (!sight || !area) {
    return false;
  }
  const height = 2 * distance(sight.pose.from, at) * Math.tan((sight.pose.fov * Math.PI) / 360);

  return Math.min(...area.size) >= SLIVER && inFrame(area.anchor) && lookAt(mode, id, key).size / height > CLOSE_ENOUGH;
}

/**
 * The camera for a close-up, framed on the selected target or on the harmed stretch of a cable. Null when it can stay
 * where it is.
 */
export function closeupPose(mode: SiteMode3d, id: CloseupId, key: string | null, parts: OutlinePoints, harm: CableHarm[], aspect: number): Pose | null {
  const look = lookAt(mode, id, key);
  const at = lookedAt(mode, look, parts, harm);
  if (!at || (key && seenWell(mode, id, key, at, parts))) {
    return null;
  }
  const [dx, dy, dz] = world(look.dir);
  const shift = world(look.shift ?? [0, 0, 0]);

  return lookPose([at[0] + shift[0], at[1] + shift[1], at[2] + shift[2]], [dx, dy, dz], look.size, aspect);
}

function lookedAt(mode: SiteMode3d, look: Look, parts: OutlinePoints, harm: CableHarm[]): Vec3 | null {
  if (look.at.startsWith('damage:')) {
    const cable = look.at.slice('damage:'.length);
    const found = harm.find((h) => h.cable === cable && h.kind !== 'water');
    if (cablePath(mode, cable).length < 2) {
      return null;
    }

    return found ? harmSpot(mode, found).at : alongPath(cablePath(mode, cable), mode === 'camp' ? entryShare(mode, cable) * 0.55 : 0.5).at;
  }
  const points = look.at in TARGETS ? pointsOf(mode, look.at, parts) : [...parts(look.at)];

  return points.length > 0 ? middle(points) : null;
}

export interface OverlayView {
  mode: SiteMode3d;
  pose: Pose;
  aspect: number;
  parts: OutlinePoints;
}

const clamp = (v: number): number => Math.max(0.015, Math.min(0.985, v));

/** Outlines as one: there and back between them, so the way takes up no room */
const joined = (a: readonly Point2[], b: readonly Point2[]): Point2[] => (a.length === 0 || b.length === 0 ? [...a, ...b] : [...a, a[0], ...b, b[0], a[0]]);

/** An outline as an overlay shape. The overlay puts the mark of a shape at its middle point, so the line goes to `anchor` and back there. */
function shapeOf(outline: readonly Point2[], anchor: Point2): SiteShape {
  const half = Math.floor((outline.length + 2) / 2);
  const back = outline[half - 1] ?? anchor;

  return { kind: 'path', points: [...outline.slice(0, half), anchor, back, ...outline.slice(half)], width: 0 };
}

interface Placed {
  shape: SiteShape;
  anchor: Point2;
}

/**
 * Where the targets are on screen, by key. Something hidden keeps its place without a clickable area, so the keyboard can
 * still reach it. A target that is out of the picture is left out once the camera is still.
 */
function placeAll(view: OverlayView, keys: ReadonlyArray<string | null>, passing: readonly string[] = []): Map<string, Placed> {
  const matrix = viewProjection(view.pose, view.aspect);
  const asked = [...new Set(keys)].filter((k): k is string => k !== null);
  // The cord of a plug counts as the plug. Those of other things only when they are seen.
  const others = passing.filter((k) => !asked.includes(k));
  const cable = (k: string): boolean => 'cable' in TARGETS[k];
  const areas = view.parts.sight?.()?.areas([...asked, ...asked.map(cordKey), ...others.map((k) => (cable(k) ? k : cordKey(k)))]);
  const placed = new Map<string, Placed>();
  for (const key of asked) {
    const area = areas?.get(key);
    const cord = areas?.get(cordKey(key));
    if (area) {
      placed.set(key, { shape: shapeOf(cord ? joined(area.outline, cord.outline) : area.outline, area.anchor), anchor: area.anchor });
      continue;
    }
    const points = pointsOf(view.mode, key, view.parts);
    const spots = 'cable' in TARGETS[key] ? points : points.slice(0, 1).map(() => middle(points));
    const at = spots.map((p) => projectPoint(matrix, p)).filter((p): p is Point2 => p !== null);
    const anchor = at.find((p) => inFrame(p)) ?? (areas ? undefined : at[0]);
    if (anchor) {
      placed.set(key, { shape: shapeOf(joined([anchor, anchor], cord?.outline ?? []), anchor), anchor });
    } else if (cord) {
      // The plug is out of the picture, its cord is not
      placed.set(key, { shape: shapeOf(cord.outline, cord.anchor), anchor: cord.anchor });
    }
  }
  for (const key of others) {
    const area = areas?.get(cable(key) ? key : cordKey(key));
    if (area) placed.set(key, { shape: shapeOf(area.outline, area.anchor), anchor: area.anchor });
  }

  return placed;
}

/** The hotspots of a view where their things are on screen. One whose thing is out of the picture has no shapes. */
export function placeSpots(spots: SiteHotspot[], view: OverlayView, _home?: Pose): SiteHotspot[] {
  const keys = spots.map((spot) => targetKey(spot.id, spot.partIds[0] ?? spot.requires?.[0]));
  const placed = placeAll(view, keys);

  return spots.map((spot, i) => {
    const at = placed.get(keys[i] ?? '');
    const [x, y] = at?.anchor ?? [0.5, 0.985];

    return { ...spot, mask: undefined, shapes: at ? [at.shape] : [], anchor: [clamp(x), clamp(y)] };
  });
}

/**
 * A close-up with its parts and lights where they are on screen. Plugs and cables become regions like the rest: all of them
 * are the visible outline of the thing itself. `passing` are other things: they are regions where a cord of theirs is seen.
 */
export function placeCloseup(def: CloseupDef, view: OverlayView, selected: string | null = null, passing: ReadonlyArray<{ target: string; label: string }> = []): CloseupDef {
  const matrix = viewProjection(view.pose, view.aspect);
  const regions: Array<Omit<CloseupRegion, 'shape'>> = [
    ...def.regions,
    ...def.cables.map(({ target, label }) => ({ id: target, target, label })),
    ...def.probes.map(({ id, target, label }) => ({ id, target, label: LABELS[id] ?? label })),
  ];
  const placed = placeAll(
    view,
    regions.map((r) => targetKey(r.id, r.target)),
    passing.map((p) => p.target)
  );
  const own = new Set(regions.map((r) => targetKey(r.id, r.target)));

  return {
    ...def,
    aspect: view.aspect,
    regions: [
      // First, so that they are below the things of the close-up
      ...passing.flatMap(({ target, label }) => {
        const at = own.has(target) ? undefined : placed.get(target);

        return at ? [{ id: target, target, label, shape: at.shape, unmarked: true }] : [];
      }),
      ...regions.flatMap((r) => {
        const key = targetKey(r.id, r.target);
        const at = placed.get(key ?? '');

        return at ? [{ ...r, shape: at.shape, ...(isMarked(view.mode, def.id, key, selected) ? {} : { unmarked: true }) }] : [];
      }),
    ],
    probes: [],
    cables: [],
    leds: def.leds?.map((l) => {
      const key = targetKey('', `led:${l.target}`);
      const [p] = key ? pointsOf(view.mode, key, view.parts) : [];
      const [x, y] = (p && projectPoint(matrix, p)) ?? [-0.2, -0.2];

      return { ...l, x, y };
    }),
  };
}

/** Where a visible fault is on screen, for its callout; null when it is out of the picture */
export function placeFault(active: ActiveLayer, view: OverlayView, harm: CableHarm[]): Point2 | null {
  const matrix = viewProjection(view.pose, view.aspect);
  const found = harm.find((h) => h.cable === active.target);
  const points = pointsOf(view.mode, active.target, view.parts);
  if (points.length === 0) {
    return null;
  }
  const at = projectPoint(matrix, found ? harmSpot(view.mode, found).at : middle(points));

  return at && inFrame(at) ? at : null;
}
