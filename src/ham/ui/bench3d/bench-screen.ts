/**
 * @file bench-screen - What the laptop on the 3D bench shows
 * @description A small copy of the SDR program's display, painted from the running receive engine. Without a powered
 * receiver it says so, and nothing is drawn as a signal that the engine does not hear now.
 */

import type { HamStationManager } from '@app/ham/ham-station-manager';
import { rxTunedHz } from '@app/ham/radio/radio-settings';
import { sdrEngine } from '@app/sdr/engine/engine-client';
import { LIVE_TRACE_FLOOR_DBFS, LIVE_TRACE_TOP_DBFS, powerToDbfs } from '../bench/sdr-live-readout';
import { SpectrumPanel } from '../panels/spectrum-panel';
import type { BenchPartInput } from './bench-layout-3d';

/** How often the screen is looked at again, ms */
export const SCREEN_EVERY_MS = 250;

export type ScreenShows = 'off' | 'no-receiver' | 'idle' | 'live';

const [W, H] = [1024, 640];
const BAR = 64;
const TRACE = 230;
const FALL = BAR + TRACE;
const ROW = 8;
const POINTS = 256;

export class BenchScreen {
  readonly canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  shows: ScreenShows = 'off';
  private said_ = '';
  private seq_ = -1;

  /** True when the picture changed */
  paint(manager: HamStationManager, parts: readonly BenchPartInput[]): boolean {
    const g = this.canvas.getContext('2d');
    if (!g) return false;
    const isOn = parts.some((p) => p.kind === 'laptop' && p.isOn);
    const receiver = parts.find((p) => p.kind === 'sdr' && p.isOn);
    const radio = receiver && manager.radio(receiver.id);
    const engine = sdrEngine();
    const shows: ScreenShows = !isOn ? 'off' : !radio ? 'no-receiver' : engine.state === 'running' ? 'live' : 'idle';
    const tuned = radio && isOn ? `${(rxTunedHz(radio) / 1e6).toFixed(3)} MHz` : '';
    const said = `${shows} ${tuned}`;
    const isNew = said !== this.said_;
    if (!isNew && (shows !== 'live' || engine.spectrumSeq === this.seq_)) return false;
    this.shows = shows;
    this.said_ = said;
    this.seq_ = engine.spectrumSeq;

    g.fillStyle = shows === 'off' ? '#000000' : '#0a1013';
    // The waterfall keeps its earlier rows while the same frequency is being received
    g.fillRect(0, 0, W, shows === 'live' && !isNew ? FALL : H);
    if (shows === 'off') return true;
    g.fillStyle = '#1c262b';
    g.fillRect(0, 0, W, BAR);
    g.fillStyle = '#e6eaec';
    g.font = '600 44px sans-serif';
    g.textAlign = 'left';
    g.fillText('SignalBench', 20, 44);
    g.textAlign = 'right';
    g.font = '700 52px monospace';
    g.fillText(tuned, W - 20, 47);
    g.textAlign = 'center';
    g.font = '600 60px sans-serif';
    if (shows === 'no-receiver') g.fillText('No receiver connected', W / 2, H / 2 + 30);
    if (shows === 'idle') g.fillText('Receiver is not running', W / 2, H / 2 + 30);
    if (shows === 'live' && radio) this.trace_(g, SpectrumPanel.viewOf(radio));

    return true;
  }

  private trace_(g: CanvasRenderingContext2D, view: { centerHz: number; spanHz: number }): void {
    const row = new Float32Array(POINTS);
    if (sdrEngine().spectrumRow(view, row) === null) return;
    const span = LIVE_TRACE_TOP_DBFS - LIVE_TRACE_FLOOR_DBFS;
    const levels = powerToDbfs(row).map((v) => Math.min(1, Math.max(0, (v - LIVE_TRACE_FLOOR_DBFS) / span)));
    g.drawImage(this.canvas, 0, FALL, W, H - FALL - ROW, 0, FALL + ROW, W, H - FALL - ROW);
    const step = W / POINTS;
    for (const [i, v] of levels.entries()) {
      g.fillStyle = `hsl(${225 - v * 175} 75% ${5 + v * v * 70}%)`;
      g.fillRect(i * step, FALL, step + 1, ROW);
    }
    g.strokeStyle = '#7fd3e8';
    g.lineWidth = 3;
    g.beginPath();
    for (const [i, v] of levels.entries()) g.lineTo(i * step, FALL - 8 - v * (TRACE - 20));
    g.stroke();
    // The tuned frequency
    g.fillStyle = '#e0564f';
    g.fillRect(W / 2 - 1, BAR, 2, TRACE);
  }
}
