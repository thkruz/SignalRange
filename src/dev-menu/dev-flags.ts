/**
 * @file dev-flags - Switches that change the game for a developer
 * @description A development or test build reads them from `window`, so a test can set them before the page starts. A
 * production build keeps them here, where only the developer menu can set them.
 */

declare global {
  interface Window {
    DEVELOPER_MODE?: boolean;
    AUTO_CLOSE_DIALOGS?: boolean;
    UNLOCK_ALL_SCENARIOS?: boolean;
    FORCE_ENGINEERING_BUTTON?: boolean;
  }
}

export type DevFlag = 'AUTO_CLOSE_DIALOGS' | 'UNLOCK_ALL_SCENARIOS' | 'FORCE_ENGINEERING_BUTTON';

const flags: { [flag in DevFlag]?: boolean } = {};

export const devFlag = (flag: DevFlag): boolean => (__DEV_HOOKS__ ? window : flags)[flag] === true;

export function setDevFlag(flag: DevFlag, isOn: boolean): void {
  (__DEV_HOOKS__ ? window : flags)[flag] = isOn;
}

/** `window.DEVELOPER_MODE`, for tests and the browser console of a development build. Always false in production. */
export const isDeveloperMode = (): boolean => __DEV_HOOKS__ && window.DEVELOPER_MODE === true;
