/**
 * @file o06-length-direction-place - C3 opening mission O6 (receive only): which change to one dipole helps, and how much
 * @description An unmodulated club beacon on 144.290 MHz, sent with a horizontal antenna. The dipole starts too short, upright and
 * on the bench. The player sets the arm length, turns it level and carries it to the window sill, and reads the signal after
 * each change. Levels are checked in test/campaigns/ham-sdr/opening-missions.test.ts.
 *
 * Chosen game values: the beacon's level, the pass limits, and what the bench and the sill cost (PLACE_LOSS_DB). No
 * text states a place loss as a measured or general figure. What length and polarization cost comes from the antenna model.
 */
import { antennaAt, receiverReads, worksheetCorrect } from '@app/ham/ham-conditions';
import type { HamStationConfig, Worksheet } from '@app/ham/ham-station-config';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_NAME, SIGNALBENCH_OPEN_LABEL } from '@app/sdr/app/signalbench';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { inlineBrief, openingQuiz } from './o02-03-helpers';
import { briefObjective, chain, locatedAt, riley, techSettings } from './s01-04-helpers';
import { createReceiveBench, createReceiveStation } from './s01-station';

export const O06_BEACON_HZ = 144_290_000;
export const O06_SHORT_M = 0.35;
/** One arm of a half-wave dipole for the beacon: 7150 / 144.29 */
export const O06_ARM_CM = 49.6;
/** Limits for the signal over the noise, each out of reach without its own change */
export const O06_LENGTH_SNR_DB = 5;
export const O06_LEVEL_SNR_DB = 24;
export const O06_SILL_SNR_DB = 34;

export const O06_SCENE: SimRadioScene = {
  ambient: false,
  stations: [
    {
      id: 'beacon',
      frequencyHz: O06_BEACON_HZ,
      levelDbm: -94,
      bearing: { azDeg: 90, elDeg: 0 },
      polarization: 'horizontal',
      kind: 'carrier',
      deviationHz: 0,
      programmeOffsetS: 0,
    },
  ],
};

const receiveBench = createReceiveBench({
  radio: { vfoMHz: 144.25, mode: 'CW', filterHz: 500, squelch: 0, volume: 3, spanHz: 25_000, rfGainDb: 40.2 },
  smaSeated: true,
  usbConnected: true,
});
const bench: Pick<HamStationConfig, 'devices' | 'connections'> = {
  devices: receiveBench.devices.map((d) =>
    d.id === 'sdr-ant'
      ? {
          id: 'sdr-dipole',
          kind: 'antenna',
          label: 'Dipole on a stand',
          location: 'bench',
          // Broadside to the beacon the whole time: this mission is about the other three things
          antenna: { kind: 'adjustable-dipole', overrides: { elementLengthsM: [O06_SHORT_M, O06_SHORT_M], orientation: 'vertical', azDeg: 90, place: 'bench' } },
        }
      : d
  ),
  connections: receiveBench.connections.map((c) => (c.id === 'sdr-feed' ? { ...c, b: { deviceId: 'sdr-dipole', portId: 'in' } } : c)),
};

const lengthSheet: Worksheet = {
  id: 'o06-length',
  title: 'How long is one arm?',
  prompt: 'A half-wave dipole has two equal arms. In centimeters, one arm is about 7150 divided by the frequency in MHz.',
  fields: [{ id: 'arm', label: 'One arm for 144.290 MHz, in cm', kind: 'number', answer: O06_ARM_CM, tolerance: 1 }],
  explanation: 'Half a wavelength at 144.290 MHz is about 104 cm. Real arms work best a few percent shorter, which is why the rule gives 49.6 and not 52.',
  wrongFeedback: { arm: 'Divide 7150 by 144.29. The answer is the length of one arm, not of both.' },
};

const LEVEL = 'Turning it from upright to level';
const SILL = 'Moving it from the bench to the sill';
const ARMS = 'Setting the arms to the right length';
const resultSheet: Worksheet = {
  id: 'o06-result',
  title: 'What helped?',
  prompt: 'Compare the signal over the noise that you read before and after each change.',
  fields: [
    { id: 'most', label: 'Which change helped the most?', kind: 'choice', options: [ARMS, LEVEL, SILL], answer: LEVEL },
    { id: 'least', label: 'Which change helped the least?', kind: 'choice', options: [ARMS, LEVEL, SILL], answer: SILL },
    {
      id: 'why',
      label: 'Why did turning it help?',
      kind: 'choice',
      options: [
        'The beacon sends with a level antenna, and the two must match',
        'A level dipole always hears more than an upright one does',
        'The dipole became longer when it was turned on its side',
      ],
      answer: 'The beacon sends with a level antenna, and the two must match',
    },
    {
      id: 'home',
      label: 'You set up the same dipole in another house. What do you expect of the window sill there?',
      kind: 'choice',
      options: ['Exactly the same gain as in this shed', 'No gain, because only the length counts', 'Probably some gain, and you measure how much'],
      answer: 'Probably some gain, and you measure how much',
    },
  ],
  explanation: 'Length and polarization follow rules you can work out ahead. What a room does to a signal depends on the room, so you try it and read the level.',
  wrongFeedback: {
    most: 'Set it back to the way it was and read again, one change at a time.',
    least: 'Set it back to the way it was and read again, one change at a time.',
    why: 'What kind of antenna does the beacon use? The brief says so.',
    home: 'Walls, windows and wiring are different in every house.',
  },
};

export const o06Station: HamStationConfig = {
  ...createReceiveStation({
    pauseOnQuiz: true,
    seed: 106,
    bench3d: 'shack',
    bench,
    faults: [],
    emitters: [],
    worksheets: [lengthSheet, resultSheet],
    cards: [
      {
        id: 'o06-dipole',
        title: 'Three questions for an antenna',
        body: 'Is it the right length for the frequency? Does it point the same way, upright or level, as the antenna that sends? Is it in a good place? Change one thing at a time, and read the level after each change.',
      },
      { id: 'o06-beacon', title: 'Club beacon', body: '144.290 MHz, a plain carrier from a level dipole. The beacon is on all evening.' },
    ],
    hints: {
      'read-the-start': [
        'Click the laptop, type 144.290 in the frequency box and press Enter. There may be very little to see.',
        'The worksheet is in the Logbook. Divide 7150 by 144.29.',
      ],
      'set-the-length': [
        'Click the dipole to see all of it, choose Adjust, and open its controls at the right. Set Element A and Element B to the length you worked out.',
        'Both arms must be the same. Go back to the laptop and read 144.290 MHz again.',
      ],
      'turn-it-level': ['Click the dipole, choose Adjust, and set Orientation to Horizontal.', 'Leave the arms as they are, so you know which change did it.'],
      'move-to-the-sill': ['Click the dipole and choose Put on the window sill.', 'Read 144.290 MHz once more. The arms should still be close to 49.6 cm and level.'],
      'say-what-helped': [
        'You have four readings: at the start, and after each of the three changes. Compare each one with the reading before it.',
        'The worksheet is in the Logbook.',
      ],
    },
  }),
  // The dipole is handled while the receiver listens: nothing here needs the power off
  seatRequiresPowerOff: false,
};

const onBeacon = (tunedHz: number): boolean => Math.abs(tunedHz - O06_BEACON_HZ) <= 500;
const reads = (snrDb: number, label: string) => receiverReads('sdr', (r) => onBeacon(r.tunedHz) && (r.snrDb ?? -99) >= snrDb, label);

export const hamSdrO06Data: ScenarioData = {
  id: 'ham-sdr-o06',
  url: 'ham-sdr/scenarios/ham-sdr-o06',
  imageUrl: 'home-sdr/5/card.png',
  number: 6,
  title: 'Length, Direction, Place',
  subtitle: 'Get the most out of one dipole and say which change did it',
  duration: '15-20 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>A club beacon should be easy to hear, and you can hardly find it. The dipole on your bench is the wrong length, stands the wrong way, and is in a poor place. Fix one thing at a time and find out what each is worth.</p><p>This session is receive-only.</p>',
  equipment: ['USB SDR receiver', 'Laptop', 'Short coax jumper and SMA adapter', 'Adjustable dipole on a stand'],
  settings: {
    ...techSettings(6, o06Station),
    missionBriefUrl: inlineBrief('Length, Direction, Place', [
      'The club runs a beacon on 144.290 MHz. It sends one steady carrier from a level dipole. Riley hears it well, and you hardly see it.',
      'Your antenna is a dipole on a small stand. Its two arms slide in and out, it turns upright or level, and it can stand on the bench or on the window sill.',
      'Change one thing at a time. Read the signal after each change, so you can say which one helped.',
      'This session is receive-only.',
    ]),
    hamSimulatedRadio: { seed: 106, scene: O06_SCENE },
  },
  objectives: [
    briefObjective('Open the mission brief.'),
    ...chain('review-mission-brief', [
      {
        id: 'read-the-start',
        nice: ['K0925'],
        title: 'Read the Start',
        description: `Tune to 144.290 MHz in ${SIGNALBENCH_NAME} and note how far the beacon is above the noise. Then work out how long one arm should be.`,
        points: 15,
        conditions: [
          locatedAt(
            receiverReads('sdr', (r) => onBeacon(r.tunedHz), 'Receiver on 144.290 MHz'),
            `laptop > ${SIGNALBENCH_OPEN_LABEL}`
          ),
          locatedAt(worksheetCorrect('o06-length', 'Arm length worked out'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O06-Q1'),
          openingQuiz('O06-Q2'),
          openingQuiz('O06-Q3'),
        ],
      },
      {
        id: 'set-the-length',
        nice: ['T1567', 'K0925'],
        title: 'Set the Length',
        description: 'Slide both arms of the dipole to the length you worked out. Leave it upright and on the bench. Read the beacon again.',
        points: 20,
        conditions: [locatedAt(reads(O06_LENGTH_SNR_DB, 'Beacon above the noise'), 'Dipole on a stand > Adjust'), openingQuiz('O06-Q4'), openingQuiz('O06-A1')],
      },
      {
        id: 'turn-it-level',
        nice: ['K0925', 'K0773'],
        title: 'Turn It Level',
        description: 'The beacon sends from a level antenna. Turn the dipole level too, and read the beacon again.',
        points: 20,
        conditions: [reads(O06_LEVEL_SNR_DB, 'Beacon well above the noise'), openingQuiz('O06-Q5'), openingQuiz('O06-Q6'), openingQuiz('O06-Q7')],
      },
      {
        id: 'move-to-the-sill',
        nice: ['K0925'],
        title: 'Move It to the Sill',
        description: 'Pick the dipole up and put it on the window sill. Read the beacon one last time.',
        points: 15,
        conditions: [antennaAt('sdr-dipole', 'sill', 'Dipole on the window sill'), reads(O06_SILL_SNR_DB, 'Beacon at its best'), openingQuiz('O06-Q8'), openingQuiz('O06-Q9')],
      },
      {
        id: 'say-what-helped',
        nice: ['K0925', 'K0773'],
        title: 'Say What Helped',
        description: 'Compare your four readings and write down which change was worth the most.',
        points: 20,
        conditions: [locatedAt(worksheetCorrect('o06-result', 'Changes compared'), 'Logbook > Worksheets', 'kit:logbook'), openingQuiz('O06-Q10'), openingQuiz('O06-A2')],
      },
    ]),
  ],
  dialogClips: {
    intro: riley('The beacon is loud over here. If you cannot find it, your receiver is fine. It is what comes before the receiver.', Emotion.HAPPY),
    objectives: {
      'review-mission-brief': riley('Read the beacon first, bad as it is. Without a start you cannot say what got better.', Emotion.NEUTRAL),
      'read-the-start': riley('Those arms are too short for 2 meters. Pull both out to your number, and touch nothing else.', Emotion.CONFIDENT),
      'set-the-length': riley('There it is, just. It is still standing up, and the beacon antenna is lying down.', Emotion.CONFIDENT),
      'turn-it-level': riley('What a difference. Same dipole, same spot. Now find it a better place.', Emotion.EXCITED),
      'move-to-the-sill': riley('Best so far. Now write down which of the three you would do first next time.', Emotion.CONFIDENT),
      'say-what-helped': riley('Length, direction, place. The first two you can work out. The third you have to try.', Emotion.HAPPY),
    },
  },
};
