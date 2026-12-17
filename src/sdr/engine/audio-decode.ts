/**
 * Page side of programme audio for a simulated station: decodes a user's audio file, mixes it to mono and resamples
 * it to SCENE_AUDIO_RATE_HZ. Receive only: this produces numbers for the receiver's own synthesis and touches no radio.
 */
import { SCENE_AUDIO_MAX_SECONDS, SCENE_AUDIO_RATE_HZ } from './protocol';

export interface DecodedClip {
  samples: Float32Array;
  audioRateHz: number;
  label: string;
  /** True when the file is longer than the cap and only its start was kept */
  cut: boolean;
  /** Length of the whole file, seconds, before any cut */
  durationS: number;
}

/** Longest file read, bytes; a larger one is refused before decoding (decoded float audio is far larger than the file). */
export const MAX_AUDIO_FILE_BYTES = 64 * 1024 * 1024;

/**
 * Decodes a file with the browser's own decoder, then renders it through an offline context of one channel at the
 * fixed rate. The browser's down-mix averages the channels and its resampler filters, so the clip is mono and
 * band-limited at the new rate. A clip longer than the cap is cut while rendering, so a long file never becomes a
 * long buffer on the page.
 */
export async function decodeAudioFile(file: File): Promise<DecodedClip> {
  if (file.size > MAX_AUDIO_FILE_BYTES) {
    throw new Error('The file is too large to load.');
  }
  const bytes = await file.arrayBuffer();
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error('The file could not be decoded as audio.');
  } finally {
    void ctx.close();
  }
  const seconds = Math.min(decoded.duration, SCENE_AUDIO_MAX_SECONDS);
  const frames = Math.floor(seconds * SCENE_AUDIO_RATE_HZ);
  if (frames <= 0) {
    throw new Error('The file holds no audio.');
  }
  const offline = new OfflineAudioContext(1, frames, SCENE_AUDIO_RATE_HZ);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0).slice();
  // A damaged file can decode to NaN or infinity, which would reach the modulator as a broken carrier
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) {
      throw new Error('The file decoded to invalid audio (not a number).');
    }
  }

  return { samples, audioRateHz: SCENE_AUDIO_RATE_HZ, label: file.name.replace(/\.[^.]+$/u, ''), cut: decoded.duration > SCENE_AUDIO_MAX_SECONDS, durationS: decoded.duration };
}
