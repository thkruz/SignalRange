/**
 * @file sdr-live-readout - What the bench laptop's screen shows of the running SDR program
 * @description The SDR program (sdr-app.ts) registers one source while it has a receiver; the bench scene polls it a few
 * times a second to draw a small trace and a signal meter on the laptop prop. It reads the engine's existing spectrum and
 * meter data, so there is no second receiver. Only the sandbox registers a source (the bench's antenna sets every
 * station's level there); every other scenario keeps the laptop's painted screen.
 */

/** dBFS at the bottom and the top of the trace on the laptop screen (fixed, so a level change is visible, never rescaled) */
import { ScenarioManager } from '@app/scenario-manager';

export const LIVE_TRACE_FLOOR_DBFS = -100;
export const LIVE_TRACE_TOP_DBFS = -20;
/** Points in the trace and the span it covers around the tuned frequency */
export const LIVE_TRACE_POINTS = 48;
export const LIVE_TRACE_SPAN_HZ = 400_000;

export interface LiveReadout {
  /** False while the engine is not receiving: the laptop shows "SDR not running" */
  running: boolean;
  tunedMHz: number;
  /** Power in the receive filter, dBFS (the SDR program's signal meter); null before the first reading */
  levelDbfs: number | null;
  /** Spectrum around the tuned frequency, dBFS per point, left to right (empty when not running) */
  traceDbfs: readonly number[];
}

export type LiveReadoutSource = () => LiveReadout;

/** True where the scenario lets the bench's antenna set the station levels (the sandbox): the laptop prop then carries the live screen */
export function liveReadoutWanted(): boolean {
  const sim = ScenarioManager.getInstance().settings.hamSimulatedRadio;

  return source_ !== null || sim?.antennaModel === true || sim?.scene !== undefined;
}

let source_: LiveReadoutSource | null = null;
let listeners_: (() => void)[] = [];

/** The SDR program sets its source when it has a receiver and clears it (null) when it goes away */
export function setLiveReadoutSource(s: LiveReadoutSource | null): void {
  if (source_ === s) return;
  source_ = s;
  for (const l of listeners_) l();
}

export function liveReadoutSource(): LiveReadoutSource | null {
  return source_;
}

/** Called when a source is set or cleared (the bench redraws the laptop prop) */
export function onLiveReadoutSourceChange(fn: () => void): () => void {
  listeners_.push(fn);

  return () => {
    listeners_ = listeners_.filter((l) => l !== fn);
  };
}

/** Linear power per bin (full scale = 1) to dBFS, with the floor the bin value never goes under */
export function powerToDbfs(linear: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < linear.length; i++) out.push(10 * Math.log10(Math.max(linear[i] as number, 1e-14)));

  return out;
}

/** Trace points ("x,y x,y ...") for an SVG polyline in a box: dBFS clipped to the fixed range, top = LIVE_TRACE_TOP_DBFS */
export function tracePoints(dbfs: readonly number[], x: number, y: number, w: number, h: number): string {
  if (dbfs.length < 2) return '';
  const span = LIVE_TRACE_TOP_DBFS - LIVE_TRACE_FLOOR_DBFS;

  return dbfs
    .map((v, i) => {
      const f = Math.min(1, Math.max(0, (v - LIVE_TRACE_FLOOR_DBFS) / span));

      return `${(x + (i / (dbfs.length - 1)) * w).toFixed(1)},${(y + (1 - f) * h).toFixed(1)}`;
    })
    .join(' ');
}

/** The meter's words: "-16 dBFS" */
export function meterText(levelDbfs: number | null): string {
  return levelDbfs === null ? '-- dBFS' : `${levelDbfs.toFixed(0)} dBFS`;
}
