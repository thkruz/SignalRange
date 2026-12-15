/**
 * @file voice-timing - Where a voice transmission is in its speech, for the spectrum display
 * @description The spectrum shows FM voice widening with syllables and collapsing to a carrier in pauses. When the
 * SDR view has the station receiver audio port, its recording position (the audio position while it plays, the
 * on-air schedule otherwise) and caption cues say whether words are being spoken.
 */

import type { SdrAudioPort } from './sdr-audio-port';
import type { VoiceCue } from './spectrum-synth';
import { StationSdrAudioPort } from './station-audio-port';

export interface VoiceTiming {
  /** Emitter id (reception results carry it as emitterId) */
  emitterId: string;
  carrierHz: number;
  cues: readonly VoiceCue[];
  /** Seconds into the recording loop, null before the first repetition */
  positionS(): number | null;
}

const timings_ = new WeakMap<StationSdrAudioPort, VoiceTiming>();

/** Speech timing from an audio port, or null when the port has none (the null port, a bench radio) */
export function voiceTimingOf(port: SdrAudioPort | null | undefined): VoiceTiming | null {
  if (!(port instanceof StationSdrAudioPort)) {
    return null;
  }
  let timing = timings_.get(port);
  if (!timing) {
    const t = port.transmission;
    timing = { emitterId: t.emitterId, carrierHz: t.carrierHz, cues: t.recording.captions, positionS: () => port.rx.positionS() };
    timings_.set(port, timing);
  }

  return timing;
}
