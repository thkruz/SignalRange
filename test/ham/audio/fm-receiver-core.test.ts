import { measureAudioQuality, rms } from '@app/ham/audio/fm-quality';
import { FmReceiverCore, type FmReceiverParams, idealDemodReference, prepareFmModulation } from '@app/ham/audio/fm-receiver-core';
import { describe, expect, it } from 'vitest';
import { syntheticSpeech } from './synthetic-speech';

const FS = 48000;
const source = syntheticSpeech(4);
const sourceCopy = Float32Array.from(source);
const mod = prepareFmModulation(source, 24000, FS);
const ideal = idealDemodReference(mod);
const QUIET_GAIN = 0.05;
const maxAbs = (b: Float32Array): number => b.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

function render(
  params: Partial<FmReceiverParams>,
  seconds: number,
  schedule?: (t: number, core: FmReceiverCore) => void,
  outputGain = QUIET_GAIN
): { out: Float32Array; core: FmReceiverCore } {
  const core = new FmReceiverCore(mod, { volume: 1, ...params }, { seed: 99, outputGain });
  const out = new Float32Array(Math.round(seconds * FS));
  for (let i = 0; i < out.length; i += 128) {
    schedule?.(i / FS, core);
    core.process(out.subarray(i, i + 128));
  }

  return { out, core };
}

/** SINAD against the ideal demodulated audio over [fromS, toS). */
function sinad(out: Float32Array, core: FmReceiverCore, fromS = 0.2, toS = 3.9): number {
  return measureAudioQuality(ideal, out, core.groupDelaySamples, 32, Math.round(fromS * FS), Math.round(toS * FS)).sinadDb;
}

const quality = (p: Partial<FmReceiverParams>): number => {
  const r = render(p, 4);

  return sinad(r.out, r.core);
};

describe('FmReceiverCore quality vs receive filter', () => {
  it('narrowing 15 -> 6 -> 3 kHz lowers quality monotonically', () => {
    const q15 = quality({ filterWidthHz: 15000 });
    const q6 = quality({ filterWidthHz: 6000 });
    const q3 = quality({ filterWidthHz: 3000 });
    expect(q15).toBeGreaterThan(20);
    expect(q6).toBeLessThan(q15 - 6);
    expect(q3).toBeLessThan(q6 - 2);
  });

  it('restoring 15 kHz inside a live stream restores quality', () => {
    const q15 = quality({ filterWidthHz: 15000 });
    const { out, core } = render({ filterWidthHz: 15000 }, 4, (t, c) => c.setParams({ filterWidthHz: t >= 1 && t < 2 ? 3000 : 15000 }));
    const during = sinad(out, core, 1.2, 1.9);
    const after = sinad(out, core, 2.1, 3.9);
    const refAfter = (() => {
      const r = render({ filterWidthHz: 15000 }, 4);

      return sinad(r.out, r.core, 2.1, 3.9);
    })();
    expect(during).toBeLessThan(q15 - 10);
    expect(Math.abs(after - refAfter)).toBeLessThan(0.5);
  });

  it('a 5 kHz tuning offset at 15 kHz degrades quality', () => {
    const q0 = quality({ filterWidthHz: 15000, tuningOffsetHz: 0 });
    const q5 = quality({ filterWidthHz: 15000, tuningOffsetHz: 5000 });
    expect(q5).toBeLessThan(q0 - 4);
  });

  it('never mutates the source or the deviation track', () => {
    const trackCopy = Float32Array.from(mod.deviationHz);
    render({ filterWidthHz: 6000, tuningOffsetHz: 3000 }, 1);
    prepareFmModulation(source, 24000, FS);
    expect(source).toEqual(sourceCopy);
    expect(mod.deviationHz).toEqual(trackCopy);
  });

  it('peak deviation is exactly the authored 5 kHz', () => {
    let peak = 0;
    for (const v of mod.deviationHz) {
      peak = Math.max(peak, Math.abs(v));
    }
    expect(peak).toBeCloseTo(5000, 3);
  });
});

describe('FmReceiverCore noise, squelch and volume', () => {
  it('no signal with open squelch gives hiss whose level rises with filter width', () => {
    const level = (w: number): number => rms(render({ signalPresent: false, filterWidthHz: w, squelchDb: 0 }, 1).out, 4800);
    const l3 = level(3000);
    const l6 = level(6000);
    const l15 = level(15000);
    const l25 = level(25000);
    // The audio-stage hiss cap (-18 dB) lowers every width by the same factor
    expect(l3).toBeGreaterThan(0.0002);
    expect(l6).toBeGreaterThan(l3 * 1.2);
    expect(l15).toBeGreaterThan(l6 * 1.2);
    expect(l25).toBeGreaterThan(l15 * 1.1);
  });

  it('open-squelch hiss is capped at the level of normal speech, and the cap leaves a strong signal alone', () => {
    const speech = rms(render({ filterWidthHz: 15000, cn0DbHz: 67 }, 2).out, 9600);
    const hiss25 = rms(render({ signalPresent: false, filterWidthHz: 25000 }, 2).out, 9600);
    // Synthetic speech is a little quieter than the recorded bulletin (bulletin: hiss 1.7 dB under speech)
    expect(hiss25).toBeLessThanOrEqual(speech * 1.25);
    const uncappedSpeech = new FmReceiverCore(mod, { volume: 1, filterWidthHz: 15000, cn0DbHz: 67 }, { seed: 99, outputGain: QUIET_GAIN, hissCapDb: 0 });
    const out = new Float32Array(2 * FS);
    for (let i = 0; i < out.length; i += 128) {
      uncappedSpeech.process(out.subarray(i, i + 128));
    }
    expect(rms(out, 9600)).toBeCloseTo(speech, 6);
    const uncappedHiss = new FmReceiverCore(mod, { volume: 1, filterWidthHz: 25000, signalPresent: false }, { seed: 99, outputGain: QUIET_GAIN, hissCapDb: 0 });
    const out2 = new Float32Array(2 * FS);
    for (let i = 0; i < out2.length; i += 128) {
      uncappedHiss.process(out2.subarray(i, i + 128));
    }
    expect(20 * Math.log10(rms(out2, 9600) / hiss25)).toBeCloseTo(18, 0);
  });

  it('closed squelch with no signal is silent', () => {
    const { out } = render({ signalPresent: false, squelchDb: 10 }, 1, undefined, 3);
    expect(maxAbs(out)).toBeLessThan(1e-6);
  });

  it('a strong signal opens the squelch', () => {
    const { out, core } = render({ signalPresent: true, squelchDb: 10 }, 1, undefined, 3);
    expect(core.status().squelchOpen).toBe(true);
    expect(rms(out, 4800)).toBeGreaterThan(0.01);
  });

  it('volume 0 is silent', () => {
    const { out } = render({ volume: 0 }, 1, undefined, 3);
    expect(maxAbs(out)).toBe(0);
  });

  it('pause ramps to silence and holds the position', () => {
    const { out, core } = render({}, 1.5, (t, c) => c.setParams({ paused: t >= 1 }));
    const pos = core.status().positionS;
    expect(pos).toBeGreaterThan(0.99);
    expect(pos).toBeLessThan(1.01);
    expect(maxAbs(out.subarray(Math.round(1.1 * FS)))).toBe(0);
  });
});

describe('FmReceiverCore live changes', () => {
  it('a filter change reaches the new filter within 100 ms', () => {
    const switched = render({ filterWidthHz: 15000 }, 1.5, (t, c) => c.setParams({ filterWidthHz: t >= 1 ? 3000 : 15000 })).out;
    const steady = render({ filterWidthHz: 3000 }, 1.5).out;
    const a = Math.round(1.1 * FS);
    const b = Math.round(1.3 * FS);
    let diff = 0;
    for (let i = a; i < b; i++) {
      diff += (switched[i] - steady[i]) ** 2;
    }
    expect(Math.sqrt(diff / (b - a))).toBeLessThan(0.02 * rms(steady, a, b));
  });

  it('switching between two clean filters makes no click', () => {
    const switched = render({ filterWidthHz: 15000 }, 1.5, (t, c) => c.setParams({ filterWidthHz: t >= 1 ? 25000 : 15000 })).out;
    const steady = render({ filterWidthHz: 15000 }, 1.5).out;
    let maxDiff = 0;
    for (let i = Math.round(0.95 * FS); i < Math.round(1.2 * FS); i++) {
      maxDiff = Math.max(maxDiff, Math.abs(switched[i] - steady[i]));
    }
    expect(maxDiff).toBeLessThan(0.1 * maxAbs(steady));
  });

  it('a tuning step is ramped, not a step in the audio', () => {
    const { out } = render({ tuningOffsetHz: 0 }, 1.5, (t, c) => c.setParams({ tuningOffsetHz: t >= 1 ? 2000 : 0 }));
    const steady = render({}, 1.5).out;
    let maxDiff = 0;
    for (let i = Math.round(0.95 * FS); i < Math.round(1.2 * FS); i++) {
      maxDiff = Math.max(maxDiff, Math.abs(out[i] - steady[i]));
    }
    expect(maxDiff).toBeLessThan(0.5 * maxAbs(steady));
  });
});

describe('FmReceiverCore looping and seeking', () => {
  it('loops with a pause and counts passes', () => {
    const core = new FmReceiverCore(mod, {}, { loopPauseS: 0.5 });
    expect(core.cycleS).toBeCloseTo(core.passageS + 0.5, 2);
    const buf = new Float32Array(128);
    let sawPause = false;
    for (let i = 0; i < Math.ceil((core.cycleS * FS) / 128) + 10; i++) {
      core.process(buf);
      if (core.status().inLoopPause) {
        sawPause = true;
      }
    }
    expect(sawPause).toBe(true);
    expect(core.status().loopCount).toBe(1);
    expect(core.status().positionS).toBeLessThan(0.1);
  });

  it('repeatPassage returns to the start within 20 ms', () => {
    const core = new FmReceiverCore(mod, {});
    const buf = new Float32Array(128);
    for (let i = 0; i < 300; i++) {
      core.process(buf);
    }
    expect(core.status().positionS).toBeGreaterThan(0.7);
    core.repeatPassage();
    for (let i = 0; i < 8; i++) {
      core.process(buf);
    }
    expect(core.status().positionS).toBeLessThan(0.02);
  });
});
