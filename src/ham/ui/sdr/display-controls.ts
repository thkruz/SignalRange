/**
 * @file display-controls - Pure logic behind the SDR program's trace and waterfall controls
 * @description Reference level, range, auto range, waterfall contrast and speed, colour map choice, pause, and the trace
 * modes (averaging over N frames, max hold, min hold, peak hold with decay). Nothing here touches the DOM or the
 * radio, so the same code serves the simulated receiver and the real-radio engine path.
 */
import { scaleBottomDbm } from './sdr-math';

export type ColourMapId = 'classic' | 'turbo' | 'viridis' | 'greyscale';

export const COLOUR_MAPS: ReadonlyArray<{ id: ColourMapId; label: string }> = [
  { id: 'classic', label: 'Classic' },
  { id: 'turbo', label: 'Turbo' },
  { id: 'viridis', label: 'Viridis' },
  { id: 'greyscale', label: 'Greyscale' },
];

/** Colour stops (position 0..1, r, g, b) per map */
export const COLOUR_STOPS: Record<ColourMapId, ReadonlyArray<readonly [number, number, number, number]>> = {
  classic: [
    [0, 0, 0, 12],
    [0.16, 4, 16, 92],
    [0.32, 10, 70, 200],
    [0.46, 0, 175, 235],
    [0.58, 40, 230, 120],
    [0.7, 245, 240, 40],
    [0.82, 255, 120, 20],
    [0.92, 230, 20, 20],
    [1, 255, 235, 235],
  ],
  turbo: [
    [0, 48, 18, 59],
    [0.13, 70, 107, 227],
    [0.25, 40, 188, 235],
    [0.38, 49, 241, 164],
    [0.5, 164, 252, 60],
    [0.63, 235, 208, 52],
    [0.75, 251, 128, 25],
    [0.88, 203, 42, 5],
    [1, 122, 4, 3],
  ],
  viridis: [
    [0, 68, 1, 84],
    [0.25, 59, 82, 139],
    [0.5, 33, 145, 140],
    [0.75, 94, 201, 98],
    [1, 253, 231, 37],
  ],
  greyscale: [
    [0, 0, 0, 0],
    [1, 255, 255, 255],
  ],
};

/** 256-entry table for a map, packed for a little-endian Uint32 view of ImageData (0xAABBGGRR) */
export function buildLut(map: ColourMapId): Uint32Array {
  const stops = COLOUR_STOPS[map];
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const n = i / 255;
    let k = 1;
    while (k < stops.length - 1 && stops[k][0] < n) {
      k++;
    }
    const [p0, r0, g0, b0] = stops[k - 1];
    const [p1, r1, g1, b1] = stops[k];
    const t = Math.max(0, Math.min(1, (n - p0) / (p1 - p0)));
    const r = Math.round(r0 + (r1 - r0) * t);
    const g = Math.round(g0 + (g1 - g0) * t);
    const b = Math.round(b0 + (b1 - b0) * t);
    lut[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }

  return lut;
}

export type TraceMode = 'live' | 'average' | 'max' | 'min';

export interface DisplaySettings {
  /** Fixed scale: top of the trace, dB, when `autoRange` is off */
  refDb: number;
  /** Fixed scale: dB between the bottom and the reference level */
  rangeDb: number;
  /** Follow the measured noise floor (the default) */
  autoRange: boolean;
  /** Waterfall contrast, 1 = as the scale; above 1 narrows the colour window around its middle */
  contrast: number;
  /** Waterfall speed as a multiple of the normal row rate */
  speed: number;
  colourMap: ColourMapId;
  paused: boolean;
  traceMode: TraceMode;
  /** Frames averaged in 'average' mode */
  averageCount: number;
}

export const DEFAULT_DISPLAY: Readonly<DisplaySettings> = {
  refDb: -40,
  rangeDb: 70,
  autoRange: true,
  contrast: 1,
  speed: 1,
  colourMap: 'classic',
  paused: false,
  traceMode: 'live',
  averageCount: 8,
};

export const RANGE_LIMITS = { min: 20, max: 120 } as const;
export const REF_LIMITS = { min: -160, max: 20 } as const;
export const CONTRAST_LIMITS = { min: 0.5, max: 4 } as const;
export const SPEED_LIMITS = { min: 0.1, max: 4 } as const;
export const AVERAGE_LIMITS = { min: 2, max: 64 } as const;

const AUTO_RANGE_DB = 70;
const AUTO_WF_BELOW_FLOOR_DB = 9;
const AUTO_WF_RANGE_DB = 65;

export function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
}

/** Trace scale: bottom level and span in dB. Auto follows the noise floor; manual uses the reference level and range. */
export function traceScale(floorDbm: number, s: DisplaySettings): { bottom: number; range: number } {
  if (s.autoRange) {
    return { bottom: scaleBottomDbm(floorDbm), range: AUTO_RANGE_DB };
  }
  const range = clamp(s.rangeDb, RANGE_LIMITS.min, RANGE_LIMITS.max);

  return { bottom: clamp(s.refDb, REF_LIMITS.min, REF_LIMITS.max) - range, range };
}

/** Colour window of the waterfall (`lo`..`hi` dB). Contrast narrows it around its middle: weak signals stand out. */
export function waterfallWindow(floorDbm: number, s: DisplaySettings): { lo: number; hi: number } {
  let lo: number;
  let width: number;
  if (s.autoRange) {
    lo = floorDbm - AUTO_WF_BELOW_FLOOR_DB;
    width = AUTO_WF_RANGE_DB;
  } else {
    const t = traceScale(floorDbm, s);
    lo = t.bottom;
    width = t.range;
  }
  const mid = lo + width / 2;
  const w = width / clamp(s.contrast, CONTRAST_LIMITS.min, CONTRAST_LIMITS.max);

  return { lo: mid - w / 2, hi: mid + w / 2 };
}

/** Reference level and range that frame a trace the way auto range would, for switching from auto to manual without a jump */
export function manualFromAuto(floorDbm: number): { refDb: number; rangeDb: number } {
  const bottom = scaleBottomDbm(floorDbm);

  return { refDb: bottom + AUTO_RANGE_DB, rangeDb: AUTO_RANGE_DB };
}

/** Waterfall rows to add this frame: accumulates `speed` times the normal rate, never more than `cap` banked */
export function rowDebtAfter(debt: number, dtS: number, rowsPerS: number, speed: number, cap = 3): number {
  return Math.min(cap, debt + dtS * rowsPerS * clamp(speed, SPEED_LIMITS.min, SPEED_LIMITS.max));
}

/**
 * Trace post-processing over the synthesiser's own trace: live (pass through), a mean of the last N frames, max hold or
 * min hold. Held values never decay; `clear()` restarts them. Peak hold (with decay) stays in the panel.
 */
export class TraceModes {
  private sum_: Float64Array;
  private ring_: Float32Array[] = [];
  private head_ = 0;
  private ringLen_ = 0;
  private count_ = 0;
  private held_: Float32Array;
  private heldMode_: TraceMode = 'live';
  readonly out: Float32Array;

  constructor(readonly bins: number) {
    this.sum_ = new Float64Array(bins);
    this.held_ = new Float32Array(bins);
    this.out = new Float32Array(bins);
  }

  get empty(): boolean {
    return this.count_ === 0;
  }

  /** Forget everything (view change, clear button) */
  clear(): void {
    this.sum_.fill(0);
    this.ring_ = [];
    this.head_ = 0;
    this.count_ = 0;
    this.heldMode_ = 'live';
  }

  /** Feed one frame in dB; `out` then holds the trace to draw */
  update(src: Float32Array, mode: TraceMode, averageCount: number): void {
    const n = this.bins;
    if (mode === 'live') {
      this.out.set(src);
      this.clear();

      return;
    }
    if (mode === 'average') {
      const len = Math.round(clamp(averageCount, AVERAGE_LIMITS.min, AVERAGE_LIMITS.max));
      if (this.ringLen_ !== len) {
        this.ringLen_ = len;
        // New length: restart with the current frame
        this.sum_.fill(0);
        this.ring_ = [];
        this.head_ = 0;
        this.count_ = 0;
      }
      let slot = this.ring_[this.head_];
      if (this.count_ === len && slot) {
        for (let i = 0; i < n; i++) {
          this.sum_[i] -= slot[i];
        }
      } else {
        slot = new Float32Array(n);
        this.ring_[this.head_] = slot;
        this.count_++;
      }
      // Average in the power domain, then back to dB, as a spectrum analyser does
      for (let i = 0; i < n; i++) {
        slot[i] = 10 ** (src[i] / 10);
        this.sum_[i] += slot[i];
        this.out[i] = 10 * Math.log10(Math.max(this.sum_[i] / this.count_, 1e-30));
      }
      this.head_ = (this.head_ + 1) % len;
      this.heldMode_ = 'average';

      return;
    }
    if (this.heldMode_ !== mode || this.count_ === 0) {
      this.held_.set(src);
      this.count_ = 1;
      this.heldMode_ = mode;
    } else if (mode === 'max') {
      for (let i = 0; i < n; i++) {
        if (src[i] > this.held_[i]) {
          this.held_[i] = src[i];
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        if (src[i] < this.held_[i]) {
          this.held_[i] = src[i];
        }
      }
    }
    this.out.set(this.held_);
  }
}
