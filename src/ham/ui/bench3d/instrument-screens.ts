/**
 * @file instrument-screens - What the screens of the instruments on the 3D bench show
 * @description One small canvas per instrument. Each shows what its close-up shows now, read from the same source:
 * the meter's display, the last sweep, the radio's front panel and the supply's meter. Switched off, it is dark.
 */

import type { HamStationManager } from '@app/ham/ham-station-manager';
import type { HamDeviceKind } from '@app/ham/ham-types';
import { sweepText, swrHeight } from '../panels/analyzer-panel';
import { supplyReadout } from '../panels/dc-panel';
import { meterDisplay } from '../panels/meter-panel';
import { frontReadout } from '../panels/radio-front-panel';
import type { BenchPartInput } from './bench-layout-3d';

export type InstrumentFace =
  | { as: 'off' }
  /** Powered, with nothing to read */
  | { as: 'blank' }
  | { as: 'meter'; text: string; mode: string; stale: boolean }
  | { as: 'sweep'; trace: readonly (readonly [number, number])[]; text: string }
  | { as: 'radio'; digits: string; top: string; bottom: string; tx: boolean; bars: number }
  | { as: 'supply'; volts: string; amps: string };

const WIDTH = 384;
/** Width to height of the screen of each model */
const ASPECT: Partial<Record<HamDeviceKind, number>> = {
  multimeter: 1.65,
  analyzer: 1.33,
  handheld: 1.73,
  'dmr-handheld': 1.31,
  mobile: 2.87,
  'hf-rig': 1.78,
  'power-supply': 2,
  charger: 2,
  'noise-source': 2,
};

export function instrumentFace(manager: HamStationManager, { id, kind }: Pick<BenchPartInput, 'id' | 'kind'>): InstrumentFace {
  switch (kind) {
    case 'multimeter': {
      const { mode } = manager.meterState();

      return mode === 'OFF' ? { as: 'off' } : { as: 'meter', mode, ...meterDisplay(manager) };
    }
    case 'analyzer': {
      if (!manager.energized(id)) return { as: 'off' };
      const sweep = manager.lastSweep();
      if (!sweep?.points.length) return { as: 'sweep', trace: [], text: '' };
      const { points, measurement } = sweep;
      const [from, to] = [points[0].fMHz, points[points.length - 1].fMHz];
      const minSwr = measurement ? { fMHz: measurement.value, swr: Number(measurement.context?.minSwr ?? 99) } : null;

      return { as: 'sweep', trace: points.map((p) => [(p.fMHz - from) / Math.max(to - from, 1e-9), swrHeight(p.swr)] as const), text: sweepText(minSwr) };
    }
    case 'handheld':
    case 'dmr-handheld':
    case 'mobile':
    case 'hf-rig': {
      const r = frontReadout(manager, id);
      if (!r?.on) return { as: 'off' };
      const words = (parts: string[]): string => parts.filter(Boolean).join('  ');

      return { as: 'radio', digits: r.digits, top: words([r.vfo, r.mode, r.shift, r.tone]), bottom: words([r.keyed ? 'TX' : 'RX', r.power]), tx: r.keyed, bars: r.lit };
    }
    case 'power-supply': {
      const dc = manager.dcSystem(id);
      if (!dc) return manager.energized(id) ? { as: 'blank' } : { as: 'off' };

      return dc.state.sourceConnected ? { as: 'supply', ...supplyReadout(dc) } : { as: 'off' };
    }
    default:
      return manager.energized(id) ? { as: 'blank' } : { as: 'off' };
  }
}

function draw(g: CanvasRenderingContext2D, w: number, h: number, face: InstrumentFace): void {
  const lcd = face.as === 'meter';
  const ink = lcd ? '#161d12' : face.as === 'sweep' ? '#e6eaec' : '#ffb658';
  g.fillStyle = face.as === 'off' ? '#000000' : lcd ? '#a9b59c' : face.as === 'sweep' ? '#0a1418' : '#0c1318';
  g.fillRect(0, 0, w, h);
  g.fillStyle = ink;
  g.textAlign = 'center';
  const line = (text: string, y: number, size: number, weight = 600): void => {
    g.font = `${weight} ${Math.round(size)}px "Bahnschrift", sans-serif`;
    g.fillText(text, w / 2, y, w - 12);
  };
  if (face.as === 'meter') {
    g.globalAlpha = face.stale ? 0.45 : 1;
    line(face.text, h * 0.62, h * 0.42, 700);
    g.globalAlpha = 1;
    line(face.mode, h * 0.9, h * 0.17);
  } else if (face.as === 'radio') {
    line(face.top, h * 0.22, h * 0.18);
    line(face.digits, h * 0.66, h * 0.42, 700);
    g.fillStyle = face.tx ? '#e0564f' : ink;
    line(face.bottom, h * 0.9, h * 0.18);
    for (let i = 0; i < face.bars; i++) g.fillRect(8 + i * 7, h * 0.72, 5, 5);
  } else if (face.as === 'supply') {
    line(face.volts, h * 0.48, h * 0.38, 700);
    line(face.amps, h * 0.88, h * 0.32);
  } else if (face.as === 'sweep') {
    const [top, bottom] = [h * 0.06, h * 0.78];
    g.strokeStyle = '#2b4650';
    g.lineWidth = 1;
    for (let i = 0; i <= 8; i++) g.strokeRect((i * (w - 2)) / 8 + 1, top, 0, bottom - top);
    for (let i = 0; i <= 4; i++) g.strokeRect(1, top + (i * (bottom - top)) / 4, w - 2, 0);
    g.strokeStyle = '#7fd3e8';
    g.lineWidth = 4;
    g.beginPath();
    for (const [x, y] of face.trace) g.lineTo(x * w, bottom - y * (bottom - top));
    g.stroke();
    line(face.text, h * 0.93, h * 0.09);
  }
}

export interface InstrumentCanvas {
  readonly canvas: HTMLCanvasElement;
  /** Goes up each time the canvas is painted */
  version: number;
}

export class InstrumentScreens {
  private readonly screens_ = new Map<string, InstrumentCanvas & { said: string }>();

  get(id: string): InstrumentCanvas | undefined {
    return this.screens_.get(id);
  }

  /** Paints the screens whose content changed; true when one did */
  paint(manager: HamStationManager, parts: readonly BenchPartInput[]): boolean {
    let changed = false;
    for (const part of parts) {
      const aspect = ASPECT[part.kind];
      if (!aspect) continue;
      const face = instrumentFace(manager, part);
      const said = JSON.stringify(face);
      let screen = this.screens_.get(part.id);
      if (screen?.said === said) continue;
      if (!screen) {
        screen = { canvas: Object.assign(document.createElement('canvas'), { width: WIDTH, height: Math.round(WIDTH / aspect) }), version: 0, said: '' };
        this.screens_.set(part.id, screen);
      }
      screen.said = said;
      screen.version++;
      changed = true;
      const g = screen.canvas.getContext('2d');
      if (g) draw(g, screen.canvas.width, screen.canvas.height, face);
    }

    return changed;
  }
}
