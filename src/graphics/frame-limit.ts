import { displayPreferences } from '@app/game-menu/display-preferences';

/** Pictures a second the player allows; `Infinity` for as many as the screen shows */
export function frameLimit(): number {
  const { frameLimit: limit } = displayPreferences.prefs;

  return limit === 'screen' ? Number.POSITIVE_INFINITY : limit;
}

/** Until the next picture may be drawn. Not quite the full time, so that a screen of 75, 90 or 100 Hz draws at every frame. */
export function shortestWait(fps: number): number {
  return Number.isFinite(fps) ? 1000 / fps - 7 : 0;
}

/** The time between two pictures, as if the player had set no limit: a limit is no sign of a slow computer */
export function inPace(ms: number, limit = frameLimit()): number {
  return (ms * Math.min(limit, 60)) / 60;
}
