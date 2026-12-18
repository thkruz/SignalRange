/**
 * @file sdr-math - Pure helpers for the SignalBench receiver view
 * @description Frequency to pixel mapping, digit stepping, typed-frequency parsing, receive-filter edge drags,
 * the re-centre rule for tuning inside the displayed span, and waterfall realignment when the view pans.
 * No DOM: everything here runs in vitest.
 */

import { sMeterFromDbm } from '@rftk';

/** The frequency range the spectrum shows */
export interface SdrView {
  /** Display centre, Hz */
  centerHz: number;
  /** Display span, Hz */
  spanHz: number;
}

/** Lowest receive filter a drag can make, Hz */
export const MIN_FILTER_HZ = 200;
/** Fraction of the span kept clear at each side: tuning closer than this to an edge re-centres the display */
export const RECENTRE_MARGIN = 0.02;

/** Pixel x (0..widthPx) of a frequency */
export function hzToX(hz: number, view: SdrView, widthPx: number): number {
  return ((hz - (view.centerHz - view.spanHz / 2)) / view.spanHz) * widthPx;
}

/** Frequency at pixel x (0..widthPx) */
export function xToHz(x: number, view: SdrView, widthPx: number): number {
  return view.centerHz - view.spanHz / 2 + (x / Math.max(widthPx, 1)) * view.spanHz;
}

/** Round to a tuning step (Hz) */
export function snapHz(hz: number, stepHz: number): number {
  return Math.round(hz / stepHz) * stepHz;
}

/** Step one digit of a frequency: `place` is 1e6 for the MHz units digit, `dir` +1 or -1. Never below zero. */
export function stepDigit(hz: number, place: number, dir: 1 | -1): number {
  return Math.max(0, Math.round(hz) + dir * place);
}

/** Digit at `place` (1e8 .. 1) of a frequency in Hz */
export function digitAt(hz: number, place: number): number {
  return Math.floor(Math.round(hz) / place) % 10;
}

/**
 * Parse what an operator types into a frequency, Hz. Accepts "146.55", "146,550", "146.550 MHz", "146550 kHz",
 * "146550000 Hz" and bare numbers: a bare number under 3000 is MHz, under 3 000 000 kHz, otherwise Hz.
 * Returns null for anything else.
 */
export function parseTypedFrequency(text: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*(mhz|khz|hz|m|k)?\s*$/iu.exec(text);
  if (!m) return null;
  const v = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return null;
  const unit = (m[2] ?? '').toLowerCase();
  let hz: number;
  if (unit === 'mhz' || unit === 'm') hz = v * 1e6;
  else if (unit === 'khz' || unit === 'k') hz = v * 1e3;
  else if (unit === 'hz') hz = v;
  else if (v < 3000) hz = v * 1e6;
  else if (v < 3e6) hz = v * 1e3;
  else hz = v;

  return Math.round(hz);
}

/** Distance from the carrier to the near edge of a sideband passband, Hz (the engine's receive chain starts there: `channelHalfWidthHz`) */
export const SIDEBAND_OFFSET_HZ = 300;

/** Which side of the tuned frequency a mode listens on in the wideband engine (`demodModeFor`: USB, FT8 and PKT are received as USB) */
export type SidebandSide = 'upper' | 'lower' | 'centred';

/** Side a mode is received on. CW, AM and FM are centred on the tuned frequency (CW is heard at the pitch, the carrier stays in the middle). */
export function sidebandOf(mode: string | undefined): SidebandSide {
  switch (mode) {
    case 'USB':
    case 'FT8':
    case 'PKT':
      return 'upper';
    case 'LSB':
      return 'lower';
    default:
      return 'centred';
  }
}

/**
 * Lower and upper edge of the receive passband, Hz. Without `side` (or 'centred') the filter is centred on the tuned
 * frequency. 'upper' (USB) runs from carrier + 300 Hz up by the filter width, 'lower' (LSB) is the mirror image.
 */
export function passbandEdges(vfoHz: number, filterHz: number, side: SidebandSide = 'centred', offsetHz: number = SIDEBAND_OFFSET_HZ): [number, number] {
  if (side === 'upper') return [vfoHz + offsetHz, vfoHz + offsetHz + filterHz];
  if (side === 'lower') return [vfoHz - offsetHz - filterHz, vfoHz - offsetHz];

  return [vfoHz - filterHz / 2, vfoHz + filterHz / 2];
}

/**
 * New filter width when the draggable passband edge is dragged to `edgeHz`. Centred: the filter stays centred on the VFO
 * and either edge sets twice the distance. Sideband: the inner edge is fixed 300 Hz from the carrier, the outer edge sets the width.
 */
export function filterFromEdgeDrag(vfoHz: number, edgeHz: number, maxHz: number, stepHz = 100, side: SidebandSide = 'centred', offsetHz: number = SIDEBAND_OFFSET_HZ): number {
  let raw: number;
  if (side === 'upper') raw = edgeHz - vfoHz - offsetHz;
  else if (side === 'lower') raw = vfoHz - offsetHz - edgeHz;
  else raw = 2 * Math.abs(edgeHz - vfoHz);

  return Math.max(MIN_FILTER_HZ, Math.min(maxHz, snapHz(raw, stepHz)));
}

/** What a pointer press over the spectrum grabs */
export type SdrGrab = 'low-edge' | 'high-edge' | 'vfo' | 'none';

/**
 * Hit test at pixel x: filter edges win within `tolPx`, then the passband body (VFO); outside it nothing. In a sideband
 * mode only the outer edge is a handle, and the body also covers the gap back to the carrier so the carrier line grabs the VFO.
 */
export function hitTest(
  x: number,
  vfoHz: number,
  filterHz: number,
  view: SdrView,
  widthPx: number,
  tolPx = 6,
  side: SidebandSide = 'centred',
  offsetHz: number = SIDEBAND_OFFSET_HZ
): SdrGrab {
  const [lo, hi] = passbandEdges(vfoHz, filterHz, side, offsetHz);
  const xl = hzToX(lo, view, widthPx);
  const xh = hzToX(hi, view, widthPx);
  const xv = hzToX(vfoHz, view, widthPx);
  // When the passband is only a few pixels wide, grabbing it moves the VFO; edges need room to tell apart
  if (xh - xl >= 3 * tolPx) {
    if (side !== 'upper' && Math.abs(x - xl) <= tolPx) return 'low-edge';
    if (side !== 'lower' && Math.abs(x - xh) <= tolPx) return 'high-edge';
  }
  const bodyL = Math.min(xl, xv);
  const bodyH = Math.max(xh, xv);
  const pad = Math.max(0, (2 * tolPx - (bodyH - bodyL)) / 2);
  if (x >= bodyL - pad && x <= bodyH + pad) return 'vfo';

  return 'none';
}

/** Frequency under pixel x, held inside the displayed range */
export function pointerHz(x: number, view: SdrView, widthPx: number): number {
  const lo = view.centerHz - view.spanHz / 2;

  return Math.max(lo, Math.min(lo + view.spanHz, xToHz(x, view, widthPx)));
}

/**
 * Trace level at a frequency, linearly interpolated between bin centres (bin i covers the span slice i of n). Null for an
 * empty trace or a frequency outside the view. Beyond the first and last bin centre the end value holds.
 */
export function levelAt(trace: ArrayLike<number>, hz: number, view: SdrView): number | null {
  const n = trace.length;
  const lo = view.centerHz - view.spanHz / 2;
  if (n === 0 || !(view.spanHz > 0) || hz < lo || hz > lo + view.spanHz) return null;
  const pos = ((hz - lo) / view.spanHz) * n - 0.5;
  if (pos <= 0) return trace[0];
  if (pos >= n - 1) return trace[n - 1];
  const i = Math.floor(pos);
  const t = pos - i;

  return trace[i] + (trace[i + 1] - trace[i]) * t;
}

/** Cursor frequency label, MHz with enough digits for the span: 1 kHz resolution from 1 MHz, 100 Hz from 100 kHz, 10 Hz from 10 kHz, 1 Hz below */
export function formatCursorFrequency(hz: number, spanHz: number): string {
  const decimals = spanHz >= 1e6 ? 3 : spanHz >= 1e5 ? 4 : spanHz >= 1e4 ? 5 : 6;

  return `${formatMHz(hz, decimals)} MHz`;
}

/** Age of a waterfall row for the cursor read-out: "4 s ago", "1 m 05 s ago" */
export function formatAge(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s ago`;

  return `${Math.floor(s / 60)} m ${String(s % 60).padStart(2, '0')} s ago`;
}

/** Seconds since waterfall row `rowIndex` (0 = newest) was received, or null when the row has no time */
export function rowAgeS(rowTimesMs: readonly number[], rowIndex: number, nowMs: number): number | null {
  const t = rowTimesMs[Math.floor(rowIndex)];

  return t === undefined ? null : Math.max(0, (nowMs - t) / 1000);
}

/**
 * Display centre after tuning to `vfoHz`. Inside the displayed span (less a small margin) the centre stays put so the
 * spectrum and waterfall stay still while the passband moves; outside it, or with centre tuning on, the view
 * re-centres on the new frequency.
 */
export function centreAfterTune(view: SdrView, vfoHz: number, centreTuning = false): number {
  if (centreTuning) return vfoHz;
  const half = view.spanHz / 2 - view.spanHz * RECENTRE_MARGIN;

  return Math.abs(vfoHz - view.centerHz) <= half ? view.centerHz : vfoHz;
}

/**
 * Shift a waterfall row so it lines up with a view that moved by `deltaHz` (positive = the view moved up in frequency).
 * Bins that scroll in from outside the old range are filled with `fill`. Same length as the input.
 */
export function realignRow(row: Float32Array, deltaHz: number, spanHz: number, fill: number): Float32Array {
  const n = row.length;
  const shift = Math.round((deltaHz / spanHz) * n);
  const out = new Float32Array(n).fill(fill);
  for (let i = 0; i < n; i++) {
    const j = i + shift;
    if (j >= 0 && j < n) out[i] = row[j];
  }

  return out;
}

/**
 * Waterfall history. Rows stay as long as the observed range (centre and span) is unchanged, so tuning, filter, volume
 * and squelch changes keep the picture. A pan by a whole number of bins shifts history; a span or bin-count change clears it.
 * One row per simulation second: a second row in the same second replaces the newest (a retune redraws the trace at once
 * without adding history).
 */
export class WaterfallHistory {
  rows: Float32Array[] = [];
  /** Bumped on every change; `lastOp` says whether the newest row was added, replaced, or the history rebuilt */
  rev = 0;
  lastOp: 'push' | 'replace' | 'reset' = 'reset';
  private view_: SdrView | null = null;
  private lastSecond_ = Number.NaN;

  constructor(readonly maxRows = 400) {}

  push(row: Float32Array, view: SdrView, second: number, fill: number): void {
    const v = this.view_;
    const before = this.rows;
    if (!v || v.spanHz !== view.spanHz || (this.rows[0] && this.rows[0].length !== row.length)) this.rows = [];
    else if (v.centerHz !== view.centerHz) {
      const bins = ((view.centerHz - v.centerHz) / view.spanHz) * row.length;
      this.rows = Math.abs(bins - Math.round(bins)) < 0.05 && Math.abs(bins) < row.length ? this.rows.map((r) => realignRow(r, view.centerHz - v.centerHz, view.spanHz, fill)) : [];
    }
    this.view_ = { ...view };
    const kept = this.rows === before;
    if (second === this.lastSecond_ && this.rows.length > 0) {
      this.rows[0] = row.slice();
      this.lastOp = kept ? 'replace' : 'reset';
    } else {
      this.rows.unshift(row.slice());
      if (this.rows.length > this.maxRows) this.rows.pop();
      this.lastOp = kept ? 'push' : 'reset';
    }
    this.lastSecond_ = second;
    this.rev++;
  }

  clear(): void {
    this.rows = [];
    this.view_ = null;
    this.lastSecond_ = Number.NaN;
    this.lastOp = 'reset';
    this.rev++;
  }
}

/** S-units for a VHF/UHF receiver (S9 = -93 dBm, 6 dB per S-unit; IARU Region 1 recommendation) */
export function sUnits(dbm: number): string {
  // rftk throws on a non-finite level; the S-meter text for those keeps the old arithmetic
  if (!Number.isFinite(dbm)) return dbm > 0 ? 'S9+Infinity' : dbm < 0 ? 'S0' : 'SNaN';
  const m = sMeterFromDbm({ powerDbm: dbm, band: 'vhf' });
  if (m.dbOverS9 > 0 || m.sUnits >= 9) {
    const over = Math.round(m.dbOverS9 / 10) * 10;

    return over > 0 ? `S9+${over}` : 'S9';
  }

  return `S${Math.max(0, Math.floor(m.sUnits))}`;
}

/** Bottom of the display scale for a noise floor (dBm per bin): 10 dB of room below it, on a 5 dB grid so it does not jitter */
export function scaleBottomDbm(floorDbm: number): number {
  return Math.floor((floorDbm - 10) / 5) * 5;
}

/** Human frequency label: "146.550 000 MHz" style is too long for the scale, so the scale uses MHz to 3 decimals or kHz offsets */
export function formatMHz(hz: number, decimals = 4): string {
  return (hz / 1e6).toFixed(decimals);
}

/** Span label, "100 kHz" or "1 MHz" */
export function formatSpan(hz: number): string {
  return hz >= 1e6 ? `${hz / 1e6} MHz` : `${hz / 1e3} kHz`;
}

/** Filter label, "15 kHz", "12.5 kHz", "500 Hz" */
export function formatFilter(hz: number): string {
  return hz >= 1000 ? `${Number((hz / 1000).toFixed(1))} kHz` : `${hz} Hz`;
}

/** A tidy grid step for frequency labels across a span: about 5 to 10 labels */
export function gridStepHz(spanHz: number): number {
  const raw = spanHz / 8;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= raw) return k * p;

  return 10 * p;
}
