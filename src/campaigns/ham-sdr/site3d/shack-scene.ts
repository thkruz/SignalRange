/**
 * @file shack-scene - Draws the radio shack: renderer, light for the loose things, contact shading and picking
 */

import { acceptsSlowGraphics, isUsable } from '@app/graphics/graphics-check';
import { buildsShadersOneByOne } from '@app/graphics/load-limit';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import type { Pose } from '../../../site3d/interaction/camera';
import type { Area } from '../../../site3d/interaction/pick-areas';
import type { Place } from '../../../site3d/interaction/place';
import type { Vec3 } from '../../../site3d/interaction/projection';
import { RoomPicking } from '../../../site3d/interaction/room-picking';
import type { SceneChange, StageScene } from '../../../site3d/interaction/stage';
import { openShackItems, type ShackItems, type ShackModels, shackModels } from './shack-items';
import { shackPlace } from './shack-place';
import { openShackRoom, SHACK_ASSETS, type ShackRoom, shackAir } from './shack-room';

const WINDOW_LIGHT = 2.6;
const MOST_PIXELS = 3_700_000;

/**
 * What the metal in the shack reflects, saved by `scripts/shack-reflections.mjs`. Taking it anew draws the whole room with
 * shaders of its own: under a second where they are built side by side, 13 to 37 s on an old Mac. Only there it is worth
 * the 1.5 MB. Null: take it anew.
 */
export async function savedReflections(): Promise<THREE.DataTexture | null> {
  if (!buildsShadersOneByOne()) return null;
  try {
    const { HDRLoader } = await import('three/addons/loaders/HDRLoader.js');
    const saved = await new HDRLoader().loadAsync(`${SHACK_ASSETS}reflections-r${THREE.REVISION}.hdr`);

    return Object.assign(saved, { mapping: THREE.CubeUVReflectionMapping, colorSpace: THREE.LinearSRGBColorSpace, flipY: false });
  } catch (error) {
    console.warn('The shack takes its reflections anew:', error);

    return null;
  }
}

/** The room and what stands in it, lit, in a scene of the caller's */
export interface FurnishedShack {
  readonly room: ShackRoom;
  readonly items: ShackItems;
  /** Not for contact shading or picking */
  readonly overlays: readonly THREE.Object3D[];
  /** Call once, before the first picture */
  takeReflections(renderer: THREE.WebGLRenderer, saved?: THREE.Texture | null): void;
  dispose(): void;
}

export async function furnishShack(scene: THREE.Scene, open: ShackModels, anisotropy: number, skip: ReadonlySet<string> = new Set()): Promise<FurnishedShack> {
  const [room, items] = await Promise.all([openShackRoom(undefined, anisotropy), openShackItems(open, skip)]);
  scene.fog = shackAir();
  scene.add(room.group, items.group);
  const shade = addWindowLight(scene);
  let reflections: THREE.WebGLRenderTarget | THREE.Texture | null = null;

  return {
    room,
    items,
    overlays: [...room.overlays, shade],
    takeReflections: (renderer, saved) => {
      if (saved) {
        reflections = saved;
        scene.environment = saved;
        renderer.shadowMap.needsUpdate = true;

        return;
      }
      const pmrem = new THREE.PMREMGenerator(renderer);
      renderer.shadowMap.needsUpdate = true;
      items.group.visible = false;
      const taken = pmrem.fromScene(scene, 0.01, 0.05, 150, { position: new THREE.Vector3(0.1, 1.15, -0.5) });
      items.group.visible = true;
      reflections = taken;
      scene.environment = taken.texture;
      if (__DEV_HOOKS__) (window as unknown as { __saveReflections?: (r: THREE.WebGLRenderer, t: THREE.WebGLRenderTarget) => void }).__saveReflections?.(renderer, taken);
      renderer.shadowMap.needsUpdate = true;
      pmrem.dispose();
    },
    dispose: () => {
      room.dispose();
      items.group.traverse((o) => (o as Partial<THREE.Mesh>).geometry?.dispose());
      reflections?.dispose();
    },
  };
}

/** The baked room has its light in a picture; this is the window again, for what stands on the bench */
function addWindowLight(scene: THREE.Scene): THREE.Object3D {
  const light = new THREE.DirectionalLight('#eef4ff', WINDOW_LIGHT);
  light.position.set(0.25, 2.5, -2.1);
  light.target.position.set(0, 0.76, -0.75);
  light.castShadow = true;
  light.shadow.mapSize.setScalar(2048);
  Object.assign(light.shadow, { radius: 5, bias: -0.0005, normalBias: 0.002 });
  Object.assign(light.shadow.camera, { left: -1.4, right: 1.4, top: 1.2, bottom: -1.2, near: 0.2, far: 4 });
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(1.79, 0.69), new THREE.ShadowMaterial({ color: '#0c0a08', opacity: 0.42, depthWrite: false }));
  shade.rotation.x = -Math.PI / 2;
  shade.position.set(0, 0.7603, -0.93);
  shade.receiveShadow = true;
  scene.add(light, light.target, shade, new THREE.HemisphereLight('#fff4e2', '#8a6a48', 0.7));

  return shade;
}

/** A contact shading pass that leaves the glass, the trees and the shadow plane alone */
export function shadeContacts(scene: THREE.Scene, camera: THREE.Camera, hidden: readonly THREE.Object3D[]): GTAOPass {
  const contact = new GTAOPass(scene, camera, 4, 4);
  contact.updateGtaoMaterial({ radius: 0.07, distanceExponent: 1.4, thickness: 0.5, scale: 1.1, samples: 16 });
  contact.blendIntensity = 0.85;
  const draw = contact.render.bind(contact);
  contact.render = (...args: Parameters<GTAOPass['render']>): void => {
    for (const o of hidden) o.visible = false;
    draw(...args);
    for (const o of hidden) o.visible = true;
  };

  return contact;
}

/** Null without real 3D hardware, unless the player chose slow 3D */
export function shackRenderer(): THREE.WebGLRenderer | null {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !acceptsSlowGraphics() });
  if (!isUsable(context)) return null;
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.NeutralToneMapping;

  return renderer;
}

export class ShackScene implements StageScene<unknown> {
  readonly canvas: HTMLCanvasElement;
  readonly place: Place;
  readonly items: ShackItems;
  private readonly camera_ = new THREE.PerspectiveCamera(54, 1, 0.02, 200);
  private readonly composer_: EffectComposer;
  private readonly contact_: GTAOPass;
  private readonly picking_: RoomPicking;
  private size_: readonly [number, number] = [1, 1];
  private quality_ = 1;

  private constructor(
    private readonly renderer_: THREE.WebGLRenderer,
    scene_: THREE.Scene,
    private readonly shack_: FurnishedShack
  ) {
    this.canvas = renderer_.domElement;
    this.items = shack_.items;
    this.place = shackPlace(new Map([...shack_.room.parts, ...shack_.items.parts]));
    this.composer_ = new EffectComposer(renderer_, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer_.addPass(new RenderPass(scene_, this.camera_));
    this.contact_ = shadeContacts(scene_, this.camera_, shack_.overlays);
    this.composer_.addPass(this.contact_);
    this.picking_ = new RoomPicking(scene_, this.camera_, this.place.parts(), [...shack_.overlays]);
    this.composer_.addPass(this.picking_.pass);
    this.composer_.addPass(new OutputPass());
    shack_.takeReflections(renderer_);
  }

  /** Null without real 3D hardware, unless the player chose slow 3D */
  static async create(): Promise<ShackScene | null> {
    const renderer = shackRenderer();
    if (!renderer) return null;
    try {
      const anisotropy = renderer.capabilities.getMaxAnisotropy();
      const scene = new THREE.Scene();

      return new ShackScene(renderer, scene, await furnishShack(scene, await shackModels(anisotropy), anisotropy));
    } catch (error) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }

  setState(): SceneChange {
    return 'none';
  }

  /** Loose things were moved, added or taken away */
  changed(): void {
    this.renderer_.shadowMap.needsUpdate = true;
    this.picking_.again();
  }

  resize(width: number, height: number): void {
    this.size_ = [width, height];
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MOST_PIXELS / (width * height))) * this.quality_;
    this.renderer_.setPixelRatio(ratio);
    this.renderer_.setSize(width, height, false);
    this.composer_.setPixelRatio(ratio);
    this.composer_.setSize(width, height);
  }

  coarser(): boolean {
    if (this.quality_ < 0.55) {
      const could = this.contact_.enabled;
      this.contact_.enabled = false;

      return could;
    }
    this.quality_ *= 0.8;
    this.resize(...this.size_);

    return true;
  }

  draw(pose: Pose): void {
    const c = this.camera_;
    c.position.set(...pose.from);
    c.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
    c.fov = pose.fov;
    c.aspect = this.size_[0] / this.size_[1];
    c.updateProjectionMatrix();
    this.picking_.follow();
    this.composer_.render();
  }

  look(standing: boolean): void {
    this.picking_.look(this.renderer_, ...this.size_, standing);
  }

  areas(keys: readonly string[]): ReadonlyMap<string, Area> {
    return this.picking_.areas(keys);
  }

  pointsOf(part: string): readonly Vec3[] {
    return this.picking_.pointsOf(part);
  }

  highlight(keys: readonly string[]): void {
    this.picking_.highlight(keys);
  }

  dispose(): void {
    this.picking_.dispose();
    this.shack_.dispose();
    for (const pass of this.composer_.passes) pass.dispose();
    this.composer_.dispose();
    this.renderer_.dispose();
    this.renderer_.forceContextLoss();
    this.canvas.remove();
  }
}
