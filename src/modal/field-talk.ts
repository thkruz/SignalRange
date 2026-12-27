import { ScenarioManager } from '@app/scenario-manager';

/**
 * What the field view shares between the radio (modal/) and the notebook (pages/mission-control/tabs/): when it is on,
 * and the two messages the parts of the screen send each other on `document`.
 */

export type FieldItem = 'clipboard' | 'notebook' | 'radio';

/** Ask for an object, from a key or a hint */
export const FIELD_OPEN = 'field:open';
/** Something was taken in the hand (its name) or put away (null) */
export const FIELD_HELD = 'field:held';
/** Ask for the radio itself, with its channels, to call somebody */
export const FIELD_CHANNELS = 'field:channels';

/** The mission is played in the full 3D view; without 3D the earlier screen with its own quiz box and notebook shows */
export function isFieldTalk(): boolean {
  return typeof WebGL2RenderingContext !== 'undefined' && ScenarioManager.getInstance().settings?.isFieldImmersive === true;
}

export function tellHeld(item: FieldItem | null): void {
  document.dispatchEvent(new CustomEvent(FIELD_HELD, { detail: { item } }));
}

/** The object an event names, or null for "nothing" */
export function itemOf(event: Event): string | null {
  return (event as CustomEvent<{ item?: string | null } | undefined>).detail?.item ?? null;
}

/** A key press meant as a command: not typed into a field, not a shortcut with a modifier, and no menu is open over the mission */
export function isCommandKey(event: KeyboardEvent): boolean {
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return false;
  const at = event.target instanceof HTMLElement ? event.target : null;
  if (at?.isContentEditable || at?.closest('textarea, select, input:not([type="checkbox"]):not([type="radio"]):not([type="button"])')) return false;

  return !document.querySelector('dialog[open]');
}

/**
 * A key reaches an object twice when the view also turns it into `field:open`. The second call of the same press is
 * dropped, whichever came first.
 */
export function oncePerPress(act: () => void): () => void {
  let isDone = false;

  return () => {
    if (isDone) return;
    isDone = true;
    setTimeout(() => {
      isDone = false;
    }, 0);
    act();
  };
}
