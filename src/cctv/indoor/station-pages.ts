/** The pages on the wall and desk screens. They print what the game's own pages of this station print, and nothing else. */

import { BAD, DIM, dot, fill, hertz, INK, MONO, OK, type Pen, stationClock, text, today, utc, WARN } from './draw';
import { SITE } from './room-plan';
import type { BoardCard, BoardSpectrum, StationBoard } from './station-board';

const TONES = { ok: OK, warn: WARN, bad: BAD, dim: DIM } as const;
const CARD = '#1a2024';
const GRID = '#263036';
const HOUR_MS = 3_600_000;

/** Head line of a page on a canvas `units` wide. Returns the height. */
export function page(c: Pen, w: number, h: number, title: string, units = 1000): number {
  const k = w / units;
  c.scale(k, k);
  const v = h / k;
  fill(c, 0, 0, units, v, '#101417');
  fill(c, 0, 0, units, 58, '#1c2226');
  fill(c, 0, 58, units, 3, '#ba160c');
  text(c, title, 24, 39, 24);
  text(c, `${utc()} UTC`, units - 24, 38, 20, DIM, 'right', 500);

  return v;
}

/** Text cut to the width it has */
function clipped(c: Pen, s: string, x: number, y: number, width: number, size: number, color = INK, weight = 500): void {
  text(c, '', x, y, size, color, 'left', weight);
  let shown = s;
  while (shown.length > 1 && c.measureText(shown === s ? s : `${shown}…`).width > width) shown = shown.slice(0, -1);
  c.fillText(shown === s ? s : `${shown.trimEnd()}…`, x, y);
}

const middle = (c: Pen, s: string, x: number, y: number, size = 22): void => text(c, s, x, y, size, DIM, 'center', 500);

function drawTrace(c: Pen, s: BoardSpectrum | null, x: number, y: number, w: number, h: number): void {
  fill(c, x, y, w, h, '#0a0d0f');
  for (let i = 1; i < 10; i++) {
    fill(c, x + (i * w) / 10, y, 1, h, GRID);
    fill(c, x, y + (i * h) / 10, w, 1, GRID);
  }
  if (!s || s.trace.length === 0) {
    middle(c, 'No trace', x + w / 2, y + h / 2);
    return;
  }
  const { trace, referenceLevel, scaleDbPerDiv } = s;
  c.beginPath();
  trace.forEach((v, i) => c.lineTo(x + (i / (trace.length - 1)) * w, y + h * Math.min(1, Math.max(0, (referenceLevel - v) / (10 * scaleDbPerDiv)))));
  c.strokeStyle = '#ffd34d';
  c.lineWidth = 2;
  c.stroke();
}
const settings = (s: BoardSpectrum | null): string =>
  s ? `Center ${(s.centerFrequency / 1e6).toFixed(1)} MHz   Span ${hertz(s.span)}   Ref ${s.referenceLevel.toFixed(0)} dBm${s.isPaused ? '   Paused' : ''}` : '';

function drawCard(c: Pen, { title, value, detail, tone }: BoardCard, x: number, y: number, w: number, h: number, size: number): void {
  fill(c, x, y, w, h, CARD);
  fill(c, x, y, w, 6, TONES[tone]);
  text(c, title, x + 20, y + h * 0.27, size * 0.5, DIM, 'left', 500);
  text(c, value, x + 20, y + h * 0.62, size, tone === 'dim' ? DIM : INK);
  clipped(c, detail, x + 20, y + h * 0.88, w - 36, size * 0.46, INK);
}

function drawLines(
  c: Pen,
  lines: readonly { time: string; source?: string; text: string; tone: BoardCard['tone'] }[],
  x: number,
  y: number,
  w: number,
  step: number,
  most: number
): void {
  const size = step * 0.52;
  lines.slice(0, most).forEach((line, i) => {
    const at = y + i * step;
    if (i % 2 === 0) fill(c, x, at, w, step, '#171d21');
    dot(c, x + step * 0.5, at + step * 0.5, step * 0.17, TONES[line.tone]);
    text(c, line.time, x + step, at + step * 0.68, size, INK, 'left', 500, MONO);
    const [from, source] = [x + step + size * 5.2, line.source ?? ''];
    if (source) clipped(c, source, from, at + step * 0.68, size * 7.4, size, INK, 600);
    const words = source ? from + size * 8 : from;
    clipped(c, line.text, words, at + step * 0.68, x + w - words - 10, size);
  });
}

function alarmLine(c: Pen, { alarms }: StationBoard, x: number, y: number, size: number): void {
  // The list also has plain news, such as a signal that was found
  const active = alarms.filter(({ tone }) => tone === 'bad' || tone === 'warn');
  dot(c, x, y - size * 0.35, size * 0.36, active.length === 0 ? OK : active.some(({ tone }) => tone === 'bad') ? BAD : WARN);
  text(c, active.length === 0 ? 'No active alarms' : `${active.length} active ${active.length === 1 ? 'alarm' : 'alarms'}`, x + size, y, size);
}

export function drawWall(c: Pen, w: number, h: number, board: StationBoard | null): void {
  const v = page(c, w, h, board ? `NATS   ${board.name.toUpperCase()}` : 'NATS', 1600);
  if (!board) return;
  const { cards, spectrum, alarms, log } = board;
  const wide = 1552 / Math.max(1, cards.length);
  cards.forEach((card, i) => drawCard(c, card, 24 + i * wide, 84, wide - 16, 222, 52));
  fill(c, 24, 326, 790, v - 350, CARD);
  text(c, `${board.station} spectrum analyzer`, 46, 364, 24, DIM, 'left', 500);
  drawTrace(c, spectrum, 46, 382, 746, v - 466);
  text(c, settings(spectrum), 46, v - 46, 20, DIM, 'left', 500);
  fill(c, 834, 326, 742, v - 350, CARD);
  alarmLine(c, board, 868, 366, 28);
  const shown = Math.min(alarms.length, 4);
  drawLines(c, alarms, 850, 388, 710, 42, shown);
  const from = 388 + shown * 42 + (shown > 0 ? 24 : 0);
  text(c, 'Operations log', 856, from + 24, 24, DIM, 'left', 500);
  drawLines(c, log, 850, from + 40, 710, 40, Math.floor((v - 40 - from - 40) / 40));
}

function drawOverview(c: Pen, w: number, h: number, board: StationBoard): void {
  const v = page(c, w, h, board.name.toUpperCase());
  board.cards.slice(0, 4).forEach((card, i) => drawCard(c, card, 20 + (i % 2) * 484, 78 + Math.floor(i / 2) * 152, 476, 140, 36));
  alarmLine(c, board, 36, 418, 22);
  drawLines(c, board.alarms.length > 0 ? board.alarms : board.log, 20, 436, 960, 32, Math.floor((v - 446) / 32));
}

function drawSpectrumPage(c: Pen, w: number, h: number, { station, spectrum, waterfall }: StationBoard): void {
  const v = page(c, w, h, `${station}   SPECTRUM ANALYZER`);
  drawTrace(c, spectrum, 24, 80, 952, 270);
  text(c, settings(spectrum), 24, 376, 18, DIM, 'left', 500);
  fill(c, 24, 394, 952, v - 410, '#0a0d0f');
  if (!spectrum) return;
  const range = 10 * spectrum.scaleDbPerDiv;
  const step = 5;
  waterfall.slice(0, Math.floor((v - 410) / step)).forEach((row, r) => {
    const cell = 952 / row.length;
    row.forEach((level, i) => {
      const heat = Math.min(1, Math.max(0, 1 - (spectrum.referenceLevel - level) / range));
      fill(c, 24 + i * cell, 394 + r * step, cell + 0.5, step, `hsl(${230 - heat * 190} 80% ${8 + heat * 48}%)`);
    });
  });
}

function drawLog(c: Pen, w: number, h: number, board: StationBoard): void {
  const v = page(c, w, h, 'OPERATIONS LOG');
  if (board.log.length === 0) middle(c, 'No entries', 500, v / 2);
  drawLines(c, board.log, 20, 78, 960, 38, Math.floor((v - 90) / 38));
}

/** The passes of the next eight hours, in lanes by satellite */
function drawSchedule(c: Pen, w: number, h: number, { passes }: StationBoard): void {
  const v = page(c, w, h, `PASS SCHEDULE   ${today({ weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()}`);
  const start = Math.floor(stationClock.ms / HOUR_MS) * HOUR_MS - HOUR_MS;
  const x = (ms: number): number => 176 + ((Math.min(Math.max(ms, start), start + 8 * HOUR_MS) - start) / HOUR_MS) * 98;
  for (let i = 0; i <= 8; i++) {
    const at = x(start + i * HOUR_MS);
    text(c, utc(start + i * HOUR_MS), at, 92, 17, DIM, 'center', 500);
    fill(c, at, 104, 1, v - 130, GRID);
  }
  const soon = passes.filter((p) => p.aosMs < start + 8 * HOUR_MS);
  const lanes = [...new Set(soon.map((p) => p.satellite))].slice(0, Math.floor((v - 130) / 62));
  if (lanes.length === 0) {
    fill(c, 320, v / 2 - 34, 360, 54, CARD);
    middle(c, 'No passes in this time', 500, v / 2);
  }
  lanes.forEach((name, i) => {
    const y = 114 + i * 62;
    clipped(c, name, 20, y + 32, 148, 18, INK, 600);
    for (const p of soon.filter((s) => s.satellite === name)) {
      const isNow = p.aosMs <= stationClock.ms && p.losMs > stationClock.ms;
      fill(c, x(p.aosMs), y, Math.max(6, x(p.losMs) - x(p.aosMs)), 48, isNow ? '#2b6b45' : '#31536e');
      text(c, p.peak, x(p.losMs) + 5, y + 31, 16, DIM, 'left', 500);
    }
  });
  fill(c, x(stationClock.ms), 98, 3, v - 124, '#ff4b3a');
}

const PAGES: Readonly<Record<string, (c: Pen, w: number, h: number, board: StationBoard) => void>> = { spectrum: drawSpectrumPage, log: drawLog, schedule: drawSchedule };

export function drawDesk(c: Pen, w: number, h: number, name: string, board: StationBoard | null): void {
  if (board) (PAGES[name] ?? drawOverview)(c, w, h, board);
  else drawLocked(c, w, h);
}

/** A computer nobody is using: the time, the date and the name of the station */
export function drawLocked(c: Pen, w: number, h: number): void {
  const k = w / 1000;
  c.scale(k, k);
  const v = h / k;
  fill(c, 0, 0, 1000, v, '#141b20');
  fill(c, 0, v - 6, 1000, 6, '#ba160c');
  text(c, utc(), 500, v * 0.46, 150, INK, 'center', 400);
  text(c, `UTC   ${today({ weekday: 'long', month: 'long', day: 'numeric' })}`, 500, v * 0.58, 30, DIM, 'center', 500);
  text(c, `NATS ${SITE.name} ground station. Locked.`, 500, v * 0.86, 24, DIM, 'center', 500);
}
