const FOCUSABLE = 'button:not(:disabled), a[href], summary, input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

/** A round button drawn by its label is transparent itself; then the label says if it can be seen */
function isVisible(el: HTMLElement): boolean {
  const drawn = (el instanceof HTMLInputElement && el.closest('label')) || el;

  return el.checkVisibility({ visibilityProperty: true }) && drawn.checkVisibility({ visibilityProperty: true, opacityProperty: true });
}

/**
 * What Tab stops at inside these, in order. An invisible button is none, though it has a size: taken for the last one, it lets
 * Tab leave the page, and that pauses the mission.
 */
export function tabStops(...holders: Element[]): HTMLElement[] {
  return (
    holders
      .flatMap((holder) => [...holder.querySelectorAll<HTMLElement>(FOCUSABLE)])
      .filter((el) => el.tabIndex >= 0 && isVisible(el))
      // The arrow keys choose within a group of round buttons; Tab stops at the chosen one, or else the first
      .filter((el, _, all) => {
        if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) return true;
        const group = all.filter((o): o is HTMLInputElement => o instanceof HTMLInputElement && o.type === 'radio' && o.name === el.name);

        return el === (group.find((o) => o.checked) ?? group[0]);
      })
  );
}
