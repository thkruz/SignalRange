/** Complex baseband rate the receiver is designed at: covers +-24 kHz */
export const FM_IQ_SAMPLE_RATE = 48000;

/**
 * Creates the receiver's AudioContext. The receiver is designed at 48 kHz complex baseband, so 48 kHz is asked
 * for first. A browser or device that refuses that rate (construction throws) gets the default context instead:
 * the modulation is prepared at `ctx.sampleRate` and the worklet scales its filters with it, so any rate works.
 * Returns null when Web Audio is missing or no context can be built, so callers can report "not available"
 * instead of throwing out of the click handler.
 */
export function createReceiverContext(): AudioContext | null {
  const Ctor: typeof AudioContext | undefined = typeof AudioContext === 'undefined' ? undefined : AudioContext;
  if (typeof Ctor !== 'function') {
    return null;
  }
  // Android's smallest output buffer dropped audio under concurrent canvas rendering.
  // The balanced hint gave both test phones a 20 ms buffer while retaining responsive tuning.
  const latencyHint = typeof navigator !== 'undefined' && /Android/iu.test(navigator.userAgent) ? 'balanced' : 'interactive';
  try {
    return new Ctor({ latencyHint, sampleRate: FM_IQ_SAMPLE_RATE });
  } catch {
    // Rate refused: let the browser pick
  }
  try {
    return new Ctor({ latencyHint });
  } catch {
    return null;
  }
}
