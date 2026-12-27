/**
 * Page side of the simulated radio's programme: the Pine Ridge bulletin recording, decoded once to mono 48 kHz.
 * Workers cannot decode mp3, so the page decodes it and the engine hands the samples to the I/O worker.
 */
import { PINE_RIDGE_BULLETIN_RECORDING } from '@app/experiments/pine-ridge-bulletin-audio';
import { fetchRecording } from '@app/ham/audio/station-receiver-audio';
import { type DecodedClip, decodeAudioFile } from '../audio-decode';
import { SCENE_AUDIO_RATE_HZ } from '../protocol';
import type { SimRadioScene } from './sim-scene';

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

/** The recording starts with the opening call. Pad the tail or trim encoder padding to keep the next pass on time. */
export async function loadSceneProgramme(scene?: SimRadioScene) {
  const recording = scene?.nfmRecording;
  if (!scene || !recording) return { scene, clip: await loadSimProgramme() };
  try {
    const response = await fetch(recording.url);
    if (response.ok && !response.headers.get('content-type')?.includes('text/html')) {
      const decoded = await decodeAudioFile(new File([await response.blob()], recording.url, { type: 'audio/mpeg' }));
      const samples = new Float32Array(recording.periodS * decoded.audioRateHz);
      samples.set(decoded.samples.subarray(0, samples.length));
      const stations = scene.stations.map((tx) => (tx.kind === 'nfm' ? { ...tx, captionOnly: false } : tx));
      return { scene: { ...scene, stations }, clip: { samples, audioRateHz: decoded.audioRateHz } };
    }
  } catch {
    // Missing or undecodable optional recording. The transmitter still modulates its own caption noise.
  }
  return { scene, clip: { samples: new Float32Array(SCENE_AUDIO_RATE_HZ), audioRateHz: SCENE_AUDIO_RATE_HZ } };
}
