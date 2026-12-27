import type { WebGLRenderer } from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import type { GraphicsSettings } from './graphics-settings';

/** About 1440p */
const MOST_PIXELS = 3_700_000;
const MOST_PIXELS_4K = 8_300_000;

/** Real pixels to one on the page, before the picture is made smaller */
export function pixelRatio(width: number, height: number, density: number): number {
  return Math.min(window.devicePixelRatio || 1, density, Math.sqrt((density > 2 ? MOST_PIXELS_4K : MOST_PIXELS) / (width * height)));
}

/**
 * The size of a 3D picture in real pixels. `setPixelRatio` and then `setSize`, as three.js has it, makes every large buffer
 * twice; here a change makes them once, and only just before the drawing that fills them again.
 */
export class PictureSize {
  width = 4;
  height = 4;
  /** Real pixels to one on the page */
  ratio = 1;
  private scale_ = 1;
  private density_ = 2;
  private isStale_ = true;

  constructor(
    private readonly renderer_: WebGLRenderer,
    private readonly composer_: EffectComposer
  ) {
    // The composer is told real pixels
    composer_.setPixelRatio(1);
  }

  /** Size on the page */
  resize(width: number, height: number): void {
    this.isStale_ ||= width !== this.width || height !== this.height;
    this.width = width;
    this.height = height;
  }

  rescale({ scale, density }: Pick<GraphicsSettings, 'scale' | 'density'>): void {
    this.isStale_ ||= scale !== this.scale_ || density !== this.density_;
    this.scale_ = scale;
    this.density_ = density;
  }

  /** Call before drawing; true when the size has changed */
  fit(): boolean {
    if (!this.isStale_) return false;
    this.isStale_ = false;
    const { width, height } = this;
    this.ratio = pixelRatio(width, height, this.density_) * this.scale_;
    this.renderer_.setDrawingBufferSize(width, height, this.ratio);
    this.composer_.setSize(this.renderer_.domElement.width, this.renderer_.domElement.height);

    return true;
  }
}
