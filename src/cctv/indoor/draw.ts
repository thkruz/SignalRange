/** Drawing helpers for the displays: text, lamps, character displays and seven-segment digits. */
export const INK = '#e8f0f2';
export const DIM = '#8fa0a6';
export const OK = '#35d673';
export const WARN = '#ffb13b';
export const BAD = '#ff4b3a';
export const SANS = 'Bahnschrift, "DIN Alternate", "Segoe UI", Arial, sans-serif';
export const MONO = 'Consolas, Menlo, monospace';

export type Pen = CanvasRenderingContext2D;

/** The clock of the game, which Mission Control prints as UTC. Every clock in the rooms shows it. The scene sets it. */
export const stationClock = { ms: 0 };
const two = (n: number): string => String(n).padStart(2, '0');
/** Hours and minutes as printed on a screen */
export const utc = (ms = stationClock.ms): string => {
  const t = new Date(ms);

  return `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}`;
};
export const today = (options: Intl.DateTimeFormatOptions): string => new Date(stationClock.ms).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });

export function text(c: Pen, s: string, x: number, y: number, size: number, color = INK, align: CanvasTextAlign = 'left', weight = 600, family = SANS): void {
  c.font = `${weight} ${size}px ${family}`;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.fillStyle = color;
  c.fillText(s, x, y);
}
/** A frequency in the unit that suits it */
export const hertz = (hz: number, digits = 1): string => {
  const [unit, size] = hz >= 1e6 ? ['MHz', 1e6] : hz >= 1e3 ? ['kHz', 1e3] : ['Hz', 1];

  return `${(hz / size).toFixed(size === 1 ? 0 : digits)} ${unit}`;
};
export const minus = (n: number, d = 1): string => n.toFixed(d).replace('-', '−');
export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const noise = (i: number, t: number): number => {
  const s = Math.sin(i * 127.1 + Math.floor(t * 10) * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
export function fill(c: Pen, x: number, y: number, w: number, h: number, color: string): void {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
export function dot(c: Pen, x: number, y: number, r: number, color: string): void {
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fillStyle = color;
  c.fill();
}

/** Character display: every cell is visible, as on a real backlit module. */
interface CharacterColors {
  back: string;
  cell: string;
  ink: string;
}
export function characters(c: Pen, w: number, h: number, rows: number, cols: number, lines: readonly string[], { back, cell, ink }: CharacterColors): void {
  fill(c, 0, 0, w, h, back);
  const [mx, my] = [w * 0.03, h * 0.08];
  const [cw, ch] = [(w - 2 * mx) / cols, (h - 2 * my) / rows];
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      const [x, y] = [mx + k * cw, my + r * ch];
      fill(c, x + cw * 0.06, y + ch * 0.05, cw * 0.88, ch * 0.9, cell);
      const s = (lines[r] ?? '')[k];
      if (s && s !== ' ') text(c, s, x + cw / 2, y + ch * 0.77, Math.min(ch * 0.86, cw * 1.55), ink, 'center', 700, MONO);
    }
  }
}
export const GREEN_LCD = { back: '#5d9a1c', cell: '#558f18', ink: '#0b1a04' };
export const BLUE_LCD = { back: '#0d2f86', cell: '#0b2a7a', ink: '#e4efff' };

const SEGMENTS: Readonly<Record<string, string>> = {
  0: 'abcdef',
  1: 'bc',
  2: 'abged',
  3: 'abgcd',
  4: 'fgbc',
  5: 'afgcd',
  6: 'afgedc',
  7: 'abc',
  8: 'abcdefg',
  9: 'abcdfg',
  '-': 'g',
  ' ': '',
};
export function sevenSegment(c: Pen, w: number, h: number, digits: string, lit: string, unlit: string, points: readonly number[] = []): void {
  fill(c, 0, 0, w, h, '#050805');
  const cw = w / digits.length;
  [...digits].forEach((d, i) => {
    const [x, y, a, b, t] = [cw * (i + 0.2), h * 0.14, cw * 0.54, h * 0.36, h * 0.085];
    const bars: Record<string, [number, number, number, number]> = {
      a: [x, y, a, t],
      g: [x, y + b, a, t],
      d: [x, y + 2 * b, a, t],
      f: [x - t / 2, y + t / 2, t, b],
      b: [x + a - t / 2, y + t / 2, t, b],
      e: [x - t / 2, y + b + t / 2, t, b],
      c: [x + a - t / 2, y + b + t / 2, t, b],
    };
    for (const [k, r] of Object.entries(bars)) fill(c, r[0] + 1.5, r[1] + 1.5, r[2] - 3, r[3] - 3, SEGMENTS[d]?.includes(k) ? lit : unlit);
    dot(c, x + a + cw * 0.17, y + 2 * b + t / 2, t * 0.6, points.includes(i) ? lit : unlit);
  });
}
