/** Only scripted campaign pages in a development bundle own the simulation clock.
 * Real-time tests and ordinary play keep both the render loop and player pacing. */
export function manualClockEnabled(): boolean {
  return process.env.NODE_ENV === 'development' && typeof window !== 'undefined' && window.__SR_MANUAL_CLOCK__ === true;
}

/** Cosmetic delays only. Equipment, countdowns and holds always consume simulation time. */
export function playerDelay(ms: number): number {
  return manualClockEnabled() ? 0 : ms;
}

// Only work whose sole effect is painting a view belongs here. A synchronous
// group of fixed steps has no paint opportunity until it returns to the browser.
let paints: Set<() => void> | undefined;

export function batchingPaints(): boolean {
  return paints !== undefined;
}

export function paintWhenReady(paint: () => void): void {
  if (paints) paints.add(paint);
  else paint();
}

export function batchPaints(run: () => void): void {
  if (!manualClockEnabled() || paints) return run();
  const pending = new Set<() => void>();
  paints = pending;
  try {
    run();
  } finally {
    paints = undefined;
    for (const paint of pending) paint();
  }
}
