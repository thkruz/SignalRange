import { CanvasTexture, SRGBColorSpace } from 'three';

/**
 * The picture of a screen that changes during play. Use it as `map` or `emissiveMap` in place of a CanvasTexture.
 *
 * Browsers copy a canvas into an sRGB texture by a slow way: five pictures of 1600 x 900 held the graphics card for 93 ms
 * on Windows, and for 0.5 ms as plain RGBA (#498). three.js stores video pictures as plain RGBA and turns the colors into
 * light in the shader, so this says that it is one.
 */
export class ScreenTexture extends CanvasTexture {
  readonly isVideoTexture = true;
  override readonly colorSpace = SRGBColorSpace;

  constructor(canvas: HTMLCanvasElement, anisotropy = 1) {
    super(canvas);
    this.flipY = false;
    this.anisotropy = anisotropy;
  }

  /** three.js calls this for every picture; new content is told by `needsUpdate`, as for any canvas */
  update(): void {
    // Nothing to fetch
  }
}
