import { afterEach, describe, expect, it, vi } from 'vitest';
import { fmVoiceReceiveBandwidth } from '../../../src/experiments/fm-voice-receive-bandwidth';
import type { CaptionCue } from '../../../src/ham/audio/caption-track';
import type { SpeechSource } from '../../../src/ham/audio/fm-receiver-audio';
import type { FmReceiverParams } from '../../../src/ham/audio/fm-receiver-core';
import {
  deriveStationReceiverParams,
  type ReceiverAudioHandle,
  StationReceiverAudio,
  type StationReceiverAudioDeps,
  type StationTransmission,
} from '../../../src/ham/audio/station-receiver-audio';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { SimClockChange } from '../../../src/simulation/sim-clock';
import { harness } from '../manager/harness';

const def = fmVoiceReceiveBandwidth;
const tx: StationTransmission = {
  emitterId: def.transmission.id,
  carrierHz: def.transmission.frequencyHz,
  recording: def.transmission.recording ?? { url: '', captions: [] },
  schedule: def.transmission.schedule,
};

function bench() {
  const h = harness(def.stationFactory(def.defaultParams));
  // Into the first repetition so the bulletin is on the air
  h.advance(2);

  return h;
}

const derive = (m: HamStationManager, last: number | null = null) => deriveStationReceiverParams(m, 'sdr', tx, last).params;

afterEach(() => {
  HamStationManager.destroy();
});

describe('station receiver audio: parameter mapping', () => {
  it('on frequency: signal present, no offset, the radio filter and the simulated C/N0', () => {
    const { m } = bench();
    const p = derive(m);
    const heard = m.liveReception('sdr').find((r) => r.emitterId === tx.emitterId);
    expect(heard).toBeDefined();
    expect(p.signalPresent).toBe(true);
    expect(p.tuningOffsetHz).toBe(0);
    expect(p.filterWidthHz).toBe(15000);
    expect(p.cn0DbHz).toBeCloseTo((heard?.rssiDbm ?? 0) - (heard?.noiseDensityDbmHz ?? 0), 6);
    expect(p.cn0DbHz).toBeGreaterThan(55);
    expect(p.volume).toBeCloseTo(0.6, 6);
    expect(p.squelchDb).toBe(0);
  });

  it('mistuned: offset is tuned minus carrier, sign included', () => {
    const h = bench();
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 146.555 } });
    expect(derive(h.m).tuningOffsetHz).toBe(5000);
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 146.542 } });
    expect(derive(h.m).tuningOffsetHz).toBe(-8000);
  });

  it('antenna disconnected: hiss only (no signal, the speaker still works)', () => {
    const h = bench();
    const feed = h.m.connections().find((c) => (c.a.deviceId === 'sdr' && c.a.portId === 'ant') || (c.b.deviceId === 'sdr' && c.b.portId === 'ant'));
    expect(feed).toBeDefined();
    h.actOk({ type: 'disconnect', connectionId: feed?.id ?? '' });
    const p = derive(h.m, 60);
    expect(p.signalPresent).toBe(false);
    expect(p.volume).toBeGreaterThan(0);
  });

  it('SDR unpowered (laptop off): silence', () => {
    const h = bench();
    h.actOk({ type: 'power', deviceId: 'laptop', on: false });
    const p = derive(h.m, 60);
    expect(p.signalPresent).toBe(false);
    expect(p.volume).toBe(0);
  });

  it('mode not FM: silence', () => {
    const h = bench();
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { mode: 'USB' } });
    const p = derive(h.m, 60);
    expect(p.volume).toBe(0);
    expect(p.signalPresent).toBe(false);
  });

  it('squelch closed: maps to the simulated threshold above the noise in the filter', () => {
    const h = bench();
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { squelch: 10 } });
    const p = derive(h.m);
    const heard = h.m.liveReception('sdr').find((r) => r.emitterId === tx.emitterId);
    const floor = (heard?.noiseDensityDbmHz ?? 0) + 10 * Math.log10(15000);
    // squelch 10 -> -70 dBm in the reception model
    expect(p.squelchDb).toBeCloseTo(-70 - floor, 6);
    expect(heard?.squelchOpen).toBe(false);
    // the bulletin's in-filter CNR is below that, so the audio squelch stays closed too
    expect(p.cn0DbHz - 10 * Math.log10(15000)).toBeLessThan(p.squelchDb);
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { squelch: 1 } });
    expect(derive(h.m).squelchDb).toBeGreaterThan(0);
  });

  it('volume zero: silent speaker, signal still present', () => {
    const h = bench();
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { volume: 0 } });
    const p = derive(h.m);
    expect(p.volume).toBe(0);
    expect(p.signalPresent).toBe(true);
  });

  it('between repetitions the carrier stays up and C/N0 is unchanged', () => {
    const h = bench();
    const on = deriveStationReceiverParams(h.m, 'sdr', tx, null);
    h.advance(15); // t = 17 s: in the loop pause after the spoken passage
    expect(h.m.liveReception('sdr').some((r) => r.emitterId === tx.emitterId)).toBe(true);
    const off = deriveStationReceiverParams(h.m, 'sdr', tx, null);
    expect(off.params.signalPresent).toBe(true);
    expect(off.params.cn0DbHz).toBeCloseTo(on.params.cn0DbHz, 6);
  });
});

class FakeAudio implements ReceiverAudioHandle {
  static live = 0;
  passageS = 14.78;
  isDisposed = false;
  pushes: Partial<FmReceiverParams>[] = [];
  seeks: number[] = [];
  repeats = 0;
  constructor() {
    FakeAudio.live++;
  }
  setParams(u: Partial<FmReceiverParams>): void {
    this.pushes.push(u);
  }
  repeatPassage(): void {
    this.repeats++;
  }
  seek(s: number): void {
    this.seeks.push(s);
  }
  currentCaption(): CaptionCue | null {
    return null;
  }
  captionListeners: Array<(cue: CaptionCue | null) => void> = [];
  onCaption(l: (cue: CaptionCue | null) => void): () => void {
    this.captionListeners.push(l);
    return () => undefined;
  }
  dispose(): void {
    if (!this.isDisposed) {
      FakeAudio.live--;
    }
    this.isDisposed = true;
  }
}

function controller(m: HamStationManager, override: (deps: StationReceiverAudioDeps) => StationReceiverAudioDeps = (d) => d) {
  const started: FakeAudio[] = [];
  const startOptions: unknown[] = [];
  let stationListener: (() => void) | null = null;
  let clockListener: ((c: SimClockChange) => void) | null = null;
  const pausedReasons = new Set<string>();
  const source: SpeechSource = { samples: new Float32Array(48000 * 14.78), sampleRate: 48000 };
  const deps: StationReceiverAudioDeps = {
    createContext: () => null,
    loadRecording: vi.fn(() => Promise.resolve(source)),
    startAudio: (_s, _p, o) => {
      startOptions.push(o);
      const a = new FakeAudio();
      started.push(a);
      return Promise.resolve(a);
    },
    subscribeStation: (l) => {
      stationListener = l;
      return () => {
        stationListener = null;
      };
    },
    clock: {
      onChange: (l) => {
        clockListener = l;
        return () => {
          clockListener = null;
        };
      },
      isPaused: (r) => pausedReasons.has(r),
    },
    onPageHide: () => () => undefined,
  };
  const c = new StationReceiverAudio(m, 'sdr', tx, override(deps));

  return { c, started, startOptions, deps, pausedReasons, station: () => stationListener, clock: () => clockListener };
}

describe('station receiver audio: lifecycle', () => {
  afterEach(() => {
    FakeAudio.live = 0;
  });

  it('start twice gives one instance, aligned to the on-air schedule', async () => {
    const h = bench();
    const k = controller(h.m);
    const a = k.c.start();
    const b = k.c.start();
    await Promise.all([a, b]);
    await k.c.start();
    expect(k.started.length).toBe(1);
    expect(FakeAudio.live).toBe(1);
    // loop period matches the 18 s schedule; seek to t = 2 s into the repetition
    expect(k.startOptions[0]).toMatchObject({ receiver: { loopPauseS: expect.closeTo(18 - 14.78, 3) } });
    expect(k.started[0].seeks.at(-1)).toBeCloseTo(2, 6);
  });

  it('dispose stops the audio and unsubscribes; a later start works', async () => {
    const h = bench();
    const k = controller(h.m);
    await k.c.start();
    k.c.dispose();
    expect(FakeAudio.live).toBe(0);
    expect(k.station()).toBeNull();
    expect(k.clock()).toBeNull();
    await k.c.start();
    expect(FakeAudio.live).toBe(1);
    expect(k.started.length).toBe(2);
    k.c.dispose();
  });

  it('start after the audio disposed itself closes the old context and subscribes once', async () => {
    const h = bench();
    let subscribed = 0;
    let unsubscribed = 0;
    const closed: number[] = [];
    let made = 0;
    const k = controller(h.m, (d) => {
      const baseSubscribe = d.subscribeStation as (l: () => void) => () => void;
      return {
        ...d,
        subscribeStation: (l) => {
          subscribed++;
          const off = baseSubscribe(l);
          return () => {
            unsubscribed++;
            off();
          };
        },
        createContext: () => {
          const id = made++;
          return { state: 'running', close: () => (closed.push(id), Promise.resolve()), resume: () => Promise.resolve() } as unknown as AudioContext;
        },
      };
    });
    await k.c.start();
    // the processor-error path: the audio disposes itself, the controller is not told
    k.started[0].dispose();
    expect(k.c.isPlaying).toBe(false);
    await k.c.start();
    expect(closed).toEqual([0]);
    expect(subscribed - unsubscribed).toBe(1);
    expect(FakeAudio.live).toBe(1);
    k.c.dispose();
    expect(subscribed).toBe(unsubscribed);
    expect(closed).toEqual([0, 1]);
  });

  it('dispose during a pending start leaves nothing playing', async () => {
    const h = bench();
    const k = controller(h.m);
    const p = k.c.start();
    k.c.dispose();
    await p;
    expect(FakeAudio.live).toBe(0);
  });

  it('update() pushes at once after a control change; station updates push too', async () => {
    const h = bench();
    const k = controller(h.m);
    await k.c.start();
    const audio = k.started[0];
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { filterHz: 6000 } });
    k.c.update();
    expect(audio.pushes.at(-1)?.filterWidthHz).toBe(6000);
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { volume: 0 } });
    k.station()?.();
    expect(audio.pushes.at(-1)?.volume).toBe(0);
    k.c.dispose();
  });

  it('switching receiver forgets the old receiver C/N0', () => {
    const h = bench();
    const k = controller(h.m);
    const mem = () => (k.c as unknown as { lastCn0_: number | null }).lastCn0_;
    expect(mem()).not.toBeNull();
    k.c.setDevice('not-a-receiver');
    k.c.update();
    expect(mem()).toBeNull();
    expect(k.c.params.signalPresent).toBe(false);
    k.c.dispose();
  });

  it('game pause pauses the audio and resume realigns it', async () => {
    const h = bench();
    const k = controller(h.m);
    await k.c.start();
    const audio = k.started[0];
    k.pausedReasons.add('menu');
    k.clock()?.('pause');
    expect(audio.pushes.at(-1)?.paused).toBe(true);
    const seeks = audio.seeks.length;
    k.pausedReasons.clear();
    k.clock()?.('pause');
    expect(audio.pushes.at(-1)?.paused).toBe(false);
    expect(audio.seeks.length).toBe(seeks + 1);
    k.c.dispose();
  });

  it('captions come from the transmission recording; repeatPassage reaches the audio', async () => {
    const h = bench();
    const k = controller(h.m);
    expect(k.c.captionAt(6)?.text).toContain('antenna workshop');
    expect(k.c.captionAt(5)).toBeNull();
    const cue = vi.fn();
    k.c.onCaption(cue);
    await k.c.start();
    expect(k.started[0].captionListeners).toContain(cue);
    k.c.repeatPassage();
    expect(k.started[0].repeats).toBe(1);
    k.c.dispose();
  });
});

describe('station receiver audio: schedule position and repeat', () => {
  afterEach(() => {
    FakeAudio.live = 0;
  });

  it('position follows the on-air schedule before audio starts; the loop pause is between repeats', () => {
    const h = bench();
    const k = controller(h.m);
    expect(k.c.positionS()).toBeCloseTo(2, 6);
    expect(k.c.betweenRepeats()).toBe(false);
    h.advance(14); // t = 16 s, after the last phrase (ends 14.66 s)
    expect(k.c.betweenRepeats()).toBe(true);
    h.advance(3); // t = 19 s, 1 s into the next repetition
    expect(k.c.positionS()).toBeCloseTo(1, 6);
    expect(k.c.betweenRepeats()).toBe(false);
  });

  it('repeat passage restarts the recording and later resyncs keep the new phase', async () => {
    const h = bench();
    const k = controller(h.m);
    await k.c.start();
    h.advance(3); // t = 5 s
    k.c.repeatPassage();
    expect(k.started[0].repeats).toBe(1);
    h.advance(2); // t = 7 s: 2 s after the repeat
    k.clock()?.('jump');
    expect(k.started[0].seeks.at(-1)).toBeCloseTo(2, 6);
    k.c.dispose();
    expect(k.c.positionS()).toBeCloseTo(2, 6);
  });
});
