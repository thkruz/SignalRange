/** The simulated wideband receiver: sample format, gains, and the reference carrier it reads its clock error from */
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import type { VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { SIM_HACKRF_CLOCK_PPM, SimulatedHackrfSource } from '@app/sdr/engine/sim/simulated-hackrf';
import { describe, expect, it } from 'vitest';

const RATE = 4_000_000;
const CARRIER = 1_000_000_000;
const tracks = buildProgrammeTracks({ samples: new Float32Array(48_000), audioRateHz: 48_000 }, 1);
const scene = [{ id: 'ref', kind: 'carrier', frequencyHz: CARRIER, levelDbm: -50, deviationHz: 0, programmeOffsetS: 0 }] as unknown as VirtualTransmitter[];
const source = (): SimulatedHackrfSource =>
  new SimulatedHackrfSource({ centerFrequencyHz: CARRIER - 500_000, sampleRateHz: RATE, seed: 3, scene, tracks, ambient: false, now: () => 0 });

/** Where the strongest line is, Hz from the tuned centre, searched 100 Hz apart around 500 kHz */
function lineHz(data: Int8Array): number {
  let best = 0;
  let at = 0;
  for (let f = 480_000; f <= 520_000; f += 100) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < data.length / 2; n++) {
      const w = (-2 * Math.PI * f * n) / RATE;
      const i = data[2 * n] as number;
      const q = data[2 * n + 1] as number;
      re += i * Math.cos(w) - q * Math.sin(w);
      im += i * Math.sin(w) + q * Math.cos(w);
    }
    const p = re * re + im * im;
    if (p > best) {
      best = p;
      at = f;
    }
  }

  return at;
}

describe('the simulated wideband receiver', { timeout: 60_000 }, () => {
  it('delivers signed 8-bit samples with the bias tee off', () => {
    const s = source();
    const frame = s.renderBlock();
    expect(frame.data).toBeInstanceOf(Int8Array);
    expect(s.info.format).toBe('cs8');
    expect(s.info.hardware).toMatchObject({ biasTeeObserved: 'off', ampOn: false });
  });

  it('snaps its two gains to the steps of the part', async () => {
    const s = source();
    await s.setGain({ lnaGainDb: 25, vgaGainDb: 27 });
    expect([s.lnaDb, s.vgaDb]).toEqual([24, 26]);
  });

  it('reads a reference carrier high by its clock error, and the correction takes it back', () => {
    const before = lineHz(source().renderBlock().data as Int8Array);
    expect(Math.abs(before - (500_000 + CARRIER * SIM_HACKRF_CLOCK_PPM * 1e-6))).toBeLessThan(600);
    const s = source();
    s.setPpmCorrection(SIM_HACKRF_CLOCK_PPM);
    expect(Math.abs(lineHz(s.renderBlock().data as Int8Array) - 500_000)).toBeLessThan(600);
  });
});

describe('falling behind', () => {
  it('is reported only once the recent blocks take longer than their own duration', () => {
    let t = 0;
    let step = 1;
    const src = new SimulatedHackrfSource({ centerFrequencyHz: CARRIER, sampleRateHz: RATE, seed: 1, scene, tracks, ambient: false, now: () => (t += step) });
    for (let i = 0; i < 95; i += 1) src.renderBlock();
    expect(src.behind()).toBe(false);
    step = 40;
    for (let i = 0; i < 60; i += 1) src.renderBlock();
    expect(src.behind()).toBe(true);
  });
});
