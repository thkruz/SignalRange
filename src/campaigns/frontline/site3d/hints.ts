/**
 * @file hints - Which keys the field view names, and when
 * @description Pure. At most four, only what is possible now; they fade when they are not needed.
 */

export interface Hint {
  key: string;
  text: string;
  /** What a click on the hint does; without it the hint is only text */
  does?: 'clipboard' | 'notebook' | 'radio' | 'look';
}

export interface HintContext {
  /** Free look can be used here (setting, mouse) */
  canLook: boolean;
  /** The cursor is hidden */
  isLooking: boolean;
  isHeld: boolean;
  isMenu: boolean;
  isCloseup: boolean;
  isShowingAll: boolean;
  /** What a click on the thing pointed at does; null when nothing is */
  main: string | null;
}

const PAPERS: Hint[] = [
  { key: 'C', text: 'Clipboard', does: 'clipboard' },
  { key: 'N', text: 'Notebook', does: 'notebook' },
  { key: 'R', text: 'Radio', does: 'radio' },
];
const ALL: Hint = { key: 'Tab', text: 'Show everything' };

export const MOST_HINTS = 4;

export function hintsFor(c: HintContext): Hint[] {
  if (c.isMenu) {
    return [];
  }
  if (c.isHeld) {
    return [{ key: 'Esc', text: 'Put it down' }];
  }
  if (c.isCloseup) {
    const act: Hint[] = c.main ? [{ key: 'Right click', text: 'Actions' }] : [];

    return [...act, { key: 'Drag', text: 'Look around it' }, ALL, { key: 'Esc', text: 'Step back' }];
  }
  const cursor: Hint = c.isLooking
    ? { key: 'Esc', text: 'Free the cursor' }
    : c.canLook
      ? { key: 'Click', text: 'Look around', does: 'look' }
      : { key: 'Drag', text: 'Look around' };
  if (c.isShowingAll) {
    return [...PAPERS, cursor];
  }
  if (c.main) {
    return [{ key: 'Click', text: c.main }, { key: 'Right click', text: 'Actions' }, ALL, PAPERS[0]];
  }

  return [cursor, ALL, PAPERS[0], PAPERS[1]];
}

/** A situation the player has not seen yet names its keys once */
export const situationOf = (c: HintContext): string => (c.isMenu ? '' : c.isHeld ? 'held' : c.isCloseup ? 'closeup' : c.main ? 'thing' : c.isLooking ? 'looking' : 'standing');

const SHOW_MS = 6000;
const STUCK_MS = 20_000;

/** When the hints are shown: for a while when asked for or new, and again when nothing was done for a time */
export class HintClock {
  private until_ = 0;
  private progress_ = 0;
  private readonly known_ = new Set<string>();

  constructor(now: number) {
    this.progress_ = now;
  }

  need(now: number): void {
    this.until_ = now + SHOW_MS;
  }

  /** The player did something: the next help is 20 s away */
  progress(now: number): void {
    this.progress_ = now;
  }

  see(situation: string, now: number): void {
    if (situation && !this.known_.has(situation)) {
      this.known_.add(situation);
      this.need(now);
    }
  }

  isShown(now: number): boolean {
    return now < this.until_ || now - this.progress_ >= STUCK_MS;
  }
}

export interface Tag {
  /** Middle of the bottom edge, pixels */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Keep names apart and on the picture: the lower one of two that meet moves down */
export function spreadTags(tags: readonly Tag[], width: number, height: number, gap = 4): Array<[number, number]> {
  const done: Tag[] = [];
  const order = tags.map((_, i) => i).sort((a, b) => tags[a].y - tags[b].y || a - b);
  const out: Array<[number, number]> = tags.map((t) => [t.x, t.y]);
  for (const i of order) {
    const t = tags[i];
    const at = { ...t, x: Math.max(t.w / 2 + gap, Math.min(width - t.w / 2 - gap, t.x)), y: Math.max(t.h + gap, Math.min(height - gap, t.y)) };
    for (let n = 0; n < done.length; n++) {
      const hit = done.find((d) => Math.abs(d.x - at.x) < (d.w + at.w) / 2 + gap && at.y > d.y - d.h - gap && at.y - at.h - gap < d.y);
      if (!hit) break;
      at.y = hit.y + at.h + gap;
    }
    if (at.y > height - gap) at.y = height - gap;
    done.push(at);
    out[i] = [at.x, at.y];
  }

  return out;
}
