/**
 * @file scene-site - What the level editor needs to know of a scene that is not a station
 * @description A bench, a yard, a camp: one layout file in the format of the stations, with its own parts, drawn by the code
 * of its campaign. Such a scene has no racks, no cable runs to lay and no light to bake from here.
 */
import type { Object3D, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import type { PartKey, PartsCatalog, SiteLayout } from '../../layout/site-layout';

/** The scene without the things that the editor moves */
export interface SceneStage {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /** One new object of this model, standing at its origin */
  make(part: PartKey, model: string): Promise<Object3D>;
  /** After every change: what hangs between the things follows them */
  follow?(layout: SiteLayout): void;
  dispose(): void;
}

/** One choice of what is seen: the bare scene, or the equipment of one mission in it */
export interface SceneView {
  /** Empty for the bare scene, the id of the mission for its equipment */
  readonly id: string;
  readonly name: string;
  /** The pieces that are there in this view. All others that some view has are hidden. */
  readonly parts: readonly PartKey[];
}

export interface SceneSite {
  readonly station: string;
  readonly name: string;
  readonly layout: SiteLayout;
  readonly catalog: PartsCatalog;
  /** The campaign whose missions are played here */
  readonly campaign: string;
  /** Things that are in the picture of the room itself, or that the missions stand on: they stay */
  readonly fixed: ReadonlySet<PartKey>;
  /** Things that move but do not turn, because the code that uses them takes them as straight */
  readonly straight?: ReadonlySet<PartKey>;
  /** Things that a mission cannot do without */
  readonly needed: readonly PartKey[];
  /** Models that can be added. None where every thing is a piece of one file. */
  readonly models: ReadonlySet<string>;
  /** Where the scene is not the same in every mission. The first is the one shown at the start. */
  views?(): Promise<readonly SceneView[]>;
  open(canvas: HTMLCanvasElement): Promise<SceneStage>;
}
