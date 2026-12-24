/**
 * @file open-bench-antennas - Experiment PDKW4, "Open bench: antennas and feedline"
 * @description The HTQRV receive bench, ready to operate, with bench building switched on: the learner adds a
 * second vertical, a BNC whip or an N-jack Yagi and a second (MCX) dongle from the parts shelf, fits the adapters each
 * pairing needs, runs coax and sets the cable type and length. The same Pine Ridge bulletin repeats on 146.550 MHz FM, so every change shows in the receiver.
 */

import { createReadyReceiveBench, createReceiveStation, READY_RECEIVE_RADIO } from '@app/campaigns/ham-sdr/tech/s01-station';
import type { BenchBuildConfig, BenchPartSpec, ConnectorEnd } from '@app/ham/ham-station-config';
import { EXPERIMENT_SCHEMA_VERSION, type ExperimentDefinition } from './experiment-types';
import { createPineRidgeBulletinEmitter, fmVoiceReceiveBandwidth } from './fm-voice-receive-bandwidth';

type End = ConnectorEnd;
const SMA_M: End = { family: 'SMA', gender: 'plug' };
const SMA_F: End = { family: 'SMA', gender: 'jack' };
const MCX_M: End = { family: 'MCX', gender: 'plug' };
const BNC_M: End = { family: 'BNC', gender: 'plug' };
const BNC_F: End = { family: 'BNC', gender: 'jack' };
const N_M: End = { family: 'N', gender: 'plug' };
const N_F: End = { family: 'N', gender: 'jack' };
const UHF_F: End = { family: 'UHF', gender: 'jack' };

const adapter = (partId: string, label: string, a: End, b: End, max = 1): BenchPartSpec => ({ partId, label, max, template: { kind: 'adapter', label, adapter: { a, b } } });

/**
 * Parts shelf and cable limits for the open bench. Every part is a common real one, named the way a catalogue does:
 * a second dongle with an MCX antenna jack (older and smaller RTL-SDR sticks), a handheld whip on a BNC plug, a Yagi
 * with an N jack, and one of each adapter (two N male to SO-239, see below). Cables are UHF (PL-259) at both ends, so anything else is reached through
 * an adapter. The adapter is not fitted for the learner ('offer'): choosing it is the exercise.
 */
export const OPEN_BENCH_BUILD: BenchBuildConfig = {
  parts: [
    { partId: 'vertical', label: 'Second vertical antenna', max: 1, template: { kind: 'antenna', label: 'Second vertical antenna', antenna: { kind: 'quarter-wave-vertical' } } },
    { partId: 'whip', label: 'Handheld whip (BNC)', max: 1, template: { kind: 'antenna', label: 'Handheld whip (BNC)', antenna: { kind: 'rubber-duck' }, connector: BNC_M } },
    {
      partId: 'yagi',
      label: 'Dual-band Yagi (N jack)',
      max: 1,
      template: { kind: 'antenna', label: 'Dual-band Yagi (N jack)', antenna: { kind: 'dual-band-yagi' }, connector: N_F },
    },
    {
      partId: 'dongle-mcx',
      label: 'Second SDR dongle (MCX)',
      max: 1,
      template: {
        kind: 'sdr',
        label: 'Second SDR dongle (MCX)',
        profileId: 'usb-sdr',
        powered: true,
        connector: { family: 'MCX', gender: 'jack' },
        radio: { ...READY_RECEIVE_RADIO },
      },
    },
    adapter('sma-uhf', 'SMA male to SO-239 adapter', SMA_M, UHF_F),
    adapter('sma-bnc', 'SMA male to BNC female adapter', SMA_M, BNC_F),
    adapter('sma-n', 'SMA male to N female adapter', SMA_M, N_F),
    adapter('mcx-sma', 'MCX male to SMA female adapter', MCX_M, SMA_F),
    adapter('bnc-uhf', 'BNC male to SO-239 adapter', BNC_M, UHF_F),
    // Two: one fits the Yagi's N jack to a cable, the other turns the SMA to N adapter on a dongle into a UHF jack for
    // the cable's other end, so the SMA to N adapter has a use and the Yagi can feed either dongle
    adapter('n-uhf', 'N male to SO-239 adapter', N_M, UHF_F, 2),
  ],
  limits: { maxDevices: 16, minCoaxM: 0.3, maxCoaxM: 60 },
  coaxTypes: ['rg58', 'rg8x', 'lmr400'],
  // First listed preset is the length a new cable starts at
  lengthPresetsM: [3, 1, 10, 15, 30],
  autoAdapter: 'offer',
};

const { receiver, transmission } = fmVoiceReceiveBandwidth;

export const openBenchAntennas: ExperimentDefinition = {
  id: 'open-bench-antennas',
  code: 'PDKW4',
  revision: 1,
  schemaVersion: EXPERIMENT_SCHEMA_VERSION,
  title: 'Open bench: antennas and feedline',
  labId: 'antennas',
  // No companion instructions yet: reachable by code, not listed for the companion app
  unlisted: true,
  parameters: [],
  defaultParams: {},
  stationFactory: () => ({
    ...createReceiveStation({
      pauseOnQuiz: false,
      seed: 4102,
      bench3d: 'shack',
      bench: createReadyReceiveBench({
        radio: {
          vfoMHz: receiver.frequencyHz / 1e6,
          mode: receiver.mode,
          filterHz: receiver.filterHz,
          spanHz: receiver.spanHz,
          squelch: receiver.squelch,
          volume: receiver.volume,
        },
      }),
      faults: [],
      emitters: [createPineRidgeBulletinEmitter()],
      worksheets: [],
      cards: [],
    }),
    build: OPEN_BENCH_BUILD,
  }),
  transmissionId: transmission.id,
  transmission,
  receiver,
  initialView: 'bench',
  resetPolicy: 'authored',
  scenarioStartDate: '2027-03-15',
  scenarioStartWallTime: '19:30:00',
  seed: 4102,
};
