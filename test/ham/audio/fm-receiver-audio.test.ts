import { CaptionTrack } from '@app/ham/audio/caption-track';
import { FmReceiverAudio, type VolumeSource } from '@app/ham/audio/fm-receiver-audio';
import type { FmToWorkletMessage } from '@app/ham/audio/fm-receiver-messages';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakePort {
  posted: FmToWorkletMessage[];
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(msg: FmToWorkletMessage): void;
  emitStatus(positionS: number): void;
  lastParams(): Record<string, unknown> | undefined;
}

function fakePort(): FakePort {
  const port: FakePort = {
    posted: [],
    onmessage: null,
    postMessage(msg) {
      port.posted.push(msg);
      if (msg.type === 'init') {
        queueMicrotask(() => port.onmessage?.({ data: { type: 'ready', passageS: 1, cycleS: 2 } }));
      }
    },
    emitStatus(positionS) {
      port.onmessage?.({
        data: { type: 'status', status: { positionS, inLoopPause: false, loopCount: 0, estimatedCnrDb: 25, squelchOpen: true }, cpuMsPerQuantum: 0.1, cpuMsMax: 0.2 },
      });
    },
    lastParams() {
      const p = [...port.posted].reverse().find((m) => m.type === 'params' || m.type === 'init');

      return p && 'params' in p ? (p.params as Record<string, unknown>) : undefined;
    },
  };

  return port;
}

const nodes: FakeNode[] = [];
class FakeNode {
  port = fakePort();
  connected = true;

  constructor() {
    nodes.push(this);
  }

  connect(): void {
    this.connected = true;
  }

  disconnect(): void {
    this.connected = false;
  }
}

function fakeContext() {
  return {
    state: 'running',
    sampleRate: 48000,
    destination: {},
    audioWorklet: { addModule: vi.fn(async () => undefined) },
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
}

const volume: VolumeSource = { volume: () => 0.5, onChange: () => () => undefined };
const source = { samples: new Float32Array(2400), sampleRate: 24000 };

describe('FmReceiverAudio', () => {
  beforeEach(() => {
    nodes.length = 0;
    vi.stubGlobal('AudioWorkletNode', FakeNode);
  });
  afterEach(() => {
    FmReceiverAudio.active?.dispose();
    vi.unstubAllGlobals();
  });

  it('never plays two receivers at once', async () => {
    const ctx = fakeContext();
    const opts = { context: ctx as unknown as AudioContext, workletUrl: 'w.js', volumeSource: volume };
    const a = await FmReceiverAudio.start(source, {}, opts);
    const b = await FmReceiverAudio.start(source, {}, opts);
    expect(a.isDisposed).toBe(true);
    expect(nodes[0].connected).toBe(false);
    expect(nodes[0].port.posted.at(-1)?.type).toBe('dispose');
    expect(FmReceiverAudio.active).toBe(b);
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    // A context passed in by the caller stays open.
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('applies the settings volume, mute and pause', async () => {
    const rx = await FmReceiverAudio.start(source, { volume: 0.8 }, { context: fakeContext() as unknown as AudioContext, workletUrl: 'w.js', volumeSource: volume });
    const port = nodes[0].port;
    expect(port.lastParams()?.volume).toBeCloseTo(0.4, 6);
    rx.setMuted(true);
    expect(port.lastParams()?.volume).toBe(0);
    rx.setMuted(false);
    rx.pause();
    expect(port.lastParams()?.paused).toBe(true);
    expect(port.lastParams()?.volume).toBeCloseTo(0.4, 6);
    rx.repeatPassage();
    expect(port.posted.at(-1)?.type).toBe('repeat');
  });

  it('reports the caption at the playback position', async () => {
    const captions = new CaptionTrack([
      { startS: 0, endS: 1, text: 'One.' },
      { startS: 1.5, endS: 2, text: 'Two.' },
    ]);
    const rx = await FmReceiverAudio.start(source, {}, { context: fakeContext() as unknown as AudioContext, workletUrl: 'w.js', volumeSource: null, captions });
    const seen: (string | null)[] = [];
    rx.onCaption((cue) => seen.push(cue?.text ?? null));
    const port = nodes[0].port;
    port.emitStatus(0.5);
    port.emitStatus(0.6);
    port.emitStatus(1.2);
    port.emitStatus(1.7);
    expect(seen).toEqual(['One.', null, 'Two.']);
    expect(rx.currentCaption()?.text).toBe('Two.');
    expect(rx.cpu.mean).toBeCloseTo(0.1, 6);
  });

  it('copies the deviation track it sends to the worklet', async () => {
    await FmReceiverAudio.start(source, {}, { context: fakeContext() as unknown as AudioContext, workletUrl: 'w.js', volumeSource: null });
    const init = nodes[0].port.posted.find((m) => m.type === 'init');
    expect(init && init.type === 'init' && init.deviationHz.length).toBe(4800);
  });

  it('reloads the worklet if module evaluation did not register the processor', async () => {
    const ctx = fakeContext();
    const opts = { context: ctx as unknown as AudioContext, workletUrl: 'bad.js', volumeSource: null };
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        constructor() {
          throw new Error('processor missing');
        }
      }
    );
    await expect(FmReceiverAudio.start(source, {}, opts)).rejects.toThrow('processor missing');
    vi.stubGlobal('AudioWorkletNode', FakeNode);
    await FmReceiverAudio.start(source, {}, { ...opts, workletUrl: 'fixed.js' });
    expect(ctx.audioWorklet.addModule).toHaveBeenLastCalledWith('fixed.js');
  });

  it('allows a new start on a shared context after both module load attempts fail', async () => {
    const ctx = fakeContext();
    const opts = { context: ctx as unknown as AudioContext, workletUrl: 'w.js', volumeSource: null };
    const failure = new Error('offline');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      ctx.audioWorklet.addModule.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
      await expect(FmReceiverAudio.start(source, {}, opts)).rejects.toThrow('offline');
      const rx = await FmReceiverAudio.start(source, {}, opts);
      expect(rx.passageS).toBe(1);
      expect(ctx.audioWorklet.addModule).toHaveBeenCalledTimes(3);
    } finally {
      log.mockRestore();
    }
  });
});
