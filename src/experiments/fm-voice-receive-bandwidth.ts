/**
 * @file fm-voice-receive-bandwidth - Experiment HTQRV
 * @description The S1 receive bench, ready to operate: laptop and USB SDR powered, USB plugged in,
 * SMA-to-UHF adapter seated, 3 m RG-58 to a quarter-wave vertical. The Pine Ridge Amateur Radio
 * Club bulletin repeats on 146.550 MHz FM. The learner changes the receive filter and listens.
 */

import { createReadyReceiveBench, createReceiveStation } from '@app/campaigns/ham-sdr/tech/s01-station';
import type { AuthoredEmitter, BenchBuildConfig } from '@app/ham/ham-station-config';
import { EXPERIMENT_SCHEMA_VERSION, type ExperimentDefinition, type ExperimentReceiverPreset, type ExperimentTransmission } from './experiment-types';
import { PINE_RIDGE_BULLETIN_RECORDING } from './pine-ridge-bulletin-audio';

export const PINE_RIDGE_BULLETIN_TEXT =
  "Good evening, this is the Pine Ridge Amateur Radio Club training bulletin. Saturday's antenna workshop begins at nine thirty. Please bring your coax jumper, and meet at the north entrance. I'll repeat that information.";

const PEAK_DEVIATION_HZ = 5000;
const AUDIO_HIGH_HZ = 3000;

const transmission: ExperimentTransmission = {
  id: 'pine-ridge-bulletin',
  label: 'Pine Ridge ARC training bulletin',
  frequencyHz: 146_550_000,
  mode: 'FM',
  text: PINE_RIDGE_BULLETIN_TEXT,
  // About 15 s of speech, then about 3 s of unmodulated carrier before the next repetition. The carrier stays up
  // the whole period (onS = periodS), as a repeating bulletin station holds it; the receiver audio loops on the
  // same period, so spectrum, status, captions and audio agree.
  schedule: { periodS: 18, onS: 18, offsetS: 0 },
  peakDeviationHz: PEAK_DEVIATION_HZ,
  audioBandHz: [300, AUDIO_HIGH_HZ],
  // Carson: 2 x (5 kHz + 3 kHz) = 16 kHz. Occupied width of this transmitter only.
  occupiedBandwidthHz: 2 * (PEAK_DEVIATION_HZ + AUDIO_HIGH_HZ),
  recording: PINE_RIDGE_BULLETIN_RECORDING,
};

const receiver: ExperimentReceiverPreset = {
  deviceId: 'sdr',
  frequencyHz: 146_550_000,
  mode: 'FM',
  filterHz: 15000,
  spanHz: 100000,
  squelch: 0,
  volume: 6,
};

/** New emitter object on every call */
export function createPineRidgeBulletinEmitter(): AuthoredEmitter {
  return {
    id: transmission.id,
    label: transmission.label,
    freqMHz: transmission.frequencyHz / 1e6,
    mode: transmission.mode,
    // Same transmitter power and distance as the S1 training signal: a clean, comfortable signal
    erpDbm: 10.4,
    position: { xKm: 8, yKm: 0, heightM: 20 },
    polarization: 'V',
    bandwidthHz: transmission.occupiedBandwidthHz,
    fmDeviationHz: transmission.peakDeviationHz,
    schedule: { ...transmission.schedule },
    payload: { kind: 'voice', text: transmission.text },
  };
}

/**
 * Coax only: a wire drawn between two RF connectors is a real cable (type, length, tag). No parts drawer; every
 * authored device stays fixed, so the start state and Reset are the authored bench.
 */
export const htqrvBuild = (): BenchBuildConfig => ({
  parts: [],
  limits: { maxDevices: 8, minCoaxM: 0.3, maxCoaxM: 60 },
  coaxTypes: ['rg58', 'rg8x', 'lmr400'],
  lengthPresetsM: [3, 1, 10, 15, 30],
  autoAdapter: 'auto',
});

export const fmVoiceReceiveBandwidth: ExperimentDefinition = {
  id: 'fm-voice-receive-bandwidth',
  code: 'HTQRV',
  revision: 1,
  schemaVersion: EXPERIMENT_SCHEMA_VERSION,
  title: 'FM voice and receive bandwidth',
  labId: 'modulation',
  parameters: [],
  defaultParams: {},
  stationFactory: () => ({
    ...createReceiveStation({
      bench3d: 'shack',
      pauseOnQuiz: false,
      seed: 4101,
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
    build: htqrvBuild(),
  }),
  transmissionId: transmission.id,
  transmission,
  receiver,
  initialView: 'sdr-receiver',
  resetPolicy: 'authored',
  scenarioStartDate: '2027-03-15',
  scenarioStartWallTime: '19:30:00',
  seed: 4101,
};
