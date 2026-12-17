/**
 * @file audio-decode.test - the page-side decode of a picked audio file
 * jsdom has no Web Audio, so AudioContext and OfflineAudioContext are replaced by stand-ins that do what the browser
 * does in outline (average the channels, resample to the context's rate, stop at the requested length). These tests
 * cover the plumbing and limits of decodeAudioFile; the browser's own resampler quality is not measured here.
 */

import { decodeAudioFile, MAX_AUDIO_FILE_BYTES } from '@app/sdr/engine/audio-decode';
import { SCENE_AUDIO_MAX_SECONDS, SCENE_AUDIO_RATE_HZ } from '@app/sdr/engine/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeBuffer {
  duration: number;
  sampleRate: number;
  channels: Float32Array[];
}

let nextDecoded: FakeBuffer | Error;
let offlineArgs: { channels: number; length: number; rate: number } | null;
let closed: number;

/** Tone of `hz` at `amp`, `seconds` long, on `channels` identical channels. */
function toneBuffer(hz: number, amp: number, seconds: number, rate: number, channels = 1): FakeBuffer {
  const n = Math.floor(seconds * rate);
  const ch = Array.from({ length: channels }, () => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate)));

  return { duration: n / rate, sampleRate: rate, channels: ch };
}

class FakeAudioContext {
  decodeAudioData(): Promise<FakeBuffer> {
    return nextDecoded instanceof Error ? Promise.reject(nextDecoded) : Promise.resolve(nextDecoded);
  }

  close(): Promise<void> {
    closed++;

    return Promise.resolve();
  }
}

class FakeOfflineAudioContext {
  destination = {};
  private buffer_: FakeBuffer | null = null;
  constructor(
    channels: number,
    length: number,
    private readonly rate_: number
  ) {
    offlineArgs = { channels, length, rate: rate_ };
  }

  createBufferSource(): { buffer: FakeBuffer | null; connect: () => void; start: () => void } {
    const ctx = this;

    return {
      get buffer() {
        return ctx.buffer_;
      },
      set buffer(b: FakeBuffer | null) {
        ctx.buffer_ = b;
      },
      connect: () => undefined,
      start: () => undefined,
    };
  }

  startRendering(): Promise<{ getChannelData: (i: number) => Float32Array }> {
    const src = this.buffer_!;
    const length = offlineArgs!.length;
    const out = new Float32Array(length);
    const ratio = src.sampleRate / this.rate_;
    const n = src.channels[0].length;
    for (let i = 0; i < length; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const f = pos - i0;
      let sum = 0;
      for (const c of src.channels) {
        sum += (c[Math.min(i0, n - 1)] ?? 0) * (1 - f) + (c[Math.min(i0 + 1, n - 1)] ?? 0) * f;
      }
      out[i] = sum / src.channels.length;
    }

    return Promise.resolve({ getChannelData: () => out });
  }
}

/** jsdom's File has no arrayBuffer(), so the stand-in supplies it. */
const fileOf = (name = 'tone.wav', bytes = 8): File => {
  const f = new File([new Uint8Array(bytes)], name);
  Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new ArrayBuffer(bytes)), configurable: true });

  return f;
};

/** Amplitude and frequency of the strongest component, by a Goertzel scan over 10 Hz bins. */
function dominant(x: Float32Array, rate: number, from = 100, to = 5000): { hz: number; amp: number } {
  let best = { hz: 0, amp: 0 };
  for (let hz = from; hz <= to; hz += 10) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < x.length; i++) {
      const a = (2 * Math.PI * hz * i) / rate;
      re += x[i] * Math.cos(a);
      im -= x[i] * Math.sin(a);
    }
    const amp = (2 * Math.hypot(re, im)) / x.length;
    if (amp > best.amp) {
      best = { hz, amp };
    }
  }

  return best;
}

describe('decodeAudioFile', () => {
  beforeEach(() => {
    offlineArgs = null;
    closed = 0;
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns mono samples at 48 kHz, labelled with the file name without its extension', async () => {
    nextDecoded = toneBuffer(1000, 0.5, 0.5, 44_100);
    const clip = await decodeAudioFile(fileOf('My song.v2.mp3'));
    expect(clip.audioRateHz).toBe(SCENE_AUDIO_RATE_HZ);
    expect(clip.label).toBe('My song.v2');
    expect(offlineArgs).toEqual({ channels: 1, length: 24_000, rate: 48_000 });
    expect(clip.samples).toBeInstanceOf(Float32Array);
    expect(clip.samples.length).toBe(24_000);
  });

  it('keeps a label when the name has no extension', async () => {
    nextDecoded = toneBuffer(1000, 0.5, 0.1, 48_000);
    expect((await decodeAudioFile(fileOf('noext'))).label).toBe('noext');
  });

  it('closes the decoding context, also after a failure', async () => {
    nextDecoded = toneBuffer(1000, 0.5, 0.1, 48_000);
    await decodeAudioFile(fileOf());
    expect(closed).toBe(1);
    nextDecoded = new Error('bad');
    await expect(decodeAudioFile(fileOf())).rejects.toThrow();
    expect(closed).toBe(2);
  });

  it('mixes a stereo file to mono by averaging', async () => {
    const n = 4800;
    nextDecoded = { duration: n / 48_000, sampleRate: 48_000, channels: [new Float32Array(n).fill(0.8), new Float32Array(n).fill(0.2)] };
    const clip = await decodeAudioFile(fileOf());
    expect(clip.samples[100]).toBeCloseTo(0.5, 5);
    expect(offlineArgs?.channels).toBe(1);
  });

  it.each([44_100, 22_050, 96_000])('a 1 kHz tone from %d Hz keeps its frequency (within 10 Hz) and level (within 5%)', async (rate) => {
    nextDecoded = toneBuffer(1000, 0.5, 0.4, rate);
    const clip = await decodeAudioFile(fileOf());
    expect(clip.samples.length).toBe(Math.floor(0.4 * SCENE_AUDIO_RATE_HZ));
    const { hz, amp } = dominant(clip.samples, SCENE_AUDIO_RATE_HZ);
    expect(Math.abs(hz - 1000)).toBeLessThanOrEqual(10);
    expect(amp).toBeGreaterThan(0.5 * 0.95);
    expect(amp).toBeLessThan(0.5 * 1.05);
  });

  it('cuts a long clip to the cap, so the output is never longer than the cap', async () => {
    // Only the duration matters to the length: a small buffer reporting an hour stands in for a long file
    nextDecoded = { ...toneBuffer(1000, 0.5, 1, 8000), duration: 3600 };
    const clip = await decodeAudioFile(fileOf());
    expect(offlineArgs?.length).toBe(SCENE_AUDIO_MAX_SECONDS * SCENE_AUDIO_RATE_HZ);
    expect(clip.samples.length).toBe(SCENE_AUDIO_MAX_SECONDS * SCENE_AUDIO_RATE_HZ);
    // The caller can say what was cut and from how long a file
    expect(clip.cut).toBe(true);
    expect(clip.durationS).toBe(3600);
  });

  it('does not cut a clip just under the cap', async () => {
    nextDecoded = { ...toneBuffer(1000, 0.5, 1, 8000), duration: SCENE_AUDIO_MAX_SECONDS - 1 };
    await decodeAudioFile(fileOf());
    expect(offlineArgs?.length).toBe((SCENE_AUDIO_MAX_SECONDS - 1) * SCENE_AUDIO_RATE_HZ);
    expect((await decodeAudioFile(fileOf())).cut).toBe(false);
  });

  it('rejects a file that decodes to no audio, without rendering', async () => {
    nextDecoded = { duration: 0, sampleRate: 48_000, channels: [new Float32Array(0)] };
    await expect(decodeAudioFile(fileOf())).rejects.toThrow('The file holds no audio.');
    expect(offlineArgs).toBeNull();
  });

  it('rejects a clip too short to make one output frame', async () => {
    nextDecoded = { duration: 0.5 / SCENE_AUDIO_RATE_HZ, sampleRate: 48_000, channels: [new Float32Array(1)] };
    await expect(decodeAudioFile(fileOf())).rejects.toThrow('The file holds no audio.');
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('rejects decoded audio containing %s, with a clear message', async (bad) => {
    const buf = toneBuffer(1000, 0.5, 0.1, 48_000);
    buf.channels[0][100] = bad;
    nextDecoded = buf;
    await expect(decodeAudioFile(fileOf())).rejects.toThrow('The file decoded to invalid audio (not a number).');
  });

  it('rejects a file the decoder cannot read, with a plain message', async () => {
    nextDecoded = new Error('EncodingError');
    await expect(decodeAudioFile(fileOf())).rejects.toThrow('The file could not be decoded as audio.');
  });

  it('refuses an oversized file before reading it', async () => {
    const big = fileOf('big.wav');
    Object.defineProperty(big, 'size', { value: MAX_AUDIO_FILE_BYTES + 1 });
    const read = vi.spyOn(big, 'arrayBuffer');
    await expect(decodeAudioFile(big)).rejects.toThrow('The file is too large to load.');
    expect(read).not.toHaveBeenCalled();
  });

  it('accepts a file exactly at the size limit', async () => {
    nextDecoded = toneBuffer(1000, 0.5, 0.1, 48_000);
    const f = fileOf();
    Object.defineProperty(f, 'size', { value: MAX_AUDIO_FILE_BYTES });
    await expect(decodeAudioFile(f)).resolves.toBeDefined();
  });
});
