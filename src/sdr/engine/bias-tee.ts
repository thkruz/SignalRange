/**
 * @file bias-tee - What the RTL-SDR driver found on the radio's antenna power (bias tee), and what to tell the player
 * @description Pure: no browser or driver imports, so the I/O worker, the page and the tests read the same facts. The
 * driver never turns antenna power on; it reads the state at start, switches it off if it was on, and refuses to start
 * when it cannot show that it is off. Nothing here can turn a bias tee on.
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */

/** What the driver read from the radio's antenna-power register at start */
export type BiasTeeObserved = 'off' | 'on' | 'unknown';
/** The outcome of the driver's switch-off at start */
export type BiasTeeForcedOff = 'not-checked' | 'not-needed' | 'verified' | 'unverified' | 'still-on';

export interface BiasTeeStatus {
  biasTeeObserved: BiasTeeObserved;
  biasTeeForcedOff: BiasTeeForcedOff;
}

const OBSERVED: readonly string[] = ['off', 'on', 'unknown'];
const FORCED_OFF: readonly string[] = ['not-checked', 'not-needed', 'verified', 'unverified', 'still-on'];

/** Shown when the radio's antenna power is on and would not switch off */
export const BIAS_TEE_STILL_ON_TEXT = "The radio's antenna power (bias tee) is on and would not switch off. Unplug the radio, wait a few seconds, plug it back in, and try again.";
/** Shown when the radio's antenna power state could not be read or confirmed off */
export const BIAS_TEE_UNVERIFIED_TEXT = "Could not confirm the radio's antenna power (bias tee) is off. Unplug the radio, plug it back in, and try again.";
/** Shown, one line, when the start worked after the driver switched antenna power off */
export const BIAS_TEE_SWITCHED_OFF_NOTE = 'Antenna power (bias tee) was on and has been switched off.';

/** The two status fields from a driver's `info.hardware`, or null when it carries neither (a HackRF, a recording) */
export function biasTeeStatusOf(hardware: unknown): BiasTeeStatus | null {
  if (typeof hardware !== 'object' || hardware === null) {
    return null;
  }
  const h = hardware as Record<string, unknown>;
  if (typeof h.biasTeeObserved !== 'string' && typeof h.biasTeeForcedOff !== 'string') {
    return null;
  }

  return {
    biasTeeObserved: OBSERVED.includes(h.biasTeeObserved as string) ? (h.biasTeeObserved as BiasTeeObserved) : 'unknown',
    // A value this program does not know is not shown as verified
    biasTeeForcedOff: FORCED_OFF.includes(h.biasTeeForcedOff as string) ? (h.biasTeeForcedOff as BiasTeeForcedOff) : 'unverified',
  };
}

const SUFFIX = /\[bias tee: observed (\S+), off-write (\S+)\]\s*$/u;

/**
 * The refusal a failed-start message names, or null when it is about something else. Reads the driver's closing
 * "[bias tee: observed X, off-write Y]" and its two plain sentences; an unknown outcome is treated as unconfirmed.
 */
export function biasTeeRefusalOf(message: string): 'still-on' | 'unverified' | null {
  if (/bias tee still reads on/u.test(message)) {
    return 'still-on';
  }
  const m = SUFFIX.exec(message);
  if (m) {
    if (m[2] === 'still-on') {
      return 'still-on';
    }
    if (m[2] === 'unverified' || m[1] === 'unknown') {
      return 'unverified';
    }
  }

  return /bias tee (?:state )?could not be read|bias tee off write could not be read back/u.test(message) ? 'unverified' : null;
}

/** Plain text for a start that was refused for a bias-tee reason; any other message comes back unchanged */
export function plainStartError(message: string): string {
  const refusal = biasTeeRefusalOf(message);
  if (refusal === 'still-on') {
    return BIAS_TEE_STILL_ON_TEXT;
  }

  return refusal === 'unverified' ? BIAS_TEE_UNVERIFIED_TEXT : message;
}

/** The one-line note for a radio whose antenna power the driver had to switch off, else null */
export function biasTeeNote(status: BiasTeeStatus | null | undefined): string | null {
  return status?.biasTeeForcedOff === 'verified' ? BIAS_TEE_SWITCHED_OFF_NOTE : null;
}
