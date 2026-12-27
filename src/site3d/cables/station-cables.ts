import { type BufferGeometry, type Material, Mesh, type Object3D, type Raycaster } from 'three';
import catalogFile from '../catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '../layout/site-layout';
import { isMet } from './blocker';
import { createFlagText } from './cable-flags';
import { CableMeshes } from './cable-meshes';
import { type CableName, cableName } from './cable-names';
import { laidAhead } from './laid-ahead';
import { type CableChoices, type CablePlan, CableRouter } from './route-cables';
import { stationInput } from './station-input';

/** Only solid things hide a cable */
const isInTheWay = (o: Object3D): o is Mesh => o instanceof Mesh && o.visible && [o.material as Material | Material[]].flat().every((m) => !m.transparent);

/** The cables of a station, drawn from its layout */
export class StationCables {
  readonly meshes: CableMeshes;
  readonly plan: CablePlan;
  private readonly catalog_ = catalogFile as unknown as PartsCatalog;

  /** `finish` gives a material of the cables the light of the rooms */
  readonly layout: SiteLayout;

  constructor(
    layout: SiteLayout,
    choices: CableChoices,
    materials: Readonly<Record<string, Material>>,
    finish: (m: Material) => void,
    smooth?: (g: BufferGeometry) => BufferGeometry
  ) {
    this.layout = layout;
    const flags = createFlagText();
    finish(flags.material);
    this.meshes = new CableMeshes(materials, flags, smooth);
    const ahead = laidAhead(layout, smooth !== undefined);
    if (ahead?.drawing) {
      this.plan = ahead.plan;
      this.meshes.show(ahead.drawing);

      return;
    }
    const input = stationInput({ kind: 'station', layout, choices });
    this.plan = new CableRouter().route(input);
    this.meshes.update(this.plan, input);
  }

  /** Points at the cable the ray meets, unless something of `room` is in front of it. The cable lights up. */
  choose(ray: Raycaster, room: Object3D): CableName | undefined {
    const id = this.at(ray, room);
    this.meshes.highlight(id);

    return id === undefined ? undefined : cableName(this.layout, this.catalog_, id);
  }

  /** The cable the ray meets, unless something of `room` is in front of it */
  at(ray: Raycaster, room: Object3D): string | undefined {
    const met = this.meshes.pick(ray);

    return met && !this.isHidden_(ray, room, met.hit.distance) ? met.cable : undefined;
  }

  private isHidden_(ray: Raycaster, room: Object3D, distance: number): boolean {
    const { far } = ray;
    ray.far = distance - 0.004;
    const solid: Mesh[] = [];
    const look = (o: Object3D): void => {
      if (o === this.meshes.group || !o.visible) return;
      if (isInTheWay(o)) solid.push(o);
      for (const c of o.children) look(c);
    };
    look(room);
    const isHidden = solid.some((o) => isMet(ray, o));
    ray.far = far;

    return isHidden;
  }
}
