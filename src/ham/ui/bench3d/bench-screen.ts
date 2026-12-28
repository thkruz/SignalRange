/**
 * @file bench-screen - What the laptop on the 3D bench shows
 * @description A small copy of the SDR program's display, painted from the running receive engine. Without a powered
 * receiver it says so, and nothing is drawn as a signal that the engine does not hear now.
 */

import { programReceiver } from '@app/ham/engine-reading';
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
/** The program's own fonts (signalbench.css), with stand-ins until they are read */
const NAME_FONT = '800 40px Archivo, sans-serif';
const DIGIT_FONT = '700 56px "Barlow Condensed", sans-serif';

/** The program's logo as a tile in the corner of the bar: a spectrum analyzer with a signal out of the top */
function mark(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#ba160c';
  g.fillRect(0, 0, BAR, BAR);
  g.strokeStyle = '#ffffff';
  g.fillStyle = '#ffffff';
  g.lineWidth = 4;
  g.beginPath();
  for (const [x, y] of [
    [22, 21],
    [13, 21],
    [13, 51],
    [51, 51],
    [51, 21],
    [36, 21],
  ])
    g.lineTo(x, y);
  g.stroke();
  g.beginPath();
  for (const [x, y] of [
    [17, 44],
    [23, 44],
    [29, 18],
    [35, 44],
    [40, 44],
  ])
    g.lineTo(x, y);
  g.stroke();
  for (const y of [30, 40]) g.fillRect(43, y, 5, 5);
}

/** With two receivers on the laptop: the one the program is showing */
export function receiverOnScreen(parts: readonly BenchPartInput[]): BenchPartInput | undefined {
  const receivers = parts.filter((p) => p.kind === 'sdr' && p.isOn);

  return receivers.find((p) => p.id === programReceiver()) ?? receivers[0];
}

export class BenchScreen {
  readonly canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  shows: ScreenShows = 'off';
  private said_ = '';
  private seq_ = -1;

  constructor() {
    // Painted again once the fonts are there
    void Promise.all([NAME_FONT, DIGIT_FONT].map((f) => document.fonts?.load(f)))
      .then(() => {
        this.said_ = '';
      })
      .catch(() => undefined);
  }

  /** True when the picture changed */
  paint(manager: HamStationManager, parts: readonly BenchPartInput[]): boolean {
    const g = this.canvas.getContext('2d');
    if (!g) return false;
    const isOn = parts.some((p) => p.kind === 'laptop' && p.isOn);
    const receiver = receiverOnScreen(parts);
    const radio = receiver && manager.radio(receiver.id);
    const engine = sdrEngine();
    const shows: ScreenShows = !isOn ? 'off' : !radio ? 'no-receiver' : engine.state === 'running' ? 'live' : 'idle';
    const tuned = radio && isOn ? `${(rxTunedHz(radio) / 1e6).toFixed(3)} MHz` : '';
    const said = `${shows} ${receiver?.id ?? ''} ${tuned}`;
    const isNew = said !== this.said_;
    if (!isNew && (shows !== 'live' || engine.spectrumSeq === this.seq_)) return false;
    this.shows = shows;
    this.said_ = said;
    this.seq_ = engine.spectrumSeq;

    g.fillStyle = shows === 'off' ? '#000000' : '#141414';
    // The waterfall keeps its earlier rows while the same frequency is being received
    g.fillRect(0, 0, W, shows === 'live' && !isNew ? FALL : H);
    if (shows === 'off') return true;
    g.fillStyle = '#1f1f1f';
    g.fillRect(0, 0, W, BAR);
    mark(g);
    g.fillStyle = '#ffffff';
    g.font = NAME_FONT;
    g.textAlign = 'left';
    g.fillText('SIGNALBENCH', BAR + 18, 46);
    g.textAlign = 'right';
    g.font = DIGIT_FONT;
    g.fillText(tuned, W - 20, 47);
    g.textAlign = 'center';
    g.font = '600 56px Archivo, sans-serif';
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
