import { prefersReducedMotion } from '@app/game-menu/display-preferences';
import { manualClockEnabled } from '@app/testing/manual-clock';
import './transitions.css';

export const TRANSITION_MS = { interface: 180, scene: 240, audio: 600 } as const;

const panelAnimations = new WeakMap<Element, Animation>();
export function revealPanel(element: Element): void {
  panelAnimations.get(element)?.cancel();
  if (manualClockEnabled() || prefersReducedMotion() || typeof element.animate !== 'function') return;
  panelAnimations.set(element, element.animate([{ opacity: 0.85 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' }));
}

/** Only newly completed, already-visible rows receive a one-time highlight. */
export function updateChecklistWithMotion(container: HTMLElement, content: string): void {
  const previous = new Map(
    Array.from(container.querySelectorAll<HTMLElement>('.objective-item[data-objective-id]'), (row) => [row.dataset.objectiveId, row.classList.contains('completed')])
  );
  const visible = container.getClientRects().length > 0;
  const previousStep = activeStepKey(container);
  container.innerHTML = content;
  revealActiveStep(container, previousStep);
  if (!visible || prefersReducedMotion()) return;
  for (const row of container.querySelectorAll<HTMLElement>('.objective-item.completed[data-objective-id]')) {
    if (previous.get(row.dataset.objectiveId) !== false) continue;
    row.querySelector('.objective-header')?.animate?.([{ backgroundColor: 'rgba(76, 175, 80, 0.24)' }, { backgroundColor: 'transparent' }], { duration: 450, easing: 'ease-out' });
  }
}

/** Which step is current and what its rows say. The countdown is left out, so a tick of the clock moves nothing. */
function activeStepKey(container: HTMLElement): string {
  const active = container.querySelector<HTMLElement>('.objective-item.active[data-objective-id]');
  return active ? `${active.dataset.objectiveId}\n${active.querySelector('.conditions-list')?.innerHTML ?? ''}` : '';
}

/**
 * Keeps the current step, with its rows and hint buttons, in view: when the step or its rows change. Unchanged
 * refreshes never scroll, so a player reading further down the list is not pulled back.
 */
function revealActiveStep(container: HTMLElement, previousStep: string | undefined): void {
  const active = container.querySelector<HTMLElement>('.objective-item.active[data-objective-id]');
  if (!active) return;
  if (activeStepKey(container) === previousStep && !container.dataset.revealPending) return;
  // A hidden checklist cannot scroll; remember the reveal for when it is shown (revealActiveObjective)
  if (container.getClientRects().length === 0) {
    container.dataset.revealPending = '1';
    return;
  }
  delete container.dataset.revealPending;
  // A step taller than the list shows its end: the rows and their hints are what the player works from
  const isTaller = container.clientHeight > 0 && active.offsetHeight > container.clientHeight;
  active.scrollIntoView?.({ block: isTaller ? 'end' : 'nearest' });
}

/** Called when the checklist is opened: the current step is brought into view. */
export function revealActiveObjective(container: HTMLElement): void {
  revealActiveStep(container, undefined);
}

export function fade(element: Pick<Element, 'animate'>, from: number, to: number, scene = false): Animation | null {
  if (manualClockEnabled() || prefersReducedMotion() || typeof element.animate !== 'function') return null;
  return element.animate([{ opacity: from }, { opacity: to }], { duration: scene ? TRANSITION_MS.scene : TRANSITION_MS.interface, easing: 'ease-out' });
}

const artwork = new Map<string, HTMLImageElement>();
export function preloadArtwork(url: string): void {
  if (!url || artwork.has(url)) return;
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  artwork.set(url, image);
  if (artwork.size > 8) artwork.delete(artwork.keys().next().value!);
}
