/**
 * @file board-picture - Photographs the clipboard in the light of the place the player stands in
 * @description The scene behind goes out of focus while something is held, so the board is a picture of its own on a clear
 * background. It is drawn by the scene's own renderer, lights and exposure; nothing of it stays in the scene.
 */

import type { Pose } from '@app/site3d/interaction/camera';
import * as THREE from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { type BoardModel, boardCorners, buildBoard, sheetCorners } from './board-model';
import type { Point, Quad } from './quad';

/** What a place lends to draw something held in front of the eye */
export interface Studio {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  pose: Pose;
  /** Surroundings as they mirror in things here; the scene's own when left out */
  surroundings?: THREE.Texture | null;
}

export interface BoardPicture {
  canvas: HTMLCanvasElement;
  /** Corners of the sheet and of the board on the picture, in CSS px */
  sheet: Quad;
  board: Quad;
  /** Color of the paper as it came out */
  paper: string;
}

/** Only things on this layer are in the picture */
const LAYER = 7;
const DISTANCE = 0.95;
/** Height of what the picture shows at the board, in meters: the board with its clip, and a little air */
const SHOWN = 0.352;
/** Leaning back, turned to the player, not quite level */
const TILT = new THREE.Euler(-0.115, -0.1, -0.012);
/** The paper must come out at least this bright (0 to 1 as displayed) for the text to read well */
const PAPER_MIN = 0.85;
export const PICTURE_ASPECT = 0.8;

export class BoardPhotographer {
  private readonly model_: BoardModel = buildBoard();
  private readonly camera_ = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(SHOWN / 2 / DISTANCE)), PICTURE_ASPECT, 0.1, 5);
  private readonly output_ = new OutputPass();

  constructor() {
    this.camera_.rotation.order = 'YXZ';
    this.camera_.layers.set(LAYER);
    this.camera_.add(this.model_.group);
    this.model_.group.position.set(0, -0.004, -DISTANCE);
    this.model_.group.rotation.copy(TILT);
    this.model_.group.traverse((o) => {
      o.layers.set(LAYER);
      o.receiveShadow = false;
    });
    this.output_.renderToScreen = false;
  }

  /** `height` in CSS px, `density` device px per CSS px */
  take(studio: Studio, height: number, density: number): BoardPicture {
    const { renderer, scene, pose } = studio;
    const width = Math.round(height * PICTURE_ASPECT);
    const [w, h] = [Math.round(width * density), Math.round(height * density)];
    this.camera_.position.set(...pose.from);
    this.camera_.rotation.set(pose.pitch, pose.yaw, 0);
    this.camera_.aspect = width / height;
    this.camera_.updateProjectionMatrix();
    for (const m of this.model_.materials) {
      if (m.envMap !== (studio.surroundings ?? null)) {
        m.envMap = studio.surroundings ?? null;
        m.needsUpdate = true;
      }
      m.envMapIntensity = studio.surroundings ? 1.7 : 1;
    }
    // The blue light of an open sky turns the brown of the board pink; the eye would even that out
    this.model_.wood.color.set(studio.surroundings ? 0xffffff : 0xf4ffc0);
    const lit = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
    const shown = new THREE.WebGLRenderTarget(w, h);
    const lights: THREE.Object3D[] = [];
    scene.traverse((o) => {
      // Under a roof the sun does not reach the board
      if (o instanceof THREE.Light && !(studio.surroundings && o instanceof THREE.DirectionalLight)) lights.push(o);
    });
    const was = {
      target: renderer.getRenderTarget(),
      color: renderer.getClearColor(new THREE.Color()),
      alpha: renderer.getClearAlpha(),
      exposure: renderer.toneMappingExposure,
      shadows: renderer.shadowMap.needsUpdate,
    };
    const pixels = new Uint8Array(w * h * 4);
    let paper = '#ffffff';
    let bright = 0;
    try {
      // The shadows of the place must not be drawn again from this layer
      renderer.shadowMap.needsUpdate = false;
      for (const l of lights) l.layers.enable(LAYER);
      scene.add(this.camera_);
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(lit);
      renderer.clear();
      renderer.render(scene, this.camera_);
      // The eye gets used to the sheet it reads: in a dim place the picture comes out lighter
      const spot = new Uint8Array(4 * 64);
      for (let i = 0; i < 14; i++) {
        this.output_.render(renderer, shown, lit, 0, false);
        renderer.readRenderTargetPixels(shown, Math.round(w / 2) - 4, Math.round(h / 2) - 4, 8, 8, spot);
        const mean = [0, 1, 2].map((c) => spot.reduce((sum, v, k) => (k % 4 === c ? sum + v : sum), 0) / 64);
        paper = `rgb(${mean.map((v) => Math.round(v)).join(' ')})`;
        bright = (0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]) / 255;
        if (bright >= PAPER_MIN || bright < 0.01) break;
        renderer.toneMappingExposure *= 1.12;
      }
      renderer.readRenderTargetPixels(shown, 0, 0, w, h, pixels);
    } finally {
      scene.remove(this.camera_);
      for (const l of lights) l.layers.disable(LAYER);
      renderer.setRenderTarget(was.target);
      renderer.setClearColor(was.color, was.alpha);
      renderer.toneMappingExposure = was.exposure;
      renderer.shadowMap.needsUpdate = was.shadows;
      lit.dispose();
      shown.dispose();
    }
    // Nothing was drawn. A sheet that cannot be read must not be kept: the board is drawn flat, and the next try is a new one
    if (bright < 0.01) throw new Error('The picture of the board came out black');
    this.camera_.updateMatrixWorld(true);
    const place = (corners: THREE.Vector3[]): Quad =>
      corners.map((v): Point => {
        const p = this.model_.group.localToWorld(v).project(this.camera_);

        return [((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height];
      }) as unknown as Quad;

    return { canvas: toCanvas(pixels, w, h), sheet: place(sheetCorners()), board: place(boardCorners()), paper };
  }

  dispose(): void {
    this.model_.dispose();
    this.output_.dispose();
  }
}

/** Rows come bottom first and edges mixed with black: turn both around */
function toCanvas(pixels: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d');
  if (!c) return canvas;
  const image = c.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = ((h - 1 - y) * w + x) * 4;
      const to = (y * w + x) * 4;
      const a = pixels[from + 3];
      const gain = a > 0 ? (255 / a) ** (1 / 2.2) : 0;
      for (let k = 0; k < 3; k++) image.data[to + k] = pixels[from + k] * gain;
      image.data[to + 3] = a;
    }
  }
  c.putImageData(image, 0, 0);

  return canvas;
}
