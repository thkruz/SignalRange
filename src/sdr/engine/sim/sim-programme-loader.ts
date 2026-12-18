/**
 * Page side of the simulated radio's programme: the Pine Ridge bulletin recording, decoded once to mono 48 kHz.
 * Workers cannot decode mp3, so the page decodes it and the engine hands the samples to the I/O worker.
 */
import { PINE_RIDGE_BULLETIN_RECORDING } from '@app/experiments/pine-ridge-bulletin-audio';
import { fetchRecording } from '@app/ham/audio/station-receiver-audio';
import { type DecodedClip, decodeAudioFile } from '../audio-decode';

let programme_: Promise<DecodedClip> | null = null;

/** The decoded bulletin. A failed load is forgotten, so the next start tries again. */
export function loadSimProgramme(): Promise<DecodedClip> {
  // The same loader the bench receiver uses: the CDN copy, then the same path on this origin when the CDN refuses CORS
  programme_ ??= fetchRecording(PINE_RIDGE_BULLETIN_RECORDING.url)
    .then((bytes) => decodeAudioFile(new File([bytes], 'pine-ridge-bulletin.mp3', { type: 'audio/mpeg' })))
    .catch((e: unknown) => {
      programme_ = null;
      throw e;
    });

  return programme_;
}
