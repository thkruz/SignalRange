/**
 * @file shack-scene - Draws the radio shack: renderer, light for the loose things, contact shading and picking
 */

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
import { openShackItems, type ShackItems } from './shack-items';
import { shackPlace } from './shack-place';
import { openShackRoom, type ShackRoom, shackAir } from './shack-room';

const WINDOW_LIGHT = 2.6;
const MOST_PIXELS = 3_700_000;

export class ShackScene implements StageScene<unknown> {
  readonly canvas: HTMLCanvasElement;
  readonly place: Place;
  private readonly camera_ = new THREE.PerspectiveCamera(54, 1, 0.02, 200);
  private readonly composer_: EffectComposer;
  private readonly contact_: GTAOPass;
  private readonly picking_: RoomPicking;
  private readonly pmrem_: THREE.PMREMGenerator;
  private reflections_: THREE.WebGLRenderTarget | null = null;
  private size_: readonly [number, number] = [1, 1];
  private quality_ = 1;

  private constructor(
    private readonly renderer_: THREE.WebGLRenderer,
    private readonly scene_: THREE.Scene,
    private readonly room_: ShackRoom,
    readonly items: ShackItems
  ) {
    this.canvas = renderer_.domElement;
    this.pmrem_ = new THREE.PMREMGenerator(renderer_);
    scene_.fog = shackAir();
    scene_.add(room_.group, items.group);
    const shadow = this.addWindowLight_();
    this.place = shackPlace(new Map([...room_.parts, ...items.parts]));
    this.composer_ = new EffectComposer(renderer_, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer_.addPass(new RenderPass(scene_, this.camera_));
    this.contact_ = this.shadeContacts_([...room_.overlays, shadow]);
    this.composer_.addPass(this.contact_);
    this.picking_ = new RoomPicking(scene_, this.camera_, this.place.parts(), [...room_.overlays, shadow]);
    this.composer_.addPass(this.picking_.pass);
    this.composer_.addPass(new OutputPass());
    this.takeReflections_();
  }

  /** Null when this machine has no real 3D hardware */
  static async create(): Promise<ShackScene | null> {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
    if (!context) return null;
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NeutralToneMapping;
    try {
      const anisotropy = renderer.capabilities.getMaxAnisotropy();
      const [room, items] = await Promise.all([openShackRoom(undefined, anisotropy), openShackItems(anisotropy)]);

      return new ShackScene(renderer, new THREE.Scene(), room, items);
    } catch (error) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }

  /** The baked room has its light in a picture; this is the window again, for what stands on the bench */
  private addWindowLight_(): THREE.Object3D {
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
    this.scene_.add(light, light.target, shade, new THREE.HemisphereLight('#fff4e2', '#8a6a48', 0.7));

    return shade;
  }

  private shadeContacts_(hidden: readonly THREE.Object3D[]): GTAOPass {
    const contact = new GTAOPass(this.scene_, this.camera_, 4, 4);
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

  private takeReflections_(): void {
    this.renderer_.shadowMap.needsUpdate = true;
    this.items.group.visible = false;
    this.reflections_ = this.pmrem_.fromScene(this.scene_, 0.01, 0.05, 150, { position: new THREE.Vector3(0.1, 1.15, -0.5) });
    this.items.group.visible = true;
    this.scene_.environment = this.reflections_.texture;
    this.renderer_.shadowMap.needsUpdate = true;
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
    this.room_.dispose();
    this.items.group.traverse((o) => (o as Partial<THREE.Mesh>).geometry?.dispose());
    this.reflections_?.dispose();
    this.pmrem_.dispose();
    for (const pass of this.composer_.passes) pass.dispose();
    this.composer_.dispose();
    this.renderer_.dispose();
    this.renderer_.forceContextLoss();
    this.canvas.remove();
  }
}
