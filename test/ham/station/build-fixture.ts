import type { BenchBuildConfig, HamStationConfig } from '../../../src/ham/ham-station-config';
import { baseConfig, conn, harness } from '../manager/harness';

export const BUILD: BenchBuildConfig = {
  parts: [
    { partId: 'vertical', label: 'Vertical antenna', max: 1, template: { kind: 'antenna', antenna: { kind: 'quarter-wave-vertical' } } },
    { partId: 'dummy', label: 'Dummy load', max: 2, template: { kind: 'dummy-load', dummyLoad: { ratedW: 100, ratedSeconds: 300 } } },
    {
      partId: 'sma-uhf',
      label: 'SMA plug to UHF jack adapter',
      max: 2,
      template: { kind: 'adapter', adapter: { a: { family: 'SMA', gender: 'plug' }, b: { family: 'UHF', gender: 'jack' } } },
    },
  ],
  limits: { maxDevices: 6, minCoaxM: 0.5, maxCoaxM: 100 },
  coaxTypes: ['rg58', 'lmr400'],
  lengthPresetsM: [3, 10, 30],
};

/** Laptop and USB SDR, no antenna: the player builds the rest */
export function bareBench(build: BenchBuildConfig | null = BUILD) {
  const cfg: HamStationConfig = baseConfig({
    devices: [
      { id: 'laptop', kind: 'laptop', label: 'Laptop', location: 'bench', powered: true },
      { id: 'sdr', kind: 'sdr', label: 'USB SDR', location: 'bench', profileId: 'usb-sdr', powered: true, radio: { vfoMHz: 146.55, mode: 'FM', filterHz: 15000, squelch: 0 } },
    ],
    connections: [conn('sdr.usb~laptop.usb1', 'sdr', 'usb', 'laptop', 'usb1')],
    ...(build ? { build } : {}),
  });

  return { cfg, h: harness(cfg) };
}
