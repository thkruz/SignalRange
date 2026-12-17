// The representative hybrid scene of Phase 51 section 6, processed block by block with a per-stage clock.
// Real implementations: DspCore (wideband spectrum, one channel, demodulator). Everything else is a documented stand-in
// (see README.md). Runs unchanged in a browser worker and in Node.
import { ChannelReceiver } from '@rftk/demod';
import type { WasmBackend, WasmPipeline } from '@rftk/dsp-wasm';
import { DspCore, type DspOutputs } from '../../../src/sdr/engine/dsp-core';
import { channelFilterTaps, testSignalBlock, testSignalTones } from '../../../src/sdr/engine/engine-math';
import type { VfoSettings } from '../../../src/sdr/engine/protocol';

export const FS = 8_000_000;
export const CENTRE = 146_000_000;
export const SAMPLES = 131_072;
export const BLOCK_MS = (SAMPLES / FS) * 1000;
const STATION_HZ = CENTRE + FS / 16;

export type Mode = 'today-wfm' | 'today-nfm' | 'scene';
export interface BenchConfig {
  mode: Mode;
  warmupBlocks: number;
  blocks: number;
}
export interface BenchResult {
  mode: Mode;
  blocks: number;
  blockMs: number;
  /** Per stage, per measured block, ms (block order). */
  samples: Record<string, number[]>;
}

/** Complex rotator: multiplies a stream by exp(j*2*pi*f*n/fs), advancing a phasor by a fixed step, renormalised per block. */
class Rotator {
  private re = 1;
  private im = 0;
  private readonly sr: number;
  private readonly si: number;
  constructor(hz: number, fs: number) {
    this.sr = Math.cos((2 * Math.PI * hz) / fs);
    this.si = Math.sin((2 * Math.PI * hz) / fs);
  }
  /** Mixes `src` (interleaved complex floats) into `dst` additively with `gain`. */
  addMixed(src: Float32Array, dst: Float32Array, n: number, gain: number, subtract: boolean): void {
    let pr = this.re;
    let pi = this.im;
    const { sr, si } = this;
    const g = subtract ? -gain : gain;
    for (let i = 0; i < n; i++) {
      const xr = src[2 * i];
      const xi = src[2 * i + 1];
      dst[2 * i] += g * (xr * pr - xi * pi);
      dst[2 * i + 1] += g * (xr * pi + xi * pr);
      const nr = pr * sr - pi * si;
      pi = pr * si + pi * sr;
      pr = nr;
    }
    const m = 1 / Math.hypot(pr, pi);
    this.re = pr * m;
    this.im = pi * m;
  }
}

/** A synthetic transmitter rendered on the 8 MS/s grid from audio content: FM or AM, carrier by phasor rotation. */
class Transmitter {
  private re = 1;
  private im = 0;
  private audioPos = 0;
  constructor(
    private readonly kind: 'fm' | 'am',
    private readonly carrierHz: number,
    private readonly audio: Float32Array,
    private readonly deviationHz: number
  ) {}
  /** Adds the transmitter to `dst`. The modulating signal is held for 16 grid samples (500 kHz content rate). */
  render(dst: Float32Array, n: number): void {
    let pr = this.re;
    let pi = this.im;
    const chunk = 16;
    for (let c = 0; c < n; c += chunk) {
      const a = this.audio[this.audioPos++ % this.audio.length];
      const hz = this.kind === 'fm' ? this.carrierHz + this.deviationHz * a : this.carrierHz;
      const w = (2 * Math.PI * hz) / FS;
      const sr = Math.cos(w);
      const si = Math.sin(w);
      const amp = this.kind === 'am' ? 0.5 * (1 + 0.8 * a) : 0.5;
      const end = Math.min(n, c + chunk);
      for (let i = c; i < end; i++) {
        dst[2 * i] += amp * pr;
        dst[2 * i + 1] += amp * pi;
        const nr = pr * sr - pi * si;
        pi = pr * si + pi * sr;
        pr = nr;
      }
    }
    const m = 1 / Math.hypot(pr, pi);
    this.re = pr * m;
    this.im = pi * m;
  }
}

class Bench {
  private readonly stages: Record<string, number[]> = {};
  private recording = false;
  private readonly hostOut: DspOutputs;
  private core: DspCore;
  private vfo2: { pipe: WasmPipeline; rx: ChannelReceiver } | null = null;
  private res: { pipe: WasmPipeline; poly: Float32Array; down: Rotator; up: Rotator } | null = null;
  private readonly sum = new Float32Array(SAMPLES * 2);
  private overlayWire = new Int8Array(0);
  private overlayRot = new Rotator(-1_300_000, FS);
  private tx: Transmitter[] = [];
  private seed = 0x1234567;
  private lastDsp: number[] = [];
  private sink = 0;
  private template: Int8Array;
  private seq = 0;
  private index = 0n;

  constructor(
    private readonly backend: WasmBackend,
    private readonly cfg: BenchConfig,
    private readonly clock: () => number
  ) {
    this.hostOut = {
      spectrum: () => undefined,
      audio: () => undefined,
      ack: () => undefined,
      epochMs: () => 1_700_000_000_000 + this.clock(),
      now: () => {
        const t = this.clock();
        this.lastDsp.push(t);
        return t;
      },
    };
    this.core = new DspCore(backend, this.hostOut);
    this.template = testSignalBlock(SAMPLES, FS, CENTRE, testSignalTones(CENTRE, FS));
    this.core.handle({ type: 'reset', sampleRateHz: FS, centerFrequencyHz: CENTRE, newSession: true });
    const vfo: VfoSettings = { frequencyHz: STATION_HZ, mode: cfg.mode === 'today-nfm' ? 'nfm' : 'wfm', bandwidthHz: null, enabled: true };
    this.core.setVfo(vfo);
    if (cfg.mode === 'scene') this.buildStandIns();
  }

  private buildStandIns(): void {
    const base = { format: 'cs8' as const, sampleRateHz: FS, window: 'hann' as const, maxFrameBytes: 1 << 22 };
    // Second VFO: the same first conversion DspCore uses (161 taps, decimate 16, 500 kHz) plus an NFM ChannelReceiver
    const pipe = this.backend.createPipeline({ ...base, mixHz: -(FS / 16 + 1_000_000 / 4), taps: channelFilterTaps(161, FS, 500_000), decimation: 16, fftSize: 256, averages: 64, captureDecimated: true });
    this.vfo2 = { pipe, rx: new ChannelReceiver({ inputRateHz: 500_000, audioRateHz: 50_000, mode: 'nfm', bandwidthHz: 12_500, offsetHz: 0 }) };
    // Reservation: channel down by 32 (250 kHz) with a 511-tap sharp filter, back up by 32 with the same filter as a polyphase
    const taps = channelFilterTaps(511, FS, 250_000);
    const rpipe = this.backend.createPipeline({ ...base, mixHz: -750_000, taps, decimation: 32, fftSize: 256, averages: 64, captureDecimated: true });
    this.res = { pipe: rpipe, poly: Float32Array.from(taps), down: new Rotator(750_000, FS), up: new Rotator(750_000, FS) };
    // Recorded overlay at 2 MS/s (grid rate 8 MS/s: ratio 4)
    this.overlayWire = testSignalBlock(SAMPLES / 4, 2_000_000, CENTRE, testSignalTones(CENTRE, 2_000_000));
    // Four transmitters (two FM, two AM) with 1 kHz-ish content at 500 kHz content rate
    const audio = new Float32Array(SAMPLES / 16);
    for (let i = 0; i < audio.length; i++) audio[i] = Math.sin((2 * Math.PI * 16 * i) / audio.length);
    this.tx = [
      new Transmitter('fm', -2_000_000, audio, 75_000),
      new Transmitter('fm', 1_500_000, audio, 5_000),
      new Transmitter('am', -3_000_000, audio, 0),
      new Transmitter('am', 2_500_000, audio, 0),
    ];
  }

  private add(name: string, ms: number): void {
    if (!this.recording) return;
    (this.stages[name] ??= []).push(ms);
  }

  private timed<T>(name: string, fn: () => T): T {
    const t0 = this.clock();
    const r = fn();
    this.add(name, this.clock() - t0);
    return r;
  }

  private noise(): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s;
    return ((s >>> 0) / 0xffffffff - 0.5) * 0.002;
  }

  block(): void {
    const block = this.template.slice();
    const wire = new Uint8Array(block.buffer, 0, block.byteLength);
    const tBlock = this.clock();
    this.lastDsp = [];
    this.core.handle({
      type: 'block',
      seq: this.seq++,
      buffer: block.buffer as ArrayBuffer,
      byteOffset: 0,
      bytes: block.byteLength,
      startSample: this.index.toString(),
      arrivedAtMs: 1_700_000_000_000,
      breaks: [],
    });
    const t = this.lastDsp;
    this.add('dspcore.total', t[t.length - 1] - t[0]);
    this.add('dspcore.spectrum', t[1] - t[0]);
    this.add('dspcore.channel', t[2] - t[1]);
    this.add('dspcore.demod', t[3] - t[2]);
    if (this.cfg.mode === 'scene') this.scene(wire);
    this.add('wall.total', this.clock() - tBlock);
    this.index += BigInt(SAMPLES);
  }

  private scene(wire: Uint8Array): void {
    const sum = this.sum;
    const n = SAMPLES;
    // Hardware contribution: wire to float (shared by everything downstream)
    const hw = this.timed('hardware.convert', () => this.backend.convert('cs8', wire));
    // Recorded overlay: convert (2 MS/s), resample to the grid (linear, x4), shift, sum
    const ov = this.timed('overlay.convert', () => this.backend.convert('cs8', new Uint8Array(this.overlayWire.buffer, 0, this.overlayWire.length)));
    this.timed('overlay.resample-shift-sum', () => {
      const m = ov.length / 2;
      const up = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const p = i / 4;
        const k = Math.min(m - 2, Math.floor(p));
        const f = p - k;
        up[2 * i] = ov[2 * k] * (1 - f) + ov[2 * k + 2] * f;
        up[2 * i + 1] = ov[2 * k + 1] * (1 - f) + ov[2 * k + 3] * f;
      }
      sum.fill(0);
      this.overlayRot.addMixed(up, sum, n, 0.25, false);
    });
    this.timed('hardware.add-to-sum', () => {
      for (let i = 0; i < n * 2; i++) sum[i] += hw[i];
    });
    // Four transmitters rendered at the grid rate and summed
    this.timed('transmitters(4)', () => {
      for (const t of this.tx) t.render(sum, n);
    });
    // One reservation: channel down with a sharp 511-tap filter (real wasm kernel), interpolate back (TS polyphase), shift back, subtract, fill noise
    const res = this.res;
    if (res) {
      const dec = this.timed('reservation.down(wasm 511 taps /32)', () => {
        res.pipe.process(wire, this.index);
        res.pipe.drain();
        return res.pipe.takeDecimated();
      });
      this.timed('reservation.up-shift-subtract-fill', () => {
        const m = dec.length / 2;
        const up = new Float32Array(n * 2);
        const h = res.poly;
        for (let o = 0; o < n; o++) {
          const p = o & 31;
          const base = o >> 5;
          let ar = 0;
          let ai = 0;
          for (let j = 0, ti = p; ti < h.length; j++, ti += 32) {
            const k = base - j;
            if (k < 0 || k >= m) continue;
            ar += h[ti] * dec[2 * k];
            ai += h[ti] * dec[2 * k + 1];
          }
          up[2 * o] = ar * 32 + this.noise();
          up[2 * o + 1] = ai * 32 + this.noise();
        }
        res.up.addMixed(up, sum, n, 1, true);
      });
    }
    // Combiner tail: limiter on the sum and the grading measurement (power, peak)
    this.timed('combiner.limiter-grading', () => {
      let pw = 0;
      let pk = 0;
      for (let i = 0; i < n * 2; i++) {
        let v = sum[i];
        if (v > 1) v = 1;
        else if (v < -1) v = -1;
        sum[i] = v;
        pw += v * v;
        const a = v < 0 ? -v : v;
        if (a > pk) pk = a;
      }
      this.sink += pw + pk;
    });
    // Second VFO: wasm first conversion + NFM demodulator
    const v2 = this.vfo2;
    if (v2) {
      const iq = this.timed('vfo2.channel(wasm 161 taps /16)', () => {
        v2.pipe.process(wire, this.index);
        v2.pipe.drain();
        return v2.pipe.takeDecimated();
      });
      this.timed('vfo2.demod(nfm)', () => {
        this.sink += v2.rx.process(iq).length;
      });
    }
  }

  result(): BenchResult {
    return { mode: this.cfg.mode, blocks: this.cfg.blocks, blockMs: BLOCK_MS, samples: this.stages };
  }
  start(): void {
    this.recording = true;
  }
  checksum(): number {
    return this.sink;
  }
  dispose(): void {
    this.core.dispose();
    this.vfo2?.pipe.dispose();
    this.res?.pipe.dispose();
  }
}

export async function runBench(backend: WasmBackend, cfg: BenchConfig, clock: () => number, progress: (s: string) => void): Promise<BenchResult> {
  const b = new Bench(backend, cfg, clock);
  for (let i = 0; i < cfg.warmupBlocks; i++) b.block();
  b.start();
  for (let i = 0; i < cfg.blocks; i++) {
    b.block();
    if (i % 600 === 0) {
      progress(`${cfg.mode} ${i}/${cfg.blocks}`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const r = b.result();
  b.dispose();
  return r;
}
