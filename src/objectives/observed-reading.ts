/**
 * @file observed-reading - Readings that sit far down a long tab, so an open tab does not prove they were seen
 * @description An observation row normally counts while its tab is open. The rows below also need their reading on
 * screen: on RX Analysis the crypto mode and key status are under the spectrum, out of view until the player scrolls.
 */

export interface ObservedReading {
  /** The element that shows the value */
  elementId: string;
  /** The panel's title on the tab, for the checklist hint */
  panel: string;
}

const READINGS: Readonly<Record<string, ObservedReading>> = {
  'rx-crypto-status': { elementId: 'rx-payload-dec-mode', panel: 'RX Decryption' },
  'rx-key-status': { elementId: 'rx-payload-dec-key-status', panel: 'RX Decryption' },
};

/** The reading a row of this type must have on screen, or null when an open tab is enough */
export function observedReading(conditionType: string, observationTab: string | undefined): ObservedReading | null {
  return observationTab === 'rx-analysis' ? (READINGS[conditionType] ?? null) : null;
}

/**
 * Whether the reading is inside the window and inside every scrolling box around it. A reading that is not on the page
 * or has no size cannot be judged, and counts as seen: a row must never get stuck because of the layout.
 */
export function isReadingOnScreen(elementId: string): boolean {
  const el = document.getElementById(elementId);
  const rect = el?.getBoundingClientRect();
  if (!el || !rect || rect.height === 0) return true;

  const middle = rect.top + rect.height / 2;
  if (middle < 0 || middle > window.innerHeight) return false;

  for (let box = el.parentElement; box; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || getComputedStyle(box).overflowY === 'visible') continue;
    const around = box.getBoundingClientRect();
    if (around.height > 0 && (middle < around.top || middle > around.bottom)) return false;
  }

  return true;
}
