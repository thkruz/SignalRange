// sim-tells-6: the sixth realism round for the simulated RTL-SDR (blind trial 5)

import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { backgroundPlan } from '@app/sdr/engine/sim/sim-background';
import { buildProgrammeTracks, type ProgrammeClip, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { type BuilderReply, type BuilderRequest, type BuilderWorkerLike, handleBuilderRequest, ProgrammeBuilderClient } from '@app/sdr/engine/sim/sim-programme-builder';
import { SceneRenderer, STAND_IN_CROSSFADE_S } from '@app/sdr/engine/sim/sim-scene';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const FS = 2_048_000;
const N = 16_384;
let clip: ProgrammeClip;

beforeAll(() => {
  const rate = 48_000;
  const s = new Float32Array(rate * 3);
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    s[i] = 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.4 * Math.sin(2 * Math.PI * (800 + 600 * t) * t);
  }
  clip = { samples: s, audioRateHz: rate };
});

/** A worker stand-in that runs the builder's handler in the same thread, one message per flush. */
class InlineWorker implements BuilderWorkerLike {
  onmessage: ((e: { data: BuilderReply }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  private readonly state_ = { tracks: null as ProgrammeTracks | null };
  private readonly queue_: BuilderRequest[] = [];
  postMessage(m: BuilderRequest): void {
    this.queue_.push(m);
  }
  flush(): void {
    const m = this.queue_.shift();
    if (m) {
      const r = handleBuilderRequest(this.state_, m);
      if (r) {
        this.onmessage?.({ data: r });
      }
    }
  }
  terminate(): void {}
}

const power = (x: Float32Array): number => {
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    p += (x[i] as number) ** 2;
  }

  return p / (x.length / 2);
};

describe('programmes built off the stream (item 7)', () => {
  it('render never builds with deferBuild: the station plays a stand-in, then its programme once adopted', () => {
    const tracks = buildProgrammeTracks(clip, BULLETIN_PERIOD_S);
    const worker = new InlineWorker();
    const client = new ProgrammeBuilderClient(worker, tracks, clip, BULLETIN_PERIOD_S, () => {
      throw new Error('builder failed');
    });
    worker.flush(); // init
    const tx = SANDBOX_SCENE.find((t) => t.programme && Math.abs(t.frequencyHz - 97.3e6) < 1e3) ?? SANDBOX_SCENE.find((t) => t.programme);
    expect(tx).toBeDefined();
    const sr = new SceneRenderer([tx!], tracks, 4102, { deferBuild: true });
    sr.prepare(FS);
    const x = new Float32Array(2 * N);
    const t0 = performance.now();
    sr.render(x, N, 0, tx!.frequencyHz, FS);
    expect(performance.now() - t0).toBeLessThan(200);
    // On the air from the first block, on its stand-in
    expect(power(x)).toBeGreaterThan(0);
    expect(sr.isStandIn(tx!.id)).toBe(true);
    expect(tracks.has(tx!.programme!, tx!.kind === 'wfm-stereo', tx!.id)).toBe(false);

    const job = sr.nextBuildJob(tx!.frequencyHz, FS);
    expect(job).toEqual({ kind: 'programme', format: tx!.programme, stereo: tx!.kind === 'wfm-stereo', variant: tx!.id });
    client.request(job!);
    expect(client.busy).toBe(true);
    worker.flush();
    expect(client.busy).toBe(false);
    expect(tracks.has(tx!.programme!, tx!.kind === 'wfm-stereo', tx!.id)).toBe(true);
    expect(sr.nextBuildJob(tx!.frequencyHz, FS)).toBeNull();

    // Its programme took over: the stand-in is gone after the cross-fade
    for (let k = 1; k < 80; k++) {
      x.fill(0);
      sr.render(x, N, k * N, tx!.frequencyHz, FS);
    }
    expect(sr.isStandIn(tx!.id)).toBe(false);
  }, 120_000);

  it('a failed builder hands the build back to the scene', () => {
    const tracks = buildProgrammeTracks(clip, BULLETIN_PERIOD_S);
    const worker = new InlineWorker();
    let failed = '';
    const client = new ProgrammeBuilderClient(worker, tracks, clip, BULLETIN_PERIOD_S, (m) => {
      failed = m;
    });
    worker.onerror?.(new Error('x'));
    expect(failed).not.toBe('');
    expect(client.busy).toBe(true);
    expect(client.failed).toBe(true);
  });
});

describe('distant co-channel stations (items 1 and 2)', () => {
  const occupied = SANDBOX_SCENE.map((t) => t.frequencyHz);
  it('a sixth of occupied raster slots hold a rendered faint station near the floor; a strong one is rare', () => {
    let slots = 0;
    let faint = 0;
    let strong = 0;
    for (let i = 0; i < 25; i++) {
      const plan = backgroundPlan((i + 1) * 7919, occupied);
      for (const n of plan.neighbours) {
        slots++;
        if (n.excessDb >= -1 && n.excessDb < 3) faint++;
        if (n.excessDb >= 3) strong++;
      }
    }
    // Blind trial 5: both real empty channels held a diffuse patch 3.0 to 3.5 dB over the floor at its peak (excess about 0.5 dB)
    expect(slots / (25 * 101)).toBeGreaterThan(0.35);
    // The faint share is capped by render time: every rendered neighbour costs a full FM synthesis
    expect(faint / slots).toBeGreaterThan(0.12);
    expect(faint / slots).toBeLessThan(0.25);
    expect(strong / slots).toBeLessThan(0.06);
  });
  it('the shipped seed has no strong station on the trial empty channel 90.5 MHz', () => {
    const plan = backgroundPlan(4102, occupied);
    const nb = plan.neighbours.find((n) => Math.abs(n.frequencyHz - 90.5e6) < 1);
    expect(nb === undefined || nb.excessDb < 3).toBe(true);
  });
});

/** Rms instantaneous frequency of interleaved I/Q, Hz (the carrier's deviation; the carrier sits at 0 Hz). */
const rmsDeviationHz = (x: Float32Array, fs: number): number => {
  let p = 0;
  let mean = 0;
  const n = x.length / 2 - 1;
  const f: number[] = [];
  for (let i = 1; i <= n; i++) {
    const re = (x[2 * i] as number) * (x[2 * i - 2] as number) + (x[2 * i + 1] as number) * (x[2 * i - 1] as number);
    const im = (x[2 * i + 1] as number) * (x[2 * i - 2] as number) - (x[2 * i] as number) * (x[2 * i - 1] as number);
    const v = (Math.atan2(im, re) * fs) / (2 * Math.PI);
    f.push(v);
    mean += v / n;
  }
  for (const v of f) {
    p += (v - mean) ** 2;
  }

  return Math.sqrt(p / n);
};

describe('stand-in programme until the built one arrives (sim-tells-6 finish)', () => {
  const tx = SANDBOX_SCENE.find((t) => t.programme && Math.abs(t.frequencyHz - 97.3e6) < 1e3)!;
  const blocks = (sr: SceneRenderer, from: number, count: number): Float32Array => {
    const all = new Float32Array(2 * N * count);
    for (let k = 0; k < count; k++) {
      const x = all.subarray(2 * N * k, 2 * N * (k + 1));
      sr.render(x, N, (from + k) * N, tx.frequencyHz, FS);
    }

    return all;
  };

  it('a station is on the air at its level and occupied width from the first block, before its programme is built', () => {
    // The reference: the same station with its programme built in place
    const ref = new SceneRenderer([tx], buildProgrammeTracks(clip, BULLETIN_PERIOD_S), 4102);
    ref.prepare(FS);
    const tracks = buildProgrammeTracks(clip, BULLETIN_PERIOD_S);
    // The neighbour loop a stand-in plays is built first in a session (it is the builder's first job after the view's stations)
    tracks.adoptNeighbour('music-hot', buildProgrammeTracks(clip, BULLETIN_PERIOD_S).neighbour('music-hot'));
    const sr = new SceneRenderer([tx], tracks, 4102, { deferBuild: true });
    sr.prepare(FS);
    const a = blocks(ref, 0, 24);
    const b = blocks(sr, 0, 24);
    expect(sr.isStandIn(tx.id)).toBe(true);
    const first = new Float32Array(b.subarray(0, 2 * N));
    // Level: within 0.5 dB of the built station from the very first block
    expect(Math.abs(10 * Math.log10(power(first) / power(a.subarray(0, 2 * N))))).toBeLessThan(0.5);
    // Occupied width: its rms deviation within 25 % of the built programme's over 0.2 s
    const devRef = rmsDeviationHz(a, FS);
    const devStand = rmsDeviationHz(b, FS);
    expect(devStand / devRef).toBeGreaterThan(0.75);
    expect(devStand / devRef).toBeLessThan(1.25);
    // And so with the noise stand-in before any loop is built
    const bare = new SceneRenderer([tx], buildProgrammeTracks(clip, BULLETIN_PERIOD_S), 4102, { deferBuild: true });
    bare.prepare(FS);
    const devNoise = rmsDeviationHz(blocks(bare, 0, 24), FS);
    expect(devNoise / devRef).toBeGreaterThan(0.75);
    expect(devNoise / devRef).toBeLessThan(1.25);
  }, 120_000);

  it('no level step of more than 1 dB at the cross-fade to the built programme', () => {
    const built = buildProgrammeTracks(clip, BULLETIN_PERIOD_S);
    const tracks = buildProgrammeTracks(clip, BULLETIN_PERIOD_S);
    const sr = new SceneRenderer([tx], tracks, 4102, { deferBuild: true });
    sr.prepare(FS);
    blocks(sr, 0, 8);
    tracks.adopt(tx.programme!, tx.kind === 'wfm-stereo', tx.id, built.programme(tx.programme!, tx.kind === 'wfm-stereo', tx.id));
    const count = Math.ceil(((STAND_IN_CROSSFADE_S + 0.1) * FS) / N);
    const x = blocks(sr, 8, count);
    const win = 1024;
    let prev = 0;
    let worst = 0;
    const devs: number[] = [];
    for (let i = 0; i + 2 * win <= x.length; i += 2 * win) {
      const w = x.subarray(i, i + 2 * win);
      const db = 10 * Math.log10(power(w));
      if (i > 0) {
        worst = Math.max(worst, Math.abs(db - prev));
      }
      prev = db;
      devs.push(rmsDeviationHz(w, FS));
    }
    expect(worst).toBeLessThan(1);
    // The width does not collapse half way through the fade (equal-power gains)
    const third = Math.floor(devs.length / 3);
    const mid = devs.slice(third, 2 * third).reduce((s, v) => s + v, 0) / third;
    const ends = (devs.slice(0, third).reduce((s, v) => s + v, 0) + devs.slice(-third).reduce((s, v) => s + v, 0)) / (2 * third);
    expect(mid / ends).toBeGreaterThan(0.8);
    expect(sr.isStandIn(tx.id)).toBe(false);
  }, 120_000);
});

describe('the stream while a programme builds (sim-tells-6 finish)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps its block cadence, with no samples lost, while the builder is still working', async () => {
    vi.useFakeTimers();
    const tracks = buildProgrammeTracks(clip, BULLETIN_PERIOD_S);
    // A builder that never answers: the build is still running for the whole test
    const silent: BuilderWorkerLike = { postMessage: () => undefined, onmessage: null, onerror: null, terminate: () => undefined };
    const builder = new ProgrammeBuilderClient(silent, tracks, clip, BULLETIN_PERIOD_S, () => undefined);
    const src = new SimulatedRtlsdrSource({
      centerFrequencyHz: 97.3e6,
      sampleRateHz: FS,
      tunerGainDb: 8.7,
      transferBytes: 2 * N,
      seed: 4102,
      scene: SANDBOX_SCENE,
      tracks,
      builder,
      now: () => Date.now(),
    });
    let frames = 0;
    const sink = {
      pressure: 'ok',
      push: (f: { count: number }) => {
        frames++;
        return { accepted: f.count };
      },
    };
    await src.start(sink as unknown as Parameters<SimulatedRtlsdrSource['start']>[0]);
    const periodMs = (N / FS) * 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(builder.busy).toBe(true);
    // Every block on time: 1 s of stream, one block per period
    expect(Math.abs(frames - Math.floor(1000 / periodMs) - 1)).toBeLessThanOrEqual(1);
    expect(src.stats.samplesLost).toBe(0n);
    await src.stop();
  }, 120_000);
});
