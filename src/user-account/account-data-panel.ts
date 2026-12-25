/** @file account-data-panel - "Your data" on the Account page of the profile window */
import { FEEDBACK_CONTACT_URL } from '@app/campaigns/release-stage';
import { Logger } from '@app/logging/logger';
import { missionRuntime } from '@app/mission-runtime';
import { AccountDataNotReadyError, clearBrowserData, deleteAccountData, exportAccountData } from './account-data';
import { supabase } from './supabase-client';

export const DELETE_PHRASE = 'DELETE MY DATA';

export const accountDataHtml = (): string => `<div class="profile-reset profile-data"><h2>Your data</h2>
  <p>Get one file with your saved missions, results, settings, achievements and feedback.</p>
  <button type="button" id="download-data-btn">Download my data</button>
  <h2>Delete my SignalRange data</h2>
  <p>This removes the same data from your account and from this browser. You cannot undo it. Your sign-in stays, because KeepTrack uses it too.</p>
  <form id="delete-data-form" autocomplete="off">
    <label for="delete-data-phrase">Type <strong>${DELETE_PHRASE}</strong> to confirm</label>
    <input type="text" id="delete-data-phrase" spellcheck="false" autocapitalize="characters" />
    <button type="submit" id="delete-data-btn" disabled>Delete my SignalRange data</button>
  </form>
  <p>To delete your whole account, <a id="delete-account-link" href="${FEEDBACK_CONTACT_URL}" target="_blank" rel="noopener noreferrer">send us a request</a>. This also ends your access to KeepTrack and deletes your data there.</p>
  <p class="profile-data-status" id="profile-data-status" role="status"></p></div>`;

function download(name: string, data: unknown): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** `account` gives the player whose profile is shown; `onDeleted` runs once everything is gone */
export function bindAccountData(root: HTMLElement, account: () => string | null, onDeleted: () => void): void {
  const get = <T extends HTMLElement>(id: string): T => root.querySelector<T>(`#${id}`)!;
  const downloadBtn = get<HTMLButtonElement>('download-data-btn');
  const deleteBtn = get<HTMLButtonElement>('delete-data-btn');
  const phrase = get<HTMLInputElement>('delete-data-phrase');
  const say = (text: string): void => {
    get('profile-data-status').textContent = text;
  };
  const isConfirmed = (): boolean => phrase.value.trim() === DELETE_PHRASE;
  const setBusy = (busy: boolean): void => {
    downloadBtn.disabled = busy;
    phrase.disabled = busy;
    deleteBtn.disabled = busy || !isConfirmed();
  };

  phrase.oninput = () => setBusy(false);
  // Letters typed here are not game keys; Tab and Escape still belong to the window
  phrase.onkeydown = (event) => {
    if (event.key !== 'Tab' && event.key !== 'Escape') event.stopPropagation();
  };

  downloadBtn.onclick = async () => {
    const userId = account();
    if (!userId || !supabase) return;
    setBusy(true);
    say('Collecting your data…');
    try {
      const data = await exportAccountData(supabase, userId);
      download(`signalrange-my-data-${data.exportedAt.slice(0, 10)}.json`, data);
      say(data.notIncluded.length ? 'Your file is downloaded, but achievements and feedback are not in it. We cannot read them yet. Try again later.' : 'Your file is downloaded.');
    } catch (error) {
      Logger.error('Account data export failed:', error);
      say('Your data could not be read, so no file was made. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  get<HTMLFormElement>('delete-data-form').onsubmit = async (event) => {
    event.preventDefault();
    const userId = account();
    if (!userId || !supabase || !isConfirmed() || phrase.disabled) return;
    setBusy(true);
    say('Deleting your data…');
    try {
      // A mission that is still open would save itself again. No mission code loaded means no mission is open.
      await missionRuntime()?.ProgressSaveManager.halt();
      await deleteAccountData(supabase, userId);
      phrase.value = '';
      say('');
      onDeleted();
    } catch (error) {
      missionRuntime()?.ProgressSaveManager.resume();
      Logger.error('Account data delete failed:', error);
      say(
        error instanceof AccountDataNotReadyError ? 'Deleting is not available yet. Nothing was deleted.' : 'Not everything could be deleted. Check your connection and try again.'
      );
      setBusy(false);
    }
  };
}

/** Leaves the page after a delete. The open page may have written a setting since, so the browser is cleared again. */
export function leaveAfterDelete(userId: string): void {
  clearBrowserData(userId);
  window.location.assign('/');
}
