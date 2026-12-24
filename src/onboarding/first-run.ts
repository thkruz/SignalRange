/**
 * @file first-run - Whether the setup and the controls tour were seen, here and on the account
 */

import { displayPreferences } from '@app/game-menu/display-preferences';
import { AudioPreferences } from '@app/sound/audio-preferences';
import { Auth } from '@app/user-account/auth';
import { getUserDataService } from '@app/user-account/user-data-service';

export type FirstRunPart = 'setup' | 'tour';
export const FIRST_RUN_KEY = '__SR_FIRST_RUN__';
const COOKIE = 'sr-first-run';

/** The cookie `sr-first-run` is `on` or `off`. Without it, a browser that a test drives is left alone. */
export function firstRunAllowed(cookies: string, isAutomated: boolean): boolean {
  const list = cookies.split(/;\s*/u);

  return !list.includes(`${COOKIE}=off`) && (!isAutomated || list.includes(`${COOKIE}=on`));
}

export const isFirstRunAllowed = (): boolean => firstRunAllowed(document.cookie, navigator.webdriver === true);

export function hasSeen(part: FirstRunPart): boolean {
  try {
    return JSON.parse(localStorage.getItem(FIRST_RUN_KEY) ?? '{}')[part] === true;
  } catch {
    return false;
  }
}

export function setSeen(part: FirstRunPart, isSeen = true): void {
  try {
    localStorage.setItem(FIRST_RUN_KEY, JSON.stringify({ setup: hasSeen('setup'), tour: hasSeen('tour'), [part]: isSeen }));
  } catch {
    /* Without storage the setup is offered again. */
  }
}

/** Copies the settings to app_preferences. The device keeps its own copy, so a failure changes nothing here. */
export async function saveToAccount(): Promise<void> {
  try {
    if (!(await Auth.getSession())) return;
    await getUserDataService().updateUserPreferences({
      firstRunSeen: hasSeen('setup'),
      display: { ...displayPreferences.prefs },
      audio: { ...AudioPreferences.getInstance().prefs },
    });
  } catch {
    /* Offline, or an account service that does not take these. */
  }
}

/** The fields of a reply that have the type of the device's own. The others leave the device copy as it is. */
function sent<T extends object>(reply: unknown, device: T): Partial<T> {
  const fields = Object.entries(reply ?? {}).filter(([key, value]) => typeof value === typeof (device as Record<string, unknown>)[key]);

  return Object.fromEntries(fields) as Partial<T>;
}

/** True when the account has been through the setup on another device; its settings then apply here. */
export async function adoptFromAccount(): Promise<boolean> {
  try {
    const saved = await getUserDataService().getUserPreferences();
    if (!saved.firstRunSeen) return false;
    displayPreferences.set(sent(saved.display, displayPreferences.prefs));
    AudioPreferences.getInstance().set(sent(saved.audio, AudioPreferences.getInstance().prefs));
    setSeen('setup');
    setSeen('tour');

    return true;
  } catch {
    return false;
  }
}
