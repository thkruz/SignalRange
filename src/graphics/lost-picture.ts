import { SimClock } from '@app/simulation/sim-clock';
import { button, keepKeys, tryList } from './graphics-page';

export interface LostPicture {
  /** What the player goes on with when they close the notice */
  goOn: string;
  /** Where the picture can come back */
  restore?: { label: string; run: () => void };
}

let close_: (() => void) | null = null;

/** The graphics device went away in a mission. The clock waits, for the player sees nothing of their station. */
export function tellPictureLost({ goOn, restore }: LostPicture): void {
  close_?.();
  const before = document.activeElement;
  const el = document.createElement('aside');
  el.className = 'lost-picture';
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'lost-picture-title');
  const line = (tag: string, text: string): HTMLElement => Object.assign(document.createElement(tag), { textContent: text });
  const title = line('h2', 'The 3D picture was lost');
  title.id = 'lost-picture-title';
  const close = (): void => {
    if (close_ !== close) return;
    close_ = null;
    el.remove();
    removeEventListener('popstate', close);
    SimClock.resume('graphics');
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  };
  close_ = close;
  const then = (run: () => void) => (): void => {
    close();
    run();
  };
  const buttons = document.createElement('div');
  buttons.className = 'graphics-page-buttons';
  if (restore) buttons.append(button(restore.label, then(restore.run)));
  buttons.append(
    button(goOn, close),
    button('Reload the mission', () => location.reload()),
    button(
      'Back to missions',
      then(() => void toMissions())
    )
  );
  const more = document.createElement('details');
  more.append(line('summary', 'If it keeps happening'), tryList());
  const sheet = document.createElement('section');
  sheet.append(
    title,
    line(
      'p',
      'The graphics card stopped drawing for the game. This happens when a driver restarts, or when the computer runs out of graphics memory. The mission is paused and your work in it is kept.'
    ),
    line('p', 'A reload starts from your last saved checkpoint, or from the beginning when there is none.'),
    more,
    buttons
  );
  el.append(sheet);
  keepKeys(el, close);
  SimClock.pause('graphics');
  addEventListener('popstate', close);
  document.body.append(el);
  buttons.querySelector('button')?.focus({ preventScroll: true });
}

/** A mission that ends takes its notice with it */
export const closePictureLost = (): void => close_?.();

async function toMissions(): Promise<void> {
  const { Router } = await import('@app/router');
  Router.getInstance().navigate(/^\/campaigns\/[^/]+/u.exec(location.pathname)?.[0] ?? '/');
}
