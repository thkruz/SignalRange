import { type Material, Mesh, type Object3D, type Raycaster } from 'three';
import catalogFile from '../catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '../layout/site-layout';
import layoutFile from '../layout/vt-01.json';
import choices from '../layout/vt-01-cables.json';
import { createFlagText } from './cable-flags';
import { CableMeshes } from './cable-meshes';
import { type CableName, cableName } from './cable-names';
import { placementOf } from './placement';
import { type CableChoices, type CablePlan, CableRouter } from './route-cables';

/** Every triangle of the room is looked at, so only the solid ones, and only after a click */
const isInTheWay = (o: Object3D): boolean => o instanceof Mesh && o.visible && [o.material as Material | Material[]].flat().every((m) => !m.transparent);

/** The cables of the Vermont station, drawn from its layout */
export class StationCables {
  readonly meshes: CableMeshes;
  readonly plan: CablePlan;
  private readonly layout_ = layoutFile as unknown as SiteLayout;
  private readonly catalog_ = catalogFile as unknown as PartsCatalog;

  /** `finish` gives a material of the cables the light of the rooms */
  constructor(materials: Readonly<Record<string, Material>>, finish: (m: Material) => void) {
    const fittings = this.layout_.fittings ?? { outlets: {}, wallSockets: {}, exits: [] };
    this.plan = new CableRouter().route({ layout: this.layout_, placement: placementOf(this.layout_, this.catalog_), fittings, choices: choices as CableChoices });
    const flags = createFlagText();
    finish(flags.material);
    this.meshes = new CableMeshes(materials, flags);
    this.meshes.update(this.plan);
  }

  /** Points at the cable the ray meets, unless something of `room` is in front of it. The cable lights up. */
  choose(ray: Raycaster, room: Object3D): CableName | undefined {
    const met = this.meshes.pick(ray);
    const id = met && !this.isHidden_(ray, room, met.hit.distance) ? met.cable : undefined;
    this.meshes.highlight(id);

    return id === undefined ? undefined : cableName(this.layout_, this.catalog_, id);
  }

  private isHidden_(ray: Raycaster, room: Object3D, distance: number): boolean {
    const { far } = ray;
    ray.far = distance - 0.004;
    const solid: Object3D[] = [];
    const look = (o: Object3D): void => {
      if (o === this.meshes.group || !o.visible) return;
      if (isInTheWay(o)) solid.push(o);
      for (const c of o.children) look(c);
    };
    look(room);
    const isHidden = solid.some((o) => ray.intersectObject(o, false).length > 0);
    ray.far = far;

    return isHidden;
  }
}
