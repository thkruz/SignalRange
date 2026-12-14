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
