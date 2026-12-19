// sim-tells-6: the sixth realism round for the simulated RTL-SDR (blind trial 5)

import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { backgroundPlan } from '@app/sdr/engine/sim/sim-background';
import { buildProgrammeTracks, type ProgrammeClip, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { type BuilderReply, type BuilderRequest, type BuilderWorkerLike, handleBuilderRequest, ProgrammeBuilderClient } from '@app/sdr/engine/sim/sim-programme-builder';
import { SceneRenderer } from '@app/sdr/engine/sim/sim-scene';
import { beforeAll, describe, expect, it } from 'vitest';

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
  it('render never builds with deferBuild: the station is absent, then fades in once its programme is adopted', () => {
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
    expect(power(x)).toBe(0);
    expect(tracks.has(tx!.programme!, tx!.kind === 'wfm-stereo', tx!.id)).toBe(false);

    const job = sr.nextBuildJob(tx!.frequencyHz, FS);
    expect(job).toEqual({ kind: 'programme', format: tx!.programme, stereo: tx!.kind === 'wfm-stereo', variant: tx!.id });
    client.request(job!);
    expect(client.busy).toBe(true);
    worker.flush();
    expect(client.busy).toBe(false);
    expect(tracks.has(tx!.programme!, tx!.kind === 'wfm-stereo', tx!.id)).toBe(true);
    expect(sr.nextBuildJob(tx!.frequencyHz, FS)).toBeNull();

    // It fades in from 40 dB down
    x.fill(0);
    sr.render(x, N, N, tx!.frequencyHz, FS);
    const first = power(x.subarray(0, 2 * 256));
    // ANTENNA_RAMP_S (0.05 s) later it is at full level
    for (let k = 2; k < 10; k++) {
      x.fill(0);
      sr.render(x, N, k * N, tx!.frequencyHz, FS);
    }
    const later = power(x);
    expect(later).toBeGreaterThan(0);
    expect(first).toBeLessThan(later * 0.001);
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
