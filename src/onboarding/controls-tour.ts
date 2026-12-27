/**
 * @file controls-tour - A small card that teaches the controls of a station room, one at a time
 * @description It lies beside the room and takes nothing away: the player does each thing for real, and the card moves on.
 */

import { displayPreferences } from '@app/game-menu/display-preferences';
import { setSeen } from './first-run';
import './controls-tour.css';

type Event_ = { type: 'key'; key: string } | { type: 'click'; item: string } | { type: 'lock'; isLocked: boolean } | { type: 'seat'; seat: string };

interface Step {
  title: string;
  text: () => string;
  isDone: (event: Event_) => boolean;
}

const WALK_KEYS = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd']);
const paper = (key: string, item: string) => (e: Event_) => (e.type === 'key' && e.key === key) || (e.type === 'click' && e.item === item);

export const TOUR_STEPS: readonly Step[] = [
  {
    title: 'Look around',
    text: () =>
      displayPreferences.prefs.lookAround === 'free' ? 'Click on the room. Then move the mouse to look around.' : 'Hold the mouse button on the room and drag to look around.',
    isDone: (e) => e.type === 'lock' && e.isLocked,
  },
  { title: 'Walk', text: () => 'Press the arrow keys to walk from place to place.', isDone: (e) => e.type === 'key' && WALK_KEYS.has(e.key) },
  { title: 'Mission brief', text: () => 'Press B to read the mission brief. Press B again to put it away.', isDone: paper('b', 'brief') },
  { title: 'Checklist', text: () => 'Press C to see the checklist. It shows what to do next.', isDone: paper('c', 'checklist') },
  { title: 'Free the mouse', text: () => 'Press Escape to get the mouse pointer back.', isDone: (e) => e.type === 'lock' && !e.isLocked },
  { title: 'Sit down', text: () => 'Choose "Sit down at the computer" to use the computer.', isDone: (e) => e.type === 'seat' && e.seat !== 'standing' },
];

/** A menu, or somebody who speaks: the tour waits */
const OVER = 'dialog[open], .dialog-overlay.dialog-visible';
const room = (): HTMLElement | null => document.querySelector<HTMLElement>('.station-room');
export const isRoomStanding = (): boolean => room()?.dataset.seat === 'standing';

let stop: (() => void) | null = null;

export const endTour = (): void => stop?.();

/** False, and no tour, when the player is not on their feet in a station room */
export function startTour(): boolean {
  if (!isRoomStanding()) return false;
  endTour();
  const card = document.createElement('aside');
  card.className = 'controls-tour';
  card.setAttribute('aria-label', 'Controls tour');
  card.innerHTML = `<p class="controls-tour-count"></p><h2></h2><p class="controls-tour-text" role="status"></p><div><button type="button" data-tour="next"></button><button type="button" data-tour="skip">Skip tour</button></div>`;
  const [count, title, text, next] = ['.controls-tour-count', 'h2', '.controls-tour-text', '[data-tour="next"]'].map((s) => card.querySelector<HTMLElement>(s)!);
  const listeners = new AbortController();
  const { signal } = listeners;
  let at = 0;

  const show = (): void => {
    const step = TOUR_STEPS[at];
    count.textContent = `Controls tour: ${at + 1} of ${TOUR_STEPS.length}`;
    title.textContent = step.title;
    text.textContent = step.text();
    next.textContent = at === TOUR_STEPS.length - 1 ? 'Finish' : 'Next';
  };
  const finish = (): void => {
    setSeen('tour');
    endTour();
  };
  const advance = (): void => {
    at++;
    if (at === TOUR_STEPS.length) finish();
    else show();
  };
  const hear = (event: Event_): void => {
    if (TOUR_STEPS[at].isDone(event)) advance();
  };

  window.addEventListener('keydown', (e) => !e.repeat && !document.querySelector(OVER) && hear({ type: 'key', key: e.key.toLowerCase() }), { capture: true, signal });
  window.addEventListener(
    'click',
    (e) => {
      const item = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-item]')?.dataset.item : undefined;
      if (item) hear({ type: 'click', item });
    },
    { capture: true, signal }
  );
  document.addEventListener('pointerlockchange', () => hear({ type: 'lock', isLocked: !!document.pointerLockElement }), { signal });
  const watch = window.setInterval(() => {
    const el = room();
    // Another page: the tour is offered again in the next room
    if (!el) endTour();
    else {
      card.hidden = !!document.querySelector(OVER);
      // A held mouse cannot reach the buttons: the card says how to free it
      card.toggleAttribute('data-locked', !!document.pointerLockElement);
      hear({ type: 'seat', seat: el.dataset.seat ?? '' });
    }
  }, 250);
  // A click on the card leaves the keyboard with the room, so the arrows still walk
  card.addEventListener('mousedown', (e) => e.preventDefault(), { signal });
  card.addEventListener(
    'click',
    (e) => {
      const action = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tour]')?.dataset.tour : undefined;
      if (action === 'skip') finish();
      else if (action === 'next') advance();
      if (action) room()?.focus({ preventScroll: true });
    },
    { signal }
  );
  stop = () => {
    stop = null;
    listeners.abort();
    window.clearInterval(watch);
    card.remove();
  };
  show();
  card.hidden = !!document.querySelector(OVER);
  document.body.append(card);

  return true;
}
