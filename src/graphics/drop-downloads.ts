import { DefaultLoadingManager } from 'three';

/** three.js gives a second request for a file to the first one that still waits: after a download that hangs, trying again would hang too */
export const dropDownloads = (): void => {
  DefaultLoadingManager.abort();
};
