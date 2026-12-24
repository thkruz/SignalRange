/** @file scene-room - The room of the editor for a scene that is not a station: its own light and models, and no cables to lay */
import { roomUniforms } from '@app/cctv/indoor/materials';
import { WallClock } from '@app/cctv/indoor/wall-clock';
import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, type Object3D, type Vector3 } from 'three';
import type { PartKey, SiteLayout, Vec3 } from '../../layout/site-layout';
import { EditorRoom, type RoomStage } from '../room';
import type { Extent } from './overlaps';
import type { SceneSite, SceneStage } from './scene-site';

const NO_CABLES = { cables: [], warnings: [], ties: [], fill: {}, choices: {} };

/** Can be hit by the pointer and stood on, and is not seen: the thing itself is in the picture of the room */
function unseen([w, h, d]: Vec3): Object3D {
  const box = new Mesh(new BoxGeometry(w, h, d).translate(0, h / 2, 0), new MeshBasicMaterial({ colorWrite: false, depthWrite: false }));

  return new Group().add(box);
}

export class SceneRoom extends EditorRoom {
  /** Things of the layout that are not in the picture, because another mission has them */
  hidden: ReadonlySet<PartKey> = new Set();

  private constructor(
    private readonly stage_: SceneStage,
    private readonly site_: SceneSite
  ) {
    const { renderer, scene, camera } = stage_;
    const things = new Group();
    scene.add(things);
    const stage: RoomStage = {
      scene,
      camera,
      hangLamps: () => undefined,
      redrawShadows: () => {
        renderer.shadowMap.needsUpdate = true;
      },
      setContactShading: () => undefined,
      resize: (width, height) => {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      },
      draw: () => renderer.render(scene, camera),
      dispose: () => stage_.dispose(),
    };
    const make = async (part: PartKey, model: string): Promise<Object3D> => {
      if (part.startsWith('shell ')) return new Group();
      if (site_.fixed.has(part)) return unseen(site_.catalog[model].size);

      return stage_.make(part, model);
    };
    super(
      renderer,
      stage,
      { object: things, live: [], clock: new WallClock(), materials: {}, overlays: [] },
      (model, _isUnbaked, part) => make(part, model),
      site_.models,
      new Set(),
      site_.catalog,
      {},
      () => Promise.resolve(),
      roomUniforms()
    );
  }

  static async of(canvas: HTMLCanvasElement, site: SceneSite): Promise<SceneRoom> {
    return new SceneRoom(await site.open(canvas), site);
  }

  override async show(layout: SiteLayout, moved?: ReadonlySet<PartKey>): Promise<void> {
    const seen = this.hidden.size === 0 ? layout : { ...layout, items: layout.items.filter((i) => !this.hidden.has(i.part)) };
    await super.show(seen, moved);
    this.stage_.follow?.(seen);
  }

  /** The space that each of these takes around its origin, measured on its model */
  async extentsOf(layout: SiteLayout, parts: ReadonlySet<PartKey>): Promise<Map<PartKey, Extent>> {
    const measured = await Promise.all(
      layout.items
        .filter((i) => parts.has(i.part))
        .map(async ({ part, model }): Promise<[PartKey, Extent][]> => {
          const { min, max } = new Box3().setFromObject(await this.stage_.make(part, model), true);

          return [[part, { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z] }]];
        })
    );

    return new Map(measured.flat());
  }

  override pickPart(x: number, y: number, isBehindWalls = true): { part: PartKey; point: Vector3 } | undefined {
    const hit = super.pickPart(x, y, isBehindWalls);

    return hit && this.site_.fixed.has(hit.part) ? undefined : hit;
  }

  protected override lay_(): Promise<boolean> {
    this.plan = NO_CABLES;

    return Promise.resolve(true);
  }
}
