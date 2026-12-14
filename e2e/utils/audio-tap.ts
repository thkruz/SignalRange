import type { Page } from '@playwright/test';

/**
 * Measures what the receiver worklet actually outputs. The init script spies on AudioContext and
 * AudioWorkletNode, and taps every worklet node connected to a destination with an AnalyserNode, so a spec can
 * read real output energy instead of trusting status text.
 */
export interface AudioTapReading {
  /** RMS of the worklet output over the window, dBFS (-200 when silent) */
  rmsDbfs: number;
  /** Power above 3 kHz relative to the 300-3000 Hz speech band, dB (more negative = cleaner voice band) */
  highShareDb: number;
  contextState: string;
  contextRate: number;
}

export interface AudioTapState {
  contexts: number;
  contextStates: string[];
  workletNodes: number;
  workletErrors: string[];
  analysers: number;
}

/** Runs in the page before any script (page.addInitScript) */
export function installAudioTap(): void {
  const w = window as unknown as { __tap: Record<string, unknown> };
  const tap = { ctxs: [] as AudioContext[], workletNodes: 0, workletErrors: [] as string[], analysers: [] as AnalyserNode[] };
  w.__tap = tap;
  const BaseContext = window.AudioContext;
  if (BaseContext) {
    window.AudioContext = class extends BaseContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        tap.ctxs.push(this);
      }
    };
  }
  const BaseNode = window.AudioWorkletNode;
  if (BaseNode) {
    window.AudioWorkletNode = class extends BaseNode {
      constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
        try {
          super(context, name, options);
        } catch (err) {
          tap.workletErrors.push(String(err));
          throw err;
        }
        tap.workletNodes++;
      }
    };
  }
  const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
  AudioNode.prototype.connect = function patched(this: AudioNode, dest: unknown, ...rest: unknown[]) {
    const result = connect.call(this, dest, ...rest);
    if (typeof AudioWorkletNode !== 'undefined' && this instanceof AudioWorkletNode && dest instanceof AudioDestinationNode) {
      const an = this.context.createAnalyser();
      an.fftSize = 4096;
      an.smoothingTimeConstant = 0;
      connect.call(this, an);
      tap.analysers.push(an);
    }

    return result;
  } as typeof AudioNode.prototype.connect;
}

export async function audioTapState(page: Page): Promise<AudioTapState> {
  return page.evaluate(() => {
    const tap = (window as unknown as { __tap?: { ctxs: AudioContext[]; workletNodes: number; workletErrors: string[]; analysers: AnalyserNode[] } }).__tap;

    return {
      contexts: tap?.ctxs.length ?? 0,
      contextStates: tap?.ctxs.map((c) => c.state) ?? [],
      workletNodes: tap?.workletNodes ?? 0,
      workletErrors: tap?.workletErrors ?? [],
      analysers: tap?.analysers.length ?? 0,
    };
  });
}

/** Reads the newest open worklet output for `ms` milliseconds */
export async function measureWorkletOutput(page: Page, ms = 4000): Promise<AudioTapReading> {
  return page.evaluate(async (windowMs) => {
    const tap = (window as unknown as { __tap: { analysers: AnalyserNode[] } }).__tap;
    const an = tap.analysers.filter((a) => a.context.state !== 'closed').at(-1);
    if (!an) {
      return { rmsDbfs: Number.NEGATIVE_INFINITY, highShareDb: Number.NaN, contextState: 'none', contextRate: 0 };
    }
    const td = new Float32Array(an.fftSize);
    const fd = new Float32Array(an.frequencyBinCount);
    const binHz = an.context.sampleRate / an.fftSize;
    let sumSq = 0;
    let count = 0;
    let speech = 0;
    let high = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < windowMs) {
      an.getFloatTimeDomainData(td);
      for (const v of td) {
        sumSq += v * v;
      }
      count += td.length;
      an.getFloatFrequencyData(fd);
      for (let i = 0; i < fd.length; i++) {
        const f = i * binHz;
        const p = 10 ** (fd[i] / 10);
        if (f >= 300 && f < 3000) {
          speech += p;
        } else if (f >= 3000 && f < 12000) {
          high += p;
        }
      }
      await new Promise((r) => setTimeout(r, 90));
    }
    const rms = Math.sqrt(sumSq / Math.max(1, count));

    return {
      rmsDbfs: 20 * Math.log10(rms + 1e-10),
      highShareDb: 10 * Math.log10((high + 1e-30) / (speech + 1e-30)),
      contextState: an.context.state,
      contextRate: an.context.sampleRate,
    };
  }, ms);
}
