import { RealTimeSpectrumAnalyzer } from '@app/equipment/real-time-spectrum-analyzer/real-time-spectrum-analyzer';
import { Logger } from '@app/logging/logger';

export abstract class RTSAScreen {
  // Canvas elements
  readonly canvas: HTMLCanvasElement;
  protected readonly ctx: CanvasRenderingContext2D;
  protected readonly specA: RealTimeSpectrumAnalyzer;

  // Canvas dimensions
  protected width_: number = 800; // More width to increase resolution (especially for noise floor)
  protected height_: number = 230;

  constructor(canvas: HTMLCanvasElement, specA: RealTimeSpectrumAnalyzer, width = 800, height = 230) {
    this.canvas = canvas;
    this.specA = specA;
    this.width_ = width;
    this.height_ = height;
    this.canvas.width = this.width_;
    this.canvas.height = this.height_;

    const context = this.canvas.getContext('2d');
    if (!context) {
      throw new Error('Failed to get canvas 2D context');
    }
    this.ctx = context;
  }

  private seenAtMs_ = Number.NEGATIVE_INFINITY;
  private isSeen_ = true;

  /**
   * False while the page does not show this screen, as when the player stands in the 3D room. Looked up a few times a
   * second, after the frame is drawn: in the middle of one the browser would have to lay out the whole page for the answer.
   */
  protected get isSeen(): boolean {
    const now = performance.now();
    if (now - this.seenAtMs_ >= 200) {
      this.seenAtMs_ = now;
      setTimeout(() => {
        // Off the page it may still be read, by a test or a saved picture
        this.isSeen_ = !this.canvas.isConnected || (this.canvas.checkVisibility?.({ visibilityProperty: true }) ?? true);
      });
    }

    return this.isSeen_;
  }

  get width(): number {
    return this.width_;
  }

  set width(value: number) {
    this.width_ = value;
    Logger.warn('RTSAScreen', 'set width', `Width set to ${value}, resizing canvas`);
  }

  get height(): number {
    return this.height_;
  }

  set height(value: number) {
    this.height_ = value;
    Logger.warn('RTSAScreen', 'set height', `Height set to ${value}, resizing canvas`);
  }

  resetMaxHold(): void {
    // To be implemented by subclasses if needed
  }

  resetMinHold(): void {
    // To be implemented by subclasses if needed
  }

  /**
   * Canvas Management
   */

  protected abstract resize(): void;

  /**
   * Static Utility Methods
   */

  static rgb2hex(rgb: number[]): string {
    return (
      '#' +
      rgb
        .map((x) => {
          const hex = x.toString(16);
          return hex.length === 1 ? '0' + hex : hex;
        })
        .join('')
    );
  }

  static getRandomRgb(i: number): string {
    const rgb = [255, 0, 0];
    if (i % 3 === 0) {
      rgb[0] = 255;
      rgb[1] = (i * 32) % 255;
      rgb[2] = (i * 64) % 255;
    } else if (i % 3 === 1) {
      rgb[0] = (i * 64) % 255;
      rgb[1] = (i * 32) % 255;
      rgb[2] = 255;
    } else if (i % 3 === 2) {
      rgb[0] = (i * 32) % 255;
      rgb[1] = 255;
      rgb[2] = (i * 64) % 255;
    } else {
      rgb[0] = 255;
      rgb[1] = 255;
      rgb[2] = 255;
    }
    return RTSAScreen.rgb2hex(rgb);
  }
}
