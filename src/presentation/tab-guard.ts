import { tabStops } from './tab-stops';

/**
 * Tab goes round inside the mission: past the last thing it would leave the page, and that pauses the mission. Two empty stops at the
 * ends of the page pass the focus on. They also catch a Tab out of a brief, whose frame keeps its keys to itself.
 */
export function guardTab(isOn: () => boolean, signal?: AbortSignal): void {
  const guard = (): HTMLElement => {
    const el = document.createElement('span');
    el.className = 'tab-guard';
    el.style.position = 'fixed';

    return el;
  };
  const start = guard();
  const end = guard();
  const stops = (): HTMLElement[] => tabStops(document.body).filter((el) => el !== start && el !== end);
  end.addEventListener('focus', () => stops()[0]?.focus());
  start.addEventListener('focus', ({ relatedTarget }) => {
    const all = stops();
    (relatedTarget === all[0] ? all.at(-1) : all[0])?.focus();
  });
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Tab') return;
      const tabIndex = isOn() ? 0 : -1;
      start.tabIndex = tabIndex;
      end.tabIndex = tabIndex;
      if (document.body.firstElementChild !== start) document.body.prepend(start);
      if (document.body.lastElementChild !== end) document.body.append(end);
    },
    { capture: true, signal }
  );
}

/** The windows that hold Tab now; the last one shown is on top */
const held: HTMLElement[] = [];

/**
 * A window that is not a native dialog and covers the screen takes the focus and keeps it: Tab goes round inside, whatever lies
 * behind it. It holds until it is off the page, hidden or released. Pass null when it must not take the focus now.
 */
export function holdTab(dialog: HTMLElement, first: HTMLElement | null = dialog): void {
  if (!dialog.hasAttribute('tabindex')) dialog.tabIndex = -1;
  first?.focus({ preventScroll: true });
  for (const el of [...held]) if (el === dialog || !el.isConnected) releaseTab(el);
  dialog.dataset.holdsTab = '';
  held.push(dialog);
  document.addEventListener('keydown', goRound);
}

/** The window stays on the page and no longer covers it */
export function releaseTab(dialog: HTMLElement): void {
  delete dialog.dataset.holdsTab;
  const at = held.indexOf(dialog);
  if (at >= 0) held.splice(at, 1);
  if (held.length === 0) document.removeEventListener('keydown', goRound);
}

function goRound(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  for (const el of [...held]) if (!el.isConnected) releaseTab(el);
  const top = held.filter((el) => el.checkVisibility({ visibilityProperty: true })).at(-1);
  if (!top) return;
  const active = document.activeElement;
  // A window over this one (the pause menu, a confirm) has the focus and its own rules
  if (!top.contains(active) && active?.closest('dialog, [aria-modal="true"]')) return;
  event.preventDefault();
  const stops = tabStops(top);
  if (stops.length === 0) {
    top.focus({ preventScroll: true });
    return;
  }
  const at = stops.indexOf(active as HTMLElement);
  const next = event.shiftKey ? (at < 0 ? stops.length : at) - 1 : at + 1;
  stops[(next + stops.length) % stops.length].focus();
}
