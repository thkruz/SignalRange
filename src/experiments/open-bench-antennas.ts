/**
 * @file open-bench-antennas - Experiment PDKW4, "Open bench: antennas and feedline"
 * @description The HTQRV receive bench, ready to operate, with bench building switched on: the learner adds a
 * second vertical or a dual-band Yagi from the parts drawer, runs coax to the SDR, and sets the cable type and
 * length. The same Pine Ridge bulletin repeats on 146.550 MHz FM, so every change shows in the receiver.
 */

import { createReadyReceiveBench, createReceiveStation } from '@app/campaigns/ham-sdr/tech/s01-station';
import type { BenchBuildConfig } from '@app/ham/ham-station-config';
import { EXPERIMENT_SCHEMA_VERSION, type ExperimentDefinition } from './experiment-types';
import { createPineRidgeBulletinEmitter, fmVoiceReceiveBandwidth } from './fm-voice-receive-bandwidth';

/** Parts drawer and cable limits for the open bench */
export const OPEN_BENCH_BUILD: BenchBuildConfig = {
  parts: [
    { partId: 'vertical', label: 'Second vertical antenna', max: 1, template: { kind: 'antenna', label: 'Second vertical antenna', antenna: { kind: 'quarter-wave-vertical' } } },
    { partId: 'yagi', label: 'Dual-band Yagi', max: 1, template: { kind: 'antenna', label: 'Dual-band Yagi', antenna: { kind: 'dual-band-yagi' } } },
  ],
  limits: { maxDevices: 8, minCoaxM: 0.3, maxCoaxM: 60 },
  coaxTypes: ['rg58', 'rg8x', 'lmr400'],
  // First listed preset is the length a new cable starts at
  lengthPresetsM: [3, 1, 10, 15, 30],
  autoAdapter: 'auto',
};

const { receiver, transmission } = fmVoiceReceiveBandwidth;

export const openBenchAntennas: ExperimentDefinition = {
  id: 'open-bench-antennas',
  code: 'PDKW4',
  revision: 1,
  schemaVersion: EXPERIMENT_SCHEMA_VERSION,
  title: 'Open bench: antennas and feedline',
  labId: 'antennas',
  parameters: [],
  defaultParams: {},
  stationFactory: () => ({
    ...createReceiveStation({
      pauseOnQuiz: false,
      seed: 4102,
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
