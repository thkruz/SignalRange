/** Undo and redo over values that are never changed in place */
export interface History<T> {
  readonly past: readonly T[];
  readonly now: T;
  readonly future: readonly T[];
}

export const startHistory = <T>(now: T): History<T> => ({ past: [], now, future: [] });

/** Takes a step. What was undone before it can no longer be redone. */
export const record = <T>(h: History<T>, next: T, limit = 200): History<T> => (next === h.now ? h : { past: [...h.past, h.now].slice(-limit), now: next, future: [] });

/** With nothing to undo the same history comes back */
export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;

  return { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;

  return { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) };
}
