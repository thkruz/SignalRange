export const START_COOKIE = 'sr-start';

export interface MissionStart {
  isExperiment: boolean;
  /** Going on from saved work, or replaying it */
  isCheckpoint: boolean;
  cookies: string;
}

/**
 * Where a mission at a station with rooms begins. Saved work goes on at the computer it was done at.
 * The cookie `sr-start=seated` starts every mission there: playwright.config.ts sets it for all specs.
 */
export function startsSeated({ isExperiment, isCheckpoint, cookies }: MissionStart): boolean {
  return isExperiment || isCheckpoint || cookies.split(/;\s*/u).includes(`${START_COOKIE}=seated`);
}
