// The noise table takes 0.3 to 0.5 s on a slow computer. Made with the first block, it put the stream behind from its start.
import { BULLETIN_PERIOD_S } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { gaussianPair } from '@rftk/rx-frontend';
import { expect, it, vi } from 'vitest';

vi.mock('@rftk/rx-frontend', async (load) => {
  const real = await load<typeof import('@rftk/rx-frontend')>();

  return { ...real, gaussianPair: vi.fn(real.gaussianPair) };
});

it('makes the noise table with the radio, before its stream has a clock', () => {
  const src = new SimulatedRtlsdrSource({
    centerFrequencyHz: 97.5e6,
    sampleRateHz: 2e6,
    tunerGainDb: 19.7,
    transferBytes: 2 * 4096,
    seed: 1,
    scene: [],
    tracks: buildProgrammeTracks({ samples: new Float32Array(48_000), audioRateHz: 48_000 }, BULLETIN_PERIOD_S),
  });
  const made = vi.mocked(gaussianPair).mock.calls.length;
  expect(made).toBeGreaterThanOrEqual(1 << 20);
  src.renderBlock();
  expect(vi.mocked(gaussianPair).mock.calls.length - made).toBeLessThan(1 << 16);
});
