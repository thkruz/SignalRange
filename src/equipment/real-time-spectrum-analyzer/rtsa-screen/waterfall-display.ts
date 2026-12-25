import { RealTimeSpectrumAnalyzer, RealTimeSpectrumAnalyzerState } from '@app/equipment/real-time-spectrum-analyzer/real-time-spectrum-analyzer';
import { SpectrumDataProcessor } from '@app/equipment/real-time-spectrum-analyzer/spectrum-data-processor';
import { WATERFALL_BLANK, WaterfallRaster, waterfallLut } from '@app/ham/ui/sdr/waterfall-raster';
import { Rng } from '@app/simulation/rng';
import { Hertz } from '@app/types';
import { RTSAScreen } from './rtsa-screen';

/** Seeded draws for this module (see simulation/rng.ts). */
const random = (): number => Rng.stream('display:waterfall').next();

/** Bends the color map down so the noise floor stays dark blue and a signal stands out */
const FLOOR_BIAS = 1.6;

/** The receiver's color map with the floor held down, packed for the raster */
const LUT: Uint32Array = (() => {
  const base = waterfallLut();

  return base.map((_, i) => base[Math.round((i / 255) ** FLOOR_BIAS * 255)]);
})();

/**
 * The analyzer's waterfall. A sweep writes one row of pixels into a ring (WaterfallRaster, shared with the software
 * radio) and the picture is two copies of that ring, so its cost does not grow with the height of the picture. The levels
 * are kept in dBm, so a new Min Amp or Max Amp colors the old rows again.
 */
export class WaterfallDisplay extends RTSAScreen {
  private running: boolean = false;
  private lastRowTime_: number = 0;
  /** A row or a new size is waiting to be drawn */
  private isDirty_: boolean = true;
  private isSizeStale_: boolean = true;
  private resizeObserver_: ResizeObserver | null = null;

  // Data processor reference (shared data source)
  private readonly dataProcessor: SpectrumDataProcessor;

  private readonly raster_: WaterfallRaster;
  /** Level of every cell, dBm, one row after another; the newest is `head_` and age goes up from there */
  private readonly levels_: Float32Array;
  private readonly rowCount_: number;
  private head_: number = 0;
  /** Rows shown: one for each CSS pixel, so none is skipped or doubled */
  private rowsShown_: number;

  minFreq: Hertz = 0 as Hertz;
  maxFreq: Hertz = 0 as Hertz;

  /** The amplitude window the stored rows are colored for */
  cacheMaxDb: number = 0;
  cacheMinDb: number = 0;

  constructor(canvas: HTMLCanvasElement, specA: RealTimeSpectrumAnalyzer, dataProcessor: SpectrumDataProcessor, width: number, height: number) {
    super(canvas, specA, width, height);

    this.dataProcessor = dataProcessor;
    this.rowCount_ = height;
    this.rowsShown_ = height;
    this.raster_ = new WaterfallRaster(width, height);
    this.raster_.setLut(LUT);
    this.levels_ = new Float32Array(width * height).fill(WaterfallDisplay.NO_DATA_DB);
    this.cacheMinDb = specA.state.minAmplitude;
    this.cacheMaxDb = specA.state.maxAmplitude;

    this.observeResize();

    setTimeout(() => {
      this.running = true;
    }, random() * 1000);
  }

  /** Size the bitmap to the element again whenever its box changes. Idempotent. */
  observeResize(): void {
    this.isSizeStale_ = true;
    if (this.resizeObserver_ || typeof ResizeObserver === 'undefined') {
      return;
    }
    this.resizeObserver_ = new ResizeObserver(() => {
      this.isSizeStale_ = true;
    });
    this.resizeObserver_.observe(this.canvas);
  }

  dispose(): void {
    this.resizeObserver_?.disconnect();
    this.resizeObserver_ = null;
  }

  /**
   * A retune (new centre or span) starts a fresh waterfall, as an analyzer
   * does: the old rows were taken on another frequency axis, and at a narrow
   * span's slow sweep (one row per 0.8 s at 3 Hz RBW) they took minutes to
   * scroll out, so a 2 kHz view of a CW line showed the previous wide span's
   * noise, 50 dB hotter in its wider RBW, as solid yellow (nats-r3-s19-F1)
   */
  public setFrequencyRange(minFreq: Hertz, maxFreq: Hertz): void {
    const isRetune = this.maxFreq > 0 && (minFreq !== this.minFreq || maxFreq !== this.maxFreq);
    this.minFreq = minFreq;
    this.maxFreq = maxFreq;
    if (isRetune) {
      this.clear();
    }
  }

  /** Forget every row: the screen goes dark until the next sweep */
  public clear(): void {
    this.levels_.fill(WaterfallDisplay.NO_DATA_DB);
    this.raster_.clear();
    this.isDirty_ = true;
  }

  /** Below any amplitude window: no sweep has written this row */
  static readonly NO_DATA_DB = -1000;

  /** Levels of the row `age` sweeps old (0 is the newest), dBm */
  public rowLevels(age: number): Float32Array {
    const row = (this.head_ + age) % this.rowCount_;

    return this.levels_.subarray(row * this.width, (row + 1) * this.width);
  }

  public update(): void {
    if (this.specA.state.isPaused || !this.running) {
      return;
    }
    const { minAmplitude, maxAmplitude } = this.specA.state;
    if (this.cacheMaxDb !== maxAmplitude || this.cacheMinDb !== minAmplitude) {
      this.cacheMaxDb = maxAmplitude;
      this.cacheMinDb = minAmplitude;
      this.recolor_();
    }

    // One row per trace: the acquisition time for the RBW, capped (see traceIntervalMs). A row is taken unseen too.
    const now = Date.now();
    if (now - this.lastRowTime_ > this.specA.traceIntervalMs) {
      this.lastRowTime_ = now;
      this.head_ = (this.head_ + this.rowCount_ - 1) % this.rowCount_;
      const row = this.rowLevels(0);
      row.set(this.dataProcessor.combinedData.subarray(0, this.width));
      this.raster_.push(row, minAmplitude, maxAmplitude);
      this.isDirty_ = true;
    }
  }

  /** Color the stored rows for the amplitude window in use */
  private recolor_(): void {
    const taken = this.raster_.rows;
    this.raster_.clear();
    for (let age = taken - 1; age >= 0; age--) {
      this.raster_.push(this.rowLevels(age), this.cacheMinDb, this.cacheMaxDb);
    }
    this.isDirty_ = true;
  }

  public draw(): void {
    if (this.specA.state.isPaused || !this.running || !this.isSeen) {
      return;
    }
    if (this.isSizeStale_) {
      this.syncCanvasSize_();
    }
    if (!this.isDirty_) {
      return;
    }
    const { width, height } = this.canvas;
    // The spectral plot scales the context of the canvas both share
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.globalAlpha = 1;
    this.ctx.fillStyle = WATERFALL_BLANK;
    this.ctx.fillRect(0, 0, width, height);
    this.raster_.draw(this.ctx, 0, 0, width, height, this.rowsShown_);
    this.isDirty_ = false;
  }

  /** The canvas shows something else (the spectral plot in single-screen mode): draw it all again */
  invalidate(): void {
    this.isDirty_ = true;
    this.isSizeStale_ = true;
  }

  /** Match the bitmap to the element's CSS box x devicePixelRatio */
  private syncCanvasSize_(): void {
    const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const cssWidth = this.canvas.clientWidth || this.width;
    const cssHeight = this.canvas.clientHeight || this.height;
    const bitmapWidth = Math.max(1, Math.round(cssWidth * dpr));
    const bitmapHeight = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== bitmapWidth || this.canvas.height !== bitmapHeight) {
      this.canvas.width = bitmapWidth;
      this.canvas.height = bitmapHeight;
    }
    this.rowsShown_ = Math.max(1, Math.min(this.rowCount_, Math.round(cssHeight)));
    this.isSizeStale_ = false;
    this.isDirty_ = true;
  }

  /** Color of a level in the amplitude window of `state`, as the waterfall paints it */
  static amplitudeToColorRGB(amplitude: number, state: RealTimeSpectrumAnalyzerState): [number, number, number] {
    const { minAmplitude, maxAmplitude } = state;
    const norm = maxAmplitude > minAmplitude ? (amplitude - minAmplitude) / (maxAmplitude - minAmplitude) : 0;
    const packed = LUT[Math.max(0, Math.min(255, Math.floor(norm * 255)))];

    return [packed & 255, (packed >>> 8) & 255, (packed >>> 16) & 255];
  }

  /** The element sets the size (see syncCanvasSize_) */
  protected override resize(): void {
    this.isSizeStale_ = true;
  }
}
