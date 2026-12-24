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

/** A window that is not a native dialog takes the focus and keeps it: Tab goes round inside, whatever is held behind it */
export function holdTab(dialog: HTMLElement): void {
  dialog.tabIndex = -1;
  dialog.focus({ preventScroll: true });
  if ('holdsTab' in dialog.dataset) return;
  dialog.dataset.holdsTab = '';
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const stops = tabStops(dialog);
    const at = stops.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey ? (at < 0 ? stops.length : at) - 1 : at + 1;
    stops[(next + stops.length) % stops.length]?.focus();
  });
}
