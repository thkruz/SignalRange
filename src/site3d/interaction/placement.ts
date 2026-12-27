/**
 * @file placement - Where the parts of a place are on screen, as shapes of the overlay
 * @description What is seen of a part is its clickable area. Something hidden keeps its place without a clickable area, so
 * the keyboard can still reach it. Pure: it needs a camera pose and a few world points of each part.
 */

import { inFrame, type Pose, viewProjection } from './camera';
import type { OverlayShape } from './overlay-svg';
import type { Area } from './pick-areas';
import { type Point2, projectPoint, type Vec3 } from './projection';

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

export interface PlacementView {
  pose: Pose;
  aspect: number;
  parts: OutlinePoints;
}

export interface PlacementRules {
  /** World points of a target */
  points: (key: string) => readonly Vec3[];
  /** The points are a run to follow, not a thing to take the middle of */
  isRun?: (key: string) => boolean;
  /** The key of the cord that counts as this target */
  cordOf?: (key: string) => string;
}

export interface Placed {
  shape: OverlayShape;
  anchor: Point2;
  /** False when it is hidden behind something, or the camera moves */
  seen: boolean;
}

export const middle = (points: readonly Vec3[]): Vec3 =>
  [0, 1, 2].map((k) => {
    let [least, most] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const p of points) {
      least = Math.min(least, p[k]);
      most = Math.max(most, p[k]);
    }

    return (least + most) / 2;
  }) as unknown as Vec3;

/** Outlines as one: there and back between them, so the way takes up no room */
const joined = (a: readonly Point2[], b: readonly Point2[]): Point2[] => (a.length === 0 || b.length === 0 ? [...a, ...b] : [...a, a[0], ...b, b[0], a[0]]);

/** An outline as an overlay shape. The overlay puts the mark of a shape at its middle point, so the line goes to `anchor` and back there. */
function shapeOf(outline: readonly Point2[], anchor: Point2): OverlayShape {
  const half = Math.floor((outline.length + 2) / 2);
  const back = outline[half - 1] ?? anchor;

  return { kind: 'path', points: [...outline.slice(0, half), anchor, back, ...outline.slice(half)], width: 0 };
}

/**
 * Where the targets are on screen, by key. A target that is out of the picture is left out once the camera is still, and
 * those that only pass by (`passing`) are there only where they, or their cord, are seen.
 */
export function placeParts(view: PlacementView, rules: PlacementRules, keys: ReadonlyArray<string | null>, passing: readonly string[] = []): Map<string, Placed> {
  const matrix = viewProjection(view.pose, view.aspect);
  const asked = [...new Set(keys)].filter((k): k is string => k !== null);
  const others = passing.filter((k) => !asked.includes(k));
  const run = (k: string): boolean => rules.isRun?.(k) ?? false;
  const cordOf = rules.cordOf;
  const passes = (k: string): string => (run(k) || !cordOf ? k : cordOf(k));
  const areas = view.parts.sight?.()?.areas([...asked, ...(cordOf ? asked.map(cordOf) : []), ...others.map(passes)]);
  const placed = new Map<string, Placed>();
  for (const key of asked) {
    const area = areas?.get(key);
    const cord = cordOf ? areas?.get(cordOf(key)) : undefined;
    if (area) {
      placed.set(key, { shape: shapeOf(cord ? joined(area.outline, cord.outline) : area.outline, area.anchor), anchor: area.anchor, seen: true });
      continue;
    }
    const points = rules.points(key);
    const spots = run(key) ? points : points.slice(0, 1).map(() => middle(points));
    const at = spots.map((p) => projectPoint(matrix, p)).filter((p): p is Point2 => p !== null);
    const anchor = at.find((p) => inFrame(p)) ?? (areas ? undefined : at[0]);
    if (anchor) {
      placed.set(key, { shape: shapeOf(joined([anchor, anchor], cord?.outline ?? []), anchor), anchor, seen: cord !== undefined });
    } else if (cord) {
      // The plug is out of the picture, its cord is not
      placed.set(key, { shape: shapeOf(cord.outline, cord.anchor), anchor: cord.anchor, seen: true });
    }
  }
  for (const key of others) {
    const area = areas?.get(passes(key));
    if (area) placed.set(key, { shape: shapeOf(area.outline, area.anchor), anchor: area.anchor, seen: true });
  }

  return placed;
}
