/**
 * @file o04-the-second-receiver - C3 opening mission O4 (receive only): bring the wideband receiver into use
 * @description Three club stations in the 2-meter band, 2.74 MHz from the lowest to the highest. The wideband receiver at 4 MS/s shows
 * all three at once; the USB SDR shows 1 MHz and one of them. Levels are checked in test/campaigns/ham-sdr/opening-missions.test.ts.
 *
 * Chosen game values: the station levels and the pass limits. The -5 dBm input limit is the published one (KLGS receiver
 * product). The gain steps of the wideband receiver are its nominal ones and have not been measured, so no text states a
 * gain in dB as a result.
 */

import { connectionSeated, eventHappened, heardChannel, radioSetting, receiverReads, worksheetCorrect } from '@app/ham/ham-conditions';
import type { HamStationConfig, Worksheet } from '@app/ham/ham-station-config';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_NAME, SIGNALBENCH_OPEN_LABEL } from '@app/sdr/app/signalbench';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { bandCard } from './listening-guide';
import { openingBrief, openingQuiz } from './o02-03-helpers';
import { briefObjective, chain, locatedAt, riley, techSettings } from './s01-04-helpers';
import { createReceiveBench, createReceiveStation } from './s01-station';

export const O04_LOW_HZ = 145_210_000;
export const O04_MIDDLE_HZ = 146_550_000;
export const O04_HIGH_HZ = 147_950_000;
export const O04_ANTENNA_CONNECTION = 'wide.ant~sdr-adapter.a';
export const O04_USB_CONNECTION = 'wide.usb~usb.b';
/** A station is there */
export const O04_HEARD_SNR_DB = 10;
/** Both gains are up: neither one alone gets here from its lowest setting */
export const O04_CLEAR_SNR_DB = 18;
/** Wide enough for all three stations */
export const O04_WIDE_SPAN_HZ = 3_000_000;

const station = (id: string, frequencyHz: number, programmeOffsetS: number): SimRadioScene['stations'][number] => ({
  id,
  frequencyHz,
  levelDbm: -90,
  bearing: { azDeg: 90, elDeg: 0 },
  polarization: 'vertical',
  kind: 'nfm',
  deviationHz: 5000,
  programmeOffsetS,
});

export const O04_SCENE: SimRadioScene = {
  ambient: false,
  stations: [
    station('low', O04_LOW_HZ, 0),
    station('middle', O04_MIDDLE_HZ, 7),
    station('high', O04_HIGH_HZ, 14),
    station('ridge-weather', 162_550_000, 21),
    { ...station('trail-team', 462_562_500, 28), deviationHz: 2500, levelDbm: -75 },
  ],
};

const radio = { vfoMHz: O04_MIDDLE_HZ / 1e6, mode: 'FM' as const, filterHz: 15000, squelch: 0, volume: 3 };
const bench = createReceiveBench({ radio: { ...radio, spanHz: 1_000_000, rfGainDb: 28 }, smaSeated: true, usbConnected: true });
bench.devices.push(
  {
    id: 'wide',
    kind: 'sdr',
    label: 'Wideband SDR receiver',
    location: 'bench',
    profileId: 'wideband-sdr',
    powered: true,
    inspectNote: 'Riley’s tag says: "ANTENNA input: -5 dBm at most. Antennas only. NEVER a transmitter." The whole tag is in Reference cards.',
    radio: { ...radio, spanHz: 1_000_000, lnaDb: 0, vgaDb: 0 },
  },
  { id: 'usb', kind: 'usb-cable', label: 'USB cable', location: 'bench' }
);

const tagSheet: Worksheet = {
  id: 'o04-tag',
  title: "Riley's tag",
  prompt: 'Read the tag on the wideband receiver. It is in Reference cards beside the Logbook.',
  fields: [
    { id: 'limit', label: 'Strongest signal its antenna input can take, dBm', kind: 'number', answer: -5, tolerance: 0 },
    {
      id: 'handheld',
      label: 'A handheld radio sends 5 watts, which is 37 dBm. How far over the limit is that, in dB?',
      kind: 'number',
      answer: 42,
      tolerance: 0,
    },
    {
      id: 'rule',
      label: 'So what may you connect to this input?',
      kind: 'choice',
      options: ['A transmitter, if the gain is all the way down', 'An antenna, and never a transmitter', 'A transmitter, if it is only switched on briefly'],
      answer: 'An antenna, and never a transmitter',
    },
  ],
  explanation: 'From -5 to 37 dBm is 42 dB, more than ten thousand times the power. The input stage would be gone at once.',
  wrongFeedback: {
    limit: 'Mind the minus sign. The number is on the tag.',
    handheld: 'Count from -5 up to 0, and then on up to 37.',
    rule: 'The gain control comes after the first stage. The input itself always takes the full power.',
  },
};

const compareSheet: Worksheet = {
  id: 'o04-compare',
  title: 'Two receivers',
  prompt: 'Set each receiver to its widest view around 146.550 MHz, as you have done, and compare.',
  fields: [
    { id: 'usb', label: 'Stations in view on the USB SDR, 1 MHz wide', kind: 'number', answer: 1, tolerance: 0 },
    { id: 'wide', label: 'Stations in view on the wideband receiver, Full', kind: 'number', answer: 3, tolerance: 0 },
    {
      id: 'narrow-job',
      label: 'You only want to follow one station all evening. Which one do you pick?',
      kind: 'choice',
      options: [
        'The wideband receiver, because only a wide view makes one station clear',
        'The USB SDR: it hears one station just as well, with one gain to set',
        'Neither one: a single station needs both receivers at the same time',
      ],
      answer: 'The USB SDR: it hears one station just as well, with one gain to set',
    },
    {
      id: 'wide-job',
      label: 'You want to see which of the three stations is on the air. Which one do you pick?',
      kind: 'choice',
      options: [
        'The USB SDR, tuned to the station in the middle and left there',
        'The wideband receiver, with its view set to show all three at once',
        'Either one, because both show the same part of the band at a time',
      ],
      answer: 'The wideband receiver, with its view set to show all three at once',
    },
  ],
  explanation: 'A wide view is for looking around. For one known station, the simple receiver does the job and leaves less to set wrong.',
  wrongFeedback: {
    usb: 'At 1 MHz wide the view reaches half a megahertz to each side of 146.550.',
    wide: 'Set the span to Full and count the marks at 145.210, 146.550 and 147.950.',
    'narrow-job': 'You heard 146.550 on both. Was it unclear on the USB SDR?',
    'wide-job': 'Look at your two counts again.',
  },
};

export const o04Station: HamStationConfig = {
  ...createReceiveStation({
    pauseOnQuiz: true,
    seed: 104,
    bench3d: 'shack',
    bench,
    faults: [],
    emitters: [],
    worksheets: [
      tagSheet,
      compareSheet,
      {
        id: 'o04-log',
        title: 'Listening log',
        prompt: 'Use What is where to identify the signals. A repeater relays other stations. The trail crew uses Family Radio Service (FRS) radios.',
        fields: [
          ['ridge', '162.550 MHz', 'Weather radio'],
          ['trail', '462.5625 MHz', 'FRS channel 1'],
          ['club', '145.210 MHz', '2 meter repeater output'],
        ].map(([id, label, answer]) => ({
          id,
          label,
          answer,
          kind: 'choice' as const,
          options: ['FRS channel 1', '2 meter repeater output', 'Weather radio'],
        })),
        explanation: 'Weather runs continuously. The other signals appear when someone talks. Scan skips quiet channels and holds on a voice.',
        wrongFeedback: {
          ridge: 'Find the weather range on What is where.',
          trail: 'Which service shares its first channel with GMRS?',
          club: 'Check the repeater output note below the table.',
        },
      },
    ],
    cards: [
      bandCard,
      {
        id: 'o04-scan',
        title: 'Finding activity',
        body: `Full span shows nearby voices as bright lines. A short call leaves a trail on the waterfall. For channels far apart, listen to one at a time.
Start audio. Raise squelch to 2. Use What is where to choose a mode and filter for each service. Find weather radio at the top of its range. Leave this steady signal out of the scan.
Read Riley’s note. Tune each of the other two channels and press Store. Use Next to check the saved settings. Scan holds on each call until the channel goes quiet. If you hear only noise, raise squelch one step.`,
      },
      {
        id: 'o04-riley-note',
        title: 'Riley’s note',
        body: 'The club repeater output is 145.210 MHz. The trail crew uses FRS channel 1 at 462.5625 MHz. Both calls are short. Give each station time to come back.',
      },
      {
        id: 'o04-tag-card',
        title: 'Tag on the wideband receiver',
        body: 'ANTENNA input: -5 dBm at most. That is less than a thousandth of a watt. Antennas only. NEVER a transmitter, not even for a second. Riley',
      },
      {
        id: 'o04-gains',
        title: 'Two gains',
        body: 'LNA is the first amplifier, right behind the antenna. VGA is the last one, before the converter. Raise the LNA first: it lifts the station above the noise of everything after it. Then add VGA until the level is easy to see.',
      },
    ],
    hints: {
      'one-station-at-a-time': ['Click the laptop to open SignalBench. The receiver is already on 146.550 MHz.', 'Under Span, choose 1 MHz. How many marks do you see?'],
      'power-the-second-receiver': [
        'Put the large plug of the USB cable into the free USB port of the laptop.',
        'Put the small plug of the cable into the wideband receiver. It gets its power from the laptop.',
      ],
      'read-the-tag': ['Open Reference cards for the tag. The questions are in the Logbook under Worksheets.', 'From -5 dBm to 0 is 5 dB. Then add the 37.'],
      'move-the-antenna': [
        'Click the short plug between the USB SDR and the SMA adapter, and unplug it. Then plug the adapter into the antenna jack of the wideband receiver.',
        'In SignalBench, choose the wideband receiver in the list of receivers. Tune it to 146.550 MHz.',
        'Raise LNA to 32 or 40. Then raise VGA to about 30.',
      ],
      'find-activity': [
        'Open Reference cards beside the Logbook. Read Finding activity. Use the wideband receiver and raise squelch to 2.',
        'Use FM with 15 kHz at 162.550 and 145.210. Store 145.210 and 462.5625 (12.5 kHz), then Scan. Leave weather out of the list.',
      ],
      'look-around': ['In SignalBench, set the span of the wideband receiver to Full.', 'Stay on 146.550 MHz and count the marks. Then fill in the worksheet in the Logbook.'],
    },
  }),
  // The antenna lead moves between two live receivers, and neither one transmits: nothing here needs the power off
  seatRequiresPowerOff: false,
  channelScan: {
    receiver: 'wide',
    periodS: 16,
    intermittent: {
      [O04_LOW_HZ]: { startS: 2, endS: 8, initiallyLive: true },
      462562500: { startS: 9, endS: 15, initiallyLive: false },
    },
  },
};

const at = (tunedHz: number, hz: number): boolean => Math.abs(tunedHz - hz) <= 3_000;

export const hamSdrO04Data: ScenarioData = {
  id: 'ham-sdr-o04',
  url: 'ham-sdr/scenarios/ham-sdr-o04',
  imageUrl: 'home-sdr/cards/o04.webp',
  number: 4,
  title: 'The Second Receiver',
  subtitle: 'Bring a wideband receiver into use and see what each one is good at',
  duration: '15-20 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>The club has a second receiver for you. It shows much more of the band at once, it has two gain controls, and its input has a limit you must know before you plug anything in.</p><p>This session is receive-only.</p>',
  equipment: ['USB SDR receiver', 'Wideband SDR receiver', 'Laptop', 'USB cable', 'Short coax jumper and SMA adapter', 'Simple vertical antenna'],
  settings: {
    ...techSettings(4, o04Station),
    missionBriefUrl: openingBrief(4),
    hamSimulatedRadio: { seed: 104, scene: O04_SCENE },
  },
  objectives: [
    briefObjective('Open the mission brief.'),
    ...chain('review-mission-brief', [
      {
        id: 'one-station-at-a-time',
        nice: ['K0925'],
        title: 'One Station at a Time',
        description: `Listen on 146.550 MHz with the USB SDR in ${SIGNALBENCH_NAME}. Set the span to 1 MHz and note how many stations you see.`,
        points: 10,
        conditions: [
          locatedAt(
            receiverReads('sdr', (r) => at(r.tunedHz, O04_MIDDLE_HZ) && (r.snrDb ?? -99) >= O04_HEARD_SNR_DB, 'USB SDR hears 146.550 MHz'),
            `laptop > ${SIGNALBENCH_OPEN_LABEL}`
          ),
          openingQuiz('O04-Q1'),
          openingQuiz('O04-Q2'),
          openingQuiz('O04-Q3'),
          openingQuiz('O04-Q4'),
        ],
      },
      {
        id: 'power-the-second-receiver',
        nice: ['T1567'],
        title: 'Power the Second Receiver',
        description: 'Connect the wideband receiver to the laptop with the USB cable. Leave the antenna where it is for now.',
        points: 10,
        conditions: [connectionSeated('usb.a~laptop.usb2', 'USB cable in the laptop'), connectionSeated(O04_USB_CONNECTION, 'USB cable in the wideband receiver')],
      },
      {
        id: 'read-the-tag',
        nice: ['K0925'],
        title: 'Read the Tag',
        description:
          'Read the tag Riley tied to the receiver. Inspect the receiver, or open Reference cards beside the Logbook. Then answer the questions before you connect the antenna.',
        points: 15,
        conditions: [
          locatedAt(worksheetCorrect('o04-tag', 'Input limit understood'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O04-Q5'),
          openingQuiz('O04-Q6'),
          openingQuiz('O04-A2'),
        ],
      },
      {
        id: 'move-the-antenna',
        nice: ['T1567', 'K0925'],
        title: 'Move the Antenna',
        description:
          'Move the antenna lead from the USB SDR to the wideband receiver. Then set its two gains so that 146.550 MHz stands clear of the noise, without overload. LNA is the first amplifier and VGA the last, so raise LNA first.',
        points: 25,
        conditions: [
          eventHappened(`connect:${O04_ANTENNA_CONNECTION}`, {}, 'Antenna on the wideband receiver'),
          receiverReads(
            'wide',
            (r) => r.radio === 'hackrf' && at(r.tunedHz, O04_MIDDLE_HZ) && (r.snrDb ?? -99) >= O04_CLEAR_SNR_DB && !r.overloaded,
            '146.550 MHz clear on the wideband receiver'
          ),
          openingQuiz('O04-Q7'),
          openingQuiz('O04-Q8'),
        ],
      },
      {
        id: 'look-around',
        nice: ['K0925', 'K0773'],
        title: 'Look Around',
        description: 'Set the span of the wideband receiver to Full. Count the stations, and decide what each receiver is good at.',
        points: 25,
        conditions: [
          radioSetting('wide', (s) => s.spanHz >= O04_WIDE_SPAN_HZ, 'Wideband receiver on its full span'),
          locatedAt(worksheetCorrect('o04-compare', 'Two receivers compared'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O04-Q9'),
          openingQuiz('O04-Q10'),
          openingQuiz('O04-A1'),
        ],
      },
      {
        id: 'find-activity',
        title: 'Find Activity',
        nice: ['K0925'],
        points: 15,
        description:
          'Use What is where and Riley’s note, both in Reference cards, to find weather radio, the trail crew on FRS channel 1 and the club repeater. Listen to the weather first, with squelch at 2. Store the other two channels, step through them with Next or Scan, then fill in the Listening log.',
        conditions: [
          locatedAt(heardChannel('wide', 162550000, 15000, 'Hear weather radio'), 'Laptop > SignalBench'),
          locatedAt(heardChannel('wide', 145210000, 15000, 'Hear the saved club repeater'), 'Laptop > Channels'),
          locatedAt(heardChannel('wide', 462562500, 12500, 'Hear the trail crew on the saved FRS channel'), 'Laptop > Channels'),
          locatedAt(eventHappened('scan:wide', {}, 'Scan two saved channels'), 'Laptop > Channels'),
          locatedAt(worksheetCorrect('o04-log', 'Identify all three signals'), 'Logbook > Worksheets', 'kit:logbook'),
        ],
      },
    ]),
  ],
  dialogClips: {
    intro: riley('The club has lent you a second receiver. It sees a lot more than the little one. It also breaks a lot easier, so read the tag.', Emotion.HAPPY),
    objectives: {
      'review-mission-brief': riley('Start with the receiver you know. See how much of the band fits on the screen.', Emotion.NEUTRAL),
      'one-station-at-a-time': riley('One station, and two more somewhere off the edge. Now give the other receiver some power.', Emotion.CONFIDENT),
      'power-the-second-receiver': riley('It is awake. Hands off the antenna until you have read my tag.', Emotion.CONCERNED),
      'read-the-tag': riley('Good. No transmitter goes near that input. An antenna is fine, so move it over.', Emotion.CONFIDENT),
      'move-the-antenna': riley('There it is. LNA first, then VGA. Now open the view as wide as it goes.', Emotion.EXCITED),
      'find-activity': riley('You caught both calls. Watch the waterfall for nearby signals. Scan a list when the channels are far apart.', Emotion.HAPPY),
      'look-around': riley('All three on one screen. Now try finding a voice that comes and goes. Look in the cards beside the Logbook.', Emotion.HAPPY),
    },
  },
};
