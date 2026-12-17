/**
 * @file waterfall-raster - Scrolling SDR waterfall on an offscreen canvas
 * @description A ring buffer of rows (one display bin per pixel column, one row per pixel line) with a perceptual SDR
 * colour map (dark blue floor, cyan and green, yellow, red, white at the top). New rows are written with one
 * `putImageData` of a reused buffer; the visible picture is drawn with two `drawImage` calls, newest row at the top.
 * A pan shifts every stored row sideways by the frequency change (fractional shifts are resampled by drawImage);
 * columns that scroll in were never observed and stay blank, like history before the program started.
 */

/** Colour stops (position 0..1, rgb) of the waterfall map */
const STOPS: ReadonlyArray<[number, number, number, number]> = [
  [0, 0, 0, 12],
  [0.16, 4, 16, 92],
  [0.32, 10, 70, 200],
  [0.46, 0, 175, 235],
  [0.58, 40, 230, 120],
  [0.7, 245, 240, 40],
  [0.82, 255, 120, 20],
  [0.92, 230, 20, 20],
  [1, 255, 235, 235],
];

/** Background of history that was never observed */
export const WATERFALL_BLANK = '#000008';

/** 256-entry colour table packed for a little-endian Uint32 view of ImageData (0xAABBGGRR) */
export function waterfallLut(): Uint32Array {
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const n = i / 255;
    let k = 1;
    while (k < STOPS.length - 1 && STOPS[k][0] < n) {
      k++;
    }
    const [p0, r0, g0, b0] = STOPS[k - 1];
    const [p1, r1, g1, b1] = STOPS[k];
    const t = Math.max(0, Math.min(1, (n - p0) / (p1 - p0)));
    const r = Math.round(r0 + (r1 - r0) * t);
    const g = Math.round(g0 + (g1 - g0) * t);
    const b = Math.round(b0 + (b1 - b0) * t);
    lut[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }

  return lut;
}

/** RGB of a level on the waterfall map (`lo`..`hi` dBm) */
export function waterfallRgb(dbm: number, lo: number, hi: number, lut = waterfallLut()): [number, number, number] {
  const i = Math.max(0, Math.min(255, Math.round(((dbm - lo) / (hi - lo)) * 255)));
  const v = lut[i];

  return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];
}

const LUT = waterfallLut();

export class WaterfallRaster {
  /** Rows written since the last clear (capped at the capacity) */
  rows = 0;
  private canvas_: HTMLCanvasElement | null = null;
  private g_: CanvasRenderingContext2D | null = null;
  private scratch_: HTMLCanvasElement | null = null;
  private img_: ImageData | null = null;
  private px_: Uint32Array | null = null;
  /** Ring index of the newest row */
  private head_ = 0;
  /** Colours for rows pushed from now on (rows already drawn keep theirs) */
  private lut_: Uint32Array = LUT;

  constructor(
    readonly width: number,
    readonly capacity = 600
  ) {}

  private ensure_(): boolean {
    if (this.g_) {
      return true;
    }
    try {
      const c = document.createElement('canvas');
      c.width = this.width;
      c.height = this.capacity;
      const g = c.getContext('2d');
      if (!g) {
        return false;
      }
      g.fillStyle = WATERFALL_BLANK;
      g.fillRect(0, 0, this.width, this.capacity);
      this.canvas_ = c;
      this.g_ = g;
      this.img_ = g.createImageData(this.width, 1);
      this.px_ = new Uint32Array(this.img_.data.buffer);
    } catch {
      return false;
    }

    return true;
  }

  /** Choose the colour map for new rows */
  setLut(lut: Uint32Array): void {
    this.lut_ = lut;
  }

  /** Add the newest row (dBm per display bin) mapped onto `lo`..`hi` */
  push(rowDb: Float32Array, lo: number, hi: number): void {
    this.rows = Math.min(this.capacity, this.rows + 1);
    if (!this.ensure_() || !this.img_ || !this.px_ || !this.g_) {
      return;
    }
    const k = 255 / (hi - lo);
    const px = this.px_;
    const lut = this.lut_;
    for (let x = 0; x < this.width; x++) {
      let i = ((rowDb[x] - lo) * k) | 0;
      if (i < 0) {
        i = 0;
      } else if (i > 255) {
        i = 255;
      }
      px[x] = lut[i];
    }
    this.head_ = (this.head_ + this.capacity - 1) % this.capacity;
    this.g_.putImageData(this.img_, 0, this.head_);
  }

  /** Move every stored row right by `bins` display bins (negative: left); exposed columns go blank */
  shift(bins: number): void {
    if (bins === 0 || !this.g_ || !this.canvas_) {
      return;
    }
    if (Math.abs(bins) >= this.width) {
      this.clear();

      return;
    }
    if (!this.scratch_) {
      this.scratch_ = document.createElement('canvas');
      this.scratch_.width = this.width;
      this.scratch_.height = this.capacity;
    }
    const sg = this.scratch_.getContext('2d');
    if (!sg) {
      return;
    }
    sg.clearRect(0, 0, this.width, this.capacity);
    sg.drawImage(this.canvas_, 0, 0);
    const g = this.g_;
    g.fillStyle = WATERFALL_BLANK;
    g.fillRect(0, 0, this.width, this.capacity);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.scratch_, bins, 0);
  }

  clear(): void {
    this.rows = 0;
    this.head_ = 0;
    if (this.g_) {
      this.g_.fillStyle = WATERFALL_BLANK;
      this.g_.fillRect(0, 0, this.width, this.capacity);
    }
  }

  /** Draw the newest `rowsShown` rows, newest at the top, scaled into the rectangle */
  draw(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rowsShown: number): void {
    const c = this.canvas_;
    const n = Math.min(rowsShown, this.capacity);
    if (!c || n <= 0) {
      return;
    }
    const rowH = h / n;
    const first = Math.min(n, this.capacity - this.head_);
    g.imageSmoothingEnabled = false;
    g.drawImage(c, 0, this.head_, this.width, first, x, y, w, first * rowH);
    if (first < n) {
      g.drawImage(c, 0, 0, this.width, n - first, x, y + first * rowH, w, (n - first) * rowH);
    }
  }
}
