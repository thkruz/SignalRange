/**
 * @file whats-new - What changed in each version, for the player
 * @description `whats-new.json` is the only source: the panel in the game menu and CHANGELOG.md (scripts/changelog.mjs) both read it.
 */
import { selectionText } from '@app/pages/selection-browser';
import notes from './whats-new.json';

export interface ReleaseNotes {
  version: string;
  /** The owner has not approved the text yet. A test stops a release with it. */
  draft?: boolean;
  /** Shown above the text. The file is part of the app (`public/images/whats-new`). */
  image?: { src: string; alt: string };
  intro: string;
  items: { title: string; text: string }[];
}

export const RELEASE_NOTES: readonly ReleaseNotes[] = notes;
export const LAST_VERSION_KEY = '__SR_LAST_VERSION__';

/** What earlier versions leave in the browser: settings, or a signed-in session */
const TRACE_OF_PLAY = /^(?:sb-|__SR_|__APP_STORE__)/u;

/** Below zero when `a` is older than `b`. A suffix such as -beta.1 does not count. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split(/[-+]/u)[0].split('.').map(Number);
  const [left, right] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] || 0) - (right[i] || 0);
    if (difference) return difference;
  }

  return 0;
}

/** The versions after `since`, up to the one that runs */
export function notesSince(since: string, current: string, all = RELEASE_NOTES): ReleaseNotes[] {
  return all.filter((n) => compareVersions(n.version, since) > 0 && compareVersions(n.version, current) <= 0);
}

/**
 * What a returning player has not seen. Called once, at the start, before this visit leaves traces of its own.
 * A new player has no earlier version to compare with and gets nothing.
 */
export function unseenNotes(current: string, all = RELEASE_NOTES): ReleaseNotes[] {
  try {
    const last = localStorage.getItem(LAST_VERSION_KEY);
    if (last) return notesSince(last, current, all);
    const isReturning = Object.keys(localStorage).some((key) => TRACE_OF_PLAY.test(key));
    // Versions before 2.0.0 did not store their number: the newest notes are enough
    return isReturning ? notesSince('0.0.0', current, all).slice(0, 1) : [];
  } catch {
    return [];
  }
}

export function markVersionSeen(current: string): void {
  try {
    localStorage.setItem(LAST_VERSION_KEY, current);
  } catch {
    /* Without storage there is no earlier version either. */
  }
}

export function renderNotes(list: readonly ReleaseNotes[], current: string): string {
  return list
    .map((n) => {
      const label = compareVersions(n.version, current) > 0 ? ' (draft, not released)' : '';

      const picture = n.image ? `<img src="${selectionText(n.image.src)}" alt="${selectionText(n.image.alt)}" width="1120" height="504">` : '';

      return `<section class="game-whats-new">${picture}<h2>Version ${selectionText(n.version + label)}</h2><p>${selectionText(n.intro)}</p><dl>${n.items
        .map((item) => `<dt>${selectionText(item.title)}</dt><dd>${selectionText(item.text)}</dd>`)
        .join('')}</dl></section>`;
    })
    .join('');
}
