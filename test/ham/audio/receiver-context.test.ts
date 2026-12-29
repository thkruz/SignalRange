import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReceiverContext, FM_IQ_SAMPLE_RATE } from '../../../src/ham/audio/receiver-context';

class FakeContext {
  static refuseRates = false;
  static made: Array<AudioContextOptions | undefined> = [];
  readonly sampleRate: number;
  constructor(options?: AudioContextOptions) {
    FakeContext.made.push(options);
    if (options?.sampleRate && FakeContext.refuseRates) {
      throw new DOMException('rate not supported', 'NotSupportedError');
    }
    this.sampleRate = options?.sampleRate ?? 96000;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeContext.refuseRates = false;
  FakeContext.made = [];
});

describe('createReceiverContext', () => {
  it('asks for the 48 kHz the receiver is designed at', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    const ctx = createReceiverContext() as unknown as FakeContext;
    expect(ctx.sampleRate).toBe(FM_IQ_SAMPLE_RATE);
    expect(FakeContext.made).toHaveLength(1);
  });

  it('uses balanced buffering on Android including when falling back to the native rate', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 16)' });
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.refuseRates = true;
    createReceiverContext();
    expect(FakeContext.made.map((o) => o?.latencyHint)).toEqual(['balanced', 'balanced']);
  });

  it('keeps interactive latency on desktop', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
    vi.stubGlobal('AudioContext', FakeContext);
    createReceiverContext();
    expect(FakeContext.made[0]?.latencyHint).toBe('interactive');
  });

  it('falls back to the device default when the browser refuses the rate', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.refuseRates = true;
    const ctx = createReceiverContext() as unknown as FakeContext;
    expect(ctx.sampleRate).toBe(96000);
    expect(FakeContext.made.map((o) => o?.sampleRate)).toEqual([FM_IQ_SAMPLE_RATE, undefined]);
  });

  it('returns null, not a throw, when Web Audio is missing or cannot be built', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(createReceiverContext()).toBeNull();
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('no audio device');
        }
      }
    );
    expect(createReceiverContext()).toBeNull();
  });
});
