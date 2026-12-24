/**
 * @file highlight - Which things are outlined and named
 * @description Pure. While the cursor is hidden the dot decides; with a cursor, what it is on; else what has keyboard focus.
 */

export interface Pointing {
  /** The cursor is hidden: the player points with the dot */
  isLocked: boolean;
  underDot: string | null;
  underCursor: string | null;
  focused: string | null;
  /** Tab is held: show everything that can be used */
  isShowingAll: boolean;
  /** Everything in view that can be used */
  inView: readonly string[];
}

export interface Lit {
  /** The thing a click acts on */
  main: string | null;
  /** Everything outlined and named, the main one first */
  all: string[];
}

export function litThings(p: Pointing): Lit {
  const main = p.isLocked ? (p.underDot ?? p.focused) : (p.underCursor ?? p.focused);
  const others = p.isShowingAll ? p.inView.filter((id) => id !== main) : [];

  return { main, all: main ? [main, ...others] : others };
}
