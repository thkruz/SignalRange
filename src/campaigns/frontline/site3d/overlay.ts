/**
 * @file overlay - Puts the hotspots and close-up points of the painted views onto the 3D scene
 * @description Same ids, labels, close-ups and plant targets as the paintings; only where they sit on screen comes from the
 * scene. Pure: it needs a camera pose and the outline points of the objects.
 */

import type { ActiveLayer } from '@app/physical/ui/closeup-evidence';
import type { CloseupDef, CloseupId, SiteHotspot, SiteShape } from '@app/physical/ui/site-types';
import { alongPath, distance, inFrame, lookPose, type Pose, standPose, viewProjection } from './camera';
import campLayout from './camp.json';
import postLayout from './post.json';
import { outlineOf, type Point2, polygonArea, polygonCentre, projectPoint, type Vec3, visibleRun } from './projection';
import { type Look, lookAt, type SceneView, type SiteMode3d, STANDS, TARGETS, targetKey } from './site3d-map';
import type { CableHarm } from './site3d-state';

interface Marks {
  points: Record<string, number[]>;
  boxes: Record<string, number[][]>;
  cables: Record<string, number[][]>;
}

export type OutlinePoints = (part: string) => readonly Vec3[];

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

/** The camera for a close-up, framed on the selected target or on the harmed stretch of a cable */
export function closeupPose(mode: SiteMode3d, id: CloseupId, key: string | null, parts: OutlinePoints, harm: CableHarm[], aspect: number): Pose | null {
  const look = lookAt(mode, id, key);
  const at = lookedAt(mode, look, parts, harm);
  if (!at) {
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

const centreOf = (shape: SiteShape): Point2 => (shape.kind === 'rect' ? [shape.x + shape.w / 2, shape.y + shape.h / 2] : polygonCentre(shape.points));
const clamp = (v: number): number => Math.max(0.015, Math.min(0.985, v));

interface Placed {
  shapes: SiteShape[];
  centre: Point2 | null;
}

function place(view: OverlayView, key: string, width: number, minSize: number): Placed {
  const matrix = viewProjection(view.pose, view.aspect);
  const points = pointsOf(view.mode, key, view.parts);
  if (points.length === 0) {
    return { shapes: [], centre: null };
  }
  const none = { shapes: [], centre: null };
  const anchor = TARGETS[key];
  if ('cable' in anchor) {
    // From a distance only the run outside the tent can be picked
    const run = visibleRun(matrix, (MARKS[view.mode].cables[anchor.cable] ?? []).map(world));

    return run
      ? {
          shapes: [{ kind: 'path', points: run.points, width }],
          centre: run.points[Math.floor(run.points.length / 2)],
        }
      : none;
  }
  const outline = outlineOf(matrix, points, view.aspect, minSize);

  return outline ? { shapes: [outline], centre: centreOf(outline) } : none;
}

/** What has to be picked first when two hotspots overlap: cables lie under everything, small things on top of big ones */
const rank = ({ shapes: [shape] }: Placed): number => {
  if (shape?.kind === 'path') {
    return 2;
  }

  return shape?.kind === 'poly' ? polygonArea(shape.points) : 0;
};

/**
 * The hotspots of a view where their things are on screen. `home` is the pose the view starts from: the drawing order is
 * taken there, so it stays the same while the player looks around.
 */
export function placeSpots(spots: SiteHotspot[], view: OverlayView, home: Pose): SiteHotspot[] {
  return spots
    .map((spot) => {
      const key = targetKey(spot.id, spot.partIds[0] ?? spot.requires?.[0]);
      const placed = key ? place(view, key, 0.016, 0.022) : { shapes: [], centre: null };
      const at = placed.centre ?? [0.5, 0.985];
      const out: SiteHotspot = { ...spot, mask: undefined, shapes: placed.shapes, anchor: [clamp(at[0]), clamp(at[1])] };

      return { out, rank: key ? rank(place({ ...view, pose: home }, key, 0.016, 0.022)) : 0 };
    })
    .sort((a, b) => b.rank - a.rank)
    .map((s) => s.out);
}

/** A close-up with its regions, probes, cables and lights where they are on screen */
export function placeCloseup(def: CloseupDef, view: OverlayView): CloseupDef {
  const matrix = viewProjection(view.pose, view.aspect);
  const point = (key: string | null): Point2 | null => {
    const [p] = key ? pointsOf(view.mode, key, view.parts) : [];

    return p ? projectPoint(matrix, p) : null;
  };
  const off: SiteShape = { kind: 'rect', x: -0.2, y: -0.2, w: 0.01, h: 0.01 };

  return {
    ...def,
    aspect: view.aspect,
    regions: def.regions.map((r) => {
      const key = targetKey(r.id, r.target);

      return { ...r, shape: (key && place(view, key, 0.03, 0.035).shapes[0]) || off };
    }),
    probes: def.probes.map((p) => {
      const [x, y] = point(targetKey(p.id, p.target)) ?? [-0.2, -0.2];

      return { ...p, x, y };
    }),
    cables: def.cables.map((c) => {
      const run = visibleRun(matrix, cablePath(view.mode, c.target));

      return { ...c, points: run?.points ?? [[-0.2, -0.2] as Point2, [-0.19, -0.2] as Point2] };
    }),
    leds: def.leds?.map((l) => {
      const [x, y] = point(targetKey('', `led:${l.target}`)) ?? [-0.2, -0.2];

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
