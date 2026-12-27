/**
 * @file s01-station - Station fixture for C3 Technician S1 "The First Signal"
 * @description Receive-only bench: USB SDR into a laptop through an SMA adapter, a short coax and a
 * simple vertical. Fixtures (match the S1 mission brief):
 * - training signal: 146.550 MHz FM, "W0SRC" club training transmission, 15 kHz preset filter
 * - the SDR boots on 146.200 MHz with a 25 kHz filter and squelch at 10, so the signal is not
 *   heard until the player tunes, narrows the filter and opens the squelch
 * - the SMA connector at the SDR is partly seated (fault `loose-sma`); seating needs the SDR
 *   powered down (`seatRequiresPowerOff`). A USB SDR has no switch: pull its USB plug.
 * - the USB cable starts unplugged; the player connects `sdr.usb` to `laptop.usb1`
 *
 * The bench itself comes from `createReceiveBench()`, which the experiment runtime
 * (src/experiments) also uses to build a ready-to-operate copy of the same equipment.
 */

import { HAM_STATION_SCHEMA, type HamDeviceConfig, type HamStationConfig, type Worksheet } from '@app/ham/ham-station-config';
import type { HamConnection, RadioSettings } from '@app/ham/ham-types';
import type { CoaxTypeId } from '@app/ham/rf/feedline';
import { SIGNALBENCH_NAME } from '@app/sdr/app/signalbench';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';

/** Feed line between the SMA adapter and the antenna. */
export interface ReceiveBenchFeedLine {
  type: CoaxTypeId;
  length: number;
  unit: 'ft' | 'm';
}

/** The receive bench's variable parts. Everything else (devices, ports, labels) is fixed. */
export interface ReceiveBenchOptions {
  /** SDR radio settings at boot */
  radio: Partial<RadioSettings>;
  /** SMA plug at the SDR threaded fully onto the adapter */
  smaSeated: boolean;
  /** SDR USB plug in laptop USB port 1 (the SDR is powered from it) */
  usbConnected: boolean;
  /** Default: 3 m of RG-58 */
  feedLine?: ReceiveBenchFeedLine;
}

/** Id the station core gives a USB connection the player makes; an authored one uses the same id. */
export const RECEIVE_BENCH_USB_CONNECTION_ID = 'sdr.usb~laptop.usb1';

/** Settings of a receive bench ready to listen on 146.550 MHz FM. */
export const READY_RECEIVE_RADIO: Readonly<Partial<RadioSettings>> = Object.freeze({ vfoMHz: 146.55, mode: 'FM', filterHz: 15000, spanHz: 100000, squelch: 0, volume: 6 });

/**
 * Laptop, USB SDR, SMA-to-UHF adapter, coax jumper and quarter-wave vertical. Every call builds
 * new objects, so a caller may mutate the result without touching any other station.
 */
export function createReceiveBench(opts: ReceiveBenchOptions): Pick<HamStationConfig, 'devices' | 'connections'> {
  const feed = opts.feedLine ?? { type: 'rg58', length: 3, unit: 'm' };
  const devices: HamDeviceConfig[] = [
    { id: 'laptop', kind: 'laptop', label: 'Laptop', location: 'bench', powered: true },
    { id: 'sdr', kind: 'sdr', label: 'USB SDR receiver', location: 'bench', profileId: 'usb-sdr', powered: true, radio: { ...opts.radio } },
    { id: 'sdr-adapter', kind: 'adapter', label: 'SMA adapter', location: 'bench' },
    { id: 'sdr-coax', kind: 'coax', label: 'Short coax jumper', location: 'bench', coax: { type: feed.type, length: feed.length, unit: feed.unit } },
    { id: 'sdr-ant', kind: 'antenna', label: 'Simple vertical antenna', location: 'bench', antenna: { kind: 'quarter-wave-vertical' } },
  ];
  const connections: HamConnection[] = [
    { id: 'sdr-sma', a: { deviceId: 'sdr', portId: 'ant' }, b: { deviceId: 'sdr-adapter', portId: 'a' }, seated: opts.smaSeated },
    { id: 'sdr-adp-coax', a: { deviceId: 'sdr-adapter', portId: 'b' }, b: { deviceId: 'sdr-coax', portId: 'a' }, seated: true },
    { id: 'sdr-feed', a: { deviceId: 'sdr-coax', portId: 'b' }, b: { deviceId: 'sdr-ant', portId: 'in' }, seated: true },
  ];

  if (opts.usbConnected) {
    connections.push({ id: RECEIVE_BENCH_USB_CONNECTION_ID, a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb1' }, seated: true });
  }

  return { devices, connections };
}

/** The bench with everything powered, connected and seated, tuned to the receive preset. */
export function createReadyReceiveBench(overrides: { radio?: Partial<RadioSettings>; feedLine?: ReceiveBenchFeedLine } = {}): Pick<HamStationConfig, 'devices' | 'connections'> {
  return createReceiveBench({ radio: { ...READY_RECEIVE_RADIO, ...overrides.radio }, smaSeated: true, usbConnected: true, feedLine: overrides.feedLine });
}

export interface ReceiveStationOptions {
  pauseOnQuiz: boolean;
  seed: number;
  bench: Pick<HamStationConfig, 'devices' | 'connections'>;
  faults: HamStationConfig['faults'];
  emitters: HamStationConfig['emitters'];
  worksheets: Worksheet[];
  cards: HamStationConfig['cards'];
  hints?: HamStationConfig['hints'];
  bench3d?: HamStationConfig['bench3d'];
}

/** A receive-only bench station: one bench location, unlicensed operator, seating needs the SDR off. */
export function createReceiveStation(opts: ReceiveStationOptions): HamStationConfig {
  const station: HamStationConfig = {
    schema: HAM_STATION_SCHEMA,
    pauseOnQuiz: opts.pauseOnQuiz,
    seed: opts.seed,
    operator: { license: 'none', callsign: 'KF0SRT', name: 'You' },
    locations: [{ id: 'bench', label: 'Bench', description: 'Workbench with the receiver and laptop', position: { xKm: 0, yKm: 0, heightM: 4 } }],
    startLocation: 'bench',
    stationPosition: { xKm: 0, yKm: 0, heightM: 4 },
    seatRequiresPowerOff: true,
    devices: opts.bench.devices,
    connections: opts.bench.connections,
    faults: opts.faults,
    emitters: opts.emitters,
    worksheets: opts.worksheets,
    cards: opts.cards,
  };

  if (opts.bench3d) {
    station.bench3d = opts.bench3d;
  }
  if (opts.hints) {
    station.hints = opts.hints;
  }

  return station;
}

/** What the recording on 146.55 MHz says (experiments/pine-ridge-bulletin-audio.ts): the radio plays it, so the captions must match it */
export const S01_BULLETIN =
  "Good evening, this is the Pine Ridge Amateur Radio Club training bulletin. Saturday's antenna workshop begins at nine thirty. Please bring your coax jumper, and meet at the north entrance. I'll repeat that information.";
export const S01_MESSAGE = "Saturday's antenna workshop begins at nine thirty";

/**
 * The mission's radio scene: the club bulletin alone on the air. The level is what an isotropic antenna would receive; the bench adds its
 * own antenna and feed line. In a 15 kHz filter it gives about 18 dB SNR with the plug seated and 6 dB with it loose, so
 * squelch 10 (20 dB above the noise) stays closed either way and only the seated plug passes the 10 dB the mission asks for. The site is quiet: with city noise coming in at the antenna, a loose plug
 * would lower signal and noise alike and change nothing on the screen.
 */
export const S01_SCENE: SimRadioScene = {
  ambient: false,
  stations: [
    {
      id: 'training',
      frequencyHz: 146_550_000,
      levelDbm: -98,
      bearing: { azDeg: 90, elDeg: 0 },
      polarization: 'vertical',
      kind: 'nfm',
      deviationHz: 5000,
      programmeOffsetS: 0,
    },
  ],
};

const traceSheet: Worksheet = {
  id: 's01-trace',
  title: 'Trace the receive path',
  prompt: 'Match each part of the bench to the job it does between the air and the laptop.',
  fields: [
    {
      id: 'order',
      label: 'Receive path',
      kind: 'match',
      options: [
        'Shows the waterfall and plays the audio',
        'Captures the radio wave',
        'Turns radio signals into data',
        'Carries the signal to the receiver',
        'Changes the connector style',
      ],
      answer: {
        Antenna: 'Captures the radio wave',
        'Coax jumper': 'Carries the signal to the receiver',
        'SMA adapter': 'Changes the connector style',
        'USB SDR': 'Turns radio signals into data',
        Laptop: 'Shows the waterfall and plays the audio',
      },
    },
  ],
  explanation: 'The signal enters at the antenna, travels down the coax and adapter, is digitised by the SDR, and the laptop displays and decodes it.',
  wrongFeedback: { order: 'Follow the signal in the order it travels, from the air to your ears.' },
};

const messageSheet: Worksheet = {
  id: 's01-message',
  title: 'Record the message',
  prompt: 'Which sentence matches what the training transmission said?',
  fields: [
    {
      id: 'text',
      label: 'Received message',
      kind: 'choice',
      options: [S01_MESSAGE, "Saturday's club picnic is canceled", 'The repeater is down for maintenance until Friday'],
      answer: S01_MESSAGE,
    },
  ],
  explanation: 'The transcript shows the club bulletin with the time of the antenna workshop. Writing down what you heard is the first habit of a good log.',
  wrongFeedback: { text: 'Listen again and compare each word of the transcript with the options.' },
};

export const s01Station: HamStationConfig = createReceiveStation({
  pauseOnQuiz: true,
  seed: 101,
  bench3d: 'shack',
  // The S1 lesson starts with the SDR mistuned, the SMA plug finger-loose and the USB cable unplugged
  bench: createReceiveBench({ radio: { vfoMHz: 146.2, mode: 'FM', filterHz: 25000, squelch: 10, volume: 5 }, smaSeated: false, usbConnected: false }),
  faults: [
    {
      id: 'loose-sma',
      target: 'sdr-sma',
      kind: 'loose-connector',
      inspectClue: 'The SMA plug at the receiver is only finger-loose: the nut has not been threaded onto the adapter.',
      clearedBy: { action: 'seat' },
    },
  ],
  emitters: [
    {
      id: 'training',
      label: 'Club training transmission',
      freqMHz: 146.55,
      mode: 'FM',
      erpDbm: 10.4, // 11 mW: 18 dB SNR on the bench over 8 km of real ground
      position: { xKm: 8, yKm: 0, heightM: 20 },
      polarization: 'V',
      payload: { kind: 'voice', text: S01_BULLETIN, callsign: 'W0SRC' },
    },
  ],
  worksheets: [traceSheet, messageSheet],
  cards: [
    {
      id: 's01-receive-chain',
      title: 'Receive chain',
      body: 'Antenna, coax, adapter, SDR, USB cable, laptop. A weak link anywhere in the chain costs signal before the receiver ever sees it.',
    },
  ],
  // Staged: each Ask Riley press reveals the next line
  hints: {
    'trace-receive-path': [
      'Follow the signal from the antenna on the left to the laptop on the right. The worksheet is in the Logbook, under Worksheets.',
      "The receiver's USB plug is the small circle on its right end. Click it, then click a USB port on the laptop.",
    ],
    'inspect-antenna-plug': [
      'Click the short cable between the adapter and the receiver, then Look closely.',
      'The receiver has no power switch: it runs from the laptop. Unplug its USB cable, tighten the antenna plug, then plug the USB back in.',
    ],
    'find-training-signal': [
      `Click the laptop: the receiver is controlled by ${SIGNALBENCH_NAME} on its screen.`,
      'Type 146.550 in the frequency box and press Enter, choose FM, then the 15 kHz bandwidth.',
    ],
    'open-audio-path': [
      'Turn the volume up and watch the speaker line. If nothing changes, something in front of the volume is closed.',
      'Squelch keeps the speaker shut until a signal is strong enough. Slide it down to zero.',
    ],
    'compare-filter-settings': [
      'This FM voice signal is about 16 kHz wide. Pick a bandwidth well under that and watch the speaker line.',
      'Try 6 kHz: the voice comes through clipped. Then go back to 15 kHz and listen until it is clear.',
    ],
    'recover-message': [`Write down what the training transmission said. The heard list in ${SIGNALBENCH_NAME} keeps the words.`],
  },
});
