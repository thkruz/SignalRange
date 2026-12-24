/**
 * @file places - Where everything in a station's rooms stands
 * @description The layout (src/site3d/layout/<station>.json) is the only source: units, furniture, props, mounted parts,
 * racks and their doors. The placement fields that rooms.json may still have are not read.
 */
import { add, NO_TURN, type Pose } from '@app/site3d/layout/pose';
import type { PartKey, PartsCatalog, SiteLayout, Spot, Vec3 } from '@app/site3d/layout/site-layout';
import { heightOf, partTransform, rackPose, roomToStation } from '@app/site3d/layout/transform';
import { Matrix4, type Object3D } from 'three';

export interface Place extends Pose {
  readonly model: string;
}

export interface PartPlace extends Place {
  /** What the game calls it: the model, and what follows the first dot of its key in the layout */
  readonly name: string;
}

export interface UnitPlace extends PartPlace {
  readonly part: PartKey;
  /** Rack units it fills */
  readonly height: number;
  readonly color?: string;
}

export interface ItemPlace extends PartPlace {
  readonly isProp: boolean;
}

export interface Places {
  readonly shells: readonly Place[];
  readonly frames: readonly Place[];
  /** Units in racks that can be reached */
  readonly units: readonly UnitPlace[];
  /** Units that are seen through the door of a closed cabinet only */
  readonly closed: readonly UnitPlace[];
  readonly items: readonly ItemPlace[];
}

/** `library` names the props that are packed; the editor can add one without the mark of a prop */
export function placesOf(layout: SiteLayout, catalog: PartsCatalog, library: readonly string[] = []): Places {
  const tagged = (model: string, part: PartKey): string => {
    const dot = part.indexOf('.');

    return dot < 0 ? model : `${model}${part.slice(dot)}`;
  };
  const poseOf = (part: PartKey): Pose | null => {
    const placed = partTransform(layout, catalog, part);

    return placed.ok ? (roomToStation(layout, placed.room, placed) ?? null) : null;
  };
  const props = new Set(library);

  const unitsOf = (isClosed: boolean): UnitPlace[] =>
    layout.racks
      .filter((r) => r.closed === isClosed)
      .flatMap((r) => r.units)
      .flatMap(({ part, model, color }) => {
        const pose = poseOf(part);

        return pose ? [{ ...pose, part, model, name: tagged(model, part), height: heightOf(catalog, model) ?? 1, color }] : [];
      });

  return {
    shells: layout.rooms.flatMap((r) => {
      const pose = roomToStation(layout, r.id, { at: [0, 0, 0], turn: NO_TURN });

      return pose ? [{ ...pose, model: r.shell }] : [];
    }),
    frames: layout.racks.flatMap((r) => {
      const pose = roomToStation(layout, r.room, rackPose(r));

      return pose ? [{ ...pose, model: (r.width ?? 0) > 0.65 ? 'rack-wide' : 'rack' }] : [];
    }),
    units: unitsOf(false),
    closed: unitsOf(true),
    items: layout.items.flatMap(({ part, model, prop, spare }) => {
      const pose = poseOf(part);

      return pose ? [{ ...pose, model, name: spare === undefined ? tagged(model, part) : `spare:${spare}`, isProp: !!prop || props.has(model) }] : [];
    }),
  };
}

/** Puts an object there. A mirrored part is flipped in its own x, so that its rotation stays one. */
export function stand(o: Object3D, { at, turn: [x, y, z] }: Pose): void {
  const m = new Matrix4().set(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1);
  const isMirrored = m.determinant() < 0;
  if (isMirrored) m.multiply(new Matrix4().makeScale(-1, 1, 1));
  o.quaternion.setFromRotationMatrix(m);
  o.scale.x = isMirrored ? -1 : 1;
  o.position.set(...at);
}

/** A place in front of a part goes with the part. `written` is where each part stood when its spots were written. */
export function spotsWith(layout: SiteLayout, catalog: PartsCatalog, spots: readonly Spot[], written: Readonly<Partial<Record<PartKey, Vec3>>>): Spot[] {
  return spots.map((spot) => {
    const from = spot.part === undefined ? undefined : written[spot.part];
    const placed = spot.part === undefined ? undefined : partTransform(layout, catalog, spot.part);
    const to = placed?.ok ? roomToStation(layout, placed.room, placed)?.at : undefined;
    if (!from || !to) return spot;
    const by: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    // Less than a hundredth of a millimeter is arithmetic, not a move
    if (Math.hypot(...by) < 1e-5) return spot;

    return { ...spot, eye: add(spot.eye, by), look: add(spot.look, by) };
  });
}
