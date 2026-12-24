/**
 * @file o05-how-far-off - C3 opening mission O5 (receive only): measure the receiver's frequency error and correct it
 * @description Two unmodulated carriers, on 446.000 and 1296.000 MHz, stand for the club's reference. The error comes from the
 * USB SDR's clock model in rftk (1 ppm high, drifting by up to half a ppm either way), not from this scene. The seed is one
 * where it stays between 0.5 and 1.2 ppm for the first 20 minutes, so any reading from 0.5 to 1.5 ppm is right.
 *
 * Chosen game values: the carrier levels, the club reference and its stated accuracy, and the handheld's 2.5 ppm. The 2 kHz
 * for an FM broadcast station is the limit in the US broadcast rules (47 CFR 73.1545). The wideband receiver is left out:
 * its model has no error of its own, because that of a real one is not known here.
 */
import { radioSetting, receiverReads, worksheetCorrect } from '@app/ham/ham-conditions';
import type { HamStationConfig, Worksheet } from '@app/ham/ham-station-config';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_NAME, SIGNALBENCH_OPEN_LABEL } from '@app/sdr/app/signalbench';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { inlineBrief, openingQuiz } from './o02-03-helpers';
import { briefObjective, chain, locatedAt, riley, techSettings } from './s01-04-helpers';
import { createReceiveBench, createReceiveStation } from './s01-station';

export const O05_LOW_HZ = 446_000_000;
export const O05_HIGH_HZ = 1_296_000_000;
export const O05_SEED = 2921;
/** The clock of the USB SDR reads high by this much; it drifts, so everything within half a ppm is accepted */
export const O05_ERROR_PPM = 1;
export const O05_TOLERANCE_PPM = 0.5;
export const O05_SEEN_SNR_DB = 10;

const reference = (id: string, frequencyHz: number, levelDbm: number): SimRadioScene['stations'][number] => ({
  id,
  frequencyHz,
  levelDbm,
  bearing: { azDeg: 90, elDeg: 0 },
  polarization: 'vertical',
  kind: 'carrier',
  deviationHz: 0,
  programmeOffsetS: 0,
});

export const O05_SCENE: SimRadioScene = {
  ambient: false,
  stations: [reference('ref-446', O05_LOW_HZ, -85), reference('ref-1296', O05_HIGH_HZ, -75)],
};

const bench = createReceiveBench({
  radio: { vfoMHz: 446.05, mode: 'FM', filterHz: 15000, squelch: 0, volume: 3, spanHz: 100_000, rfGainDb: 40.2 },
  smaSeated: true,
  usbConnected: true,
});

const HIGH = 'Above it: the receiver reads high';

const measureSheet: Worksheet = {
  id: 'o05-measure',
  title: 'Error at 446 MHz',
  prompt: 'The reference sends on exactly 446.000 000 MHz. Read where your receiver shows it.',
  fields: [
    {
      id: 'side',
      label: 'Where does the line sit?',
      kind: 'choice',
      options: ['Below 446.000 MHz: the receiver reads low', HIGH, 'Exactly on 446.000 MHz: there is no error'],
      answer: HIGH,
    },
    { id: 'hz', label: 'How far from 446.000 000 MHz, in Hz', kind: 'number', answer: 446 * O05_ERROR_PPM, tolerance: 446 * O05_TOLERANCE_PPM },
    { id: 'ppm', label: 'That is how many ppm? Divide the Hz by 446', kind: 'number', answer: O05_ERROR_PPM, tolerance: O05_TOLERANCE_PPM },
  ],
  explanation: '1 ppm is one part in a million: 1 Hz for every megahertz. So Hz divided by MHz gives ppm.',
  wrongFeedback: {
    side: 'Set the span to 25 kHz. The middle of the screen is 446.000 MHz.',
    hz: 'Point at the top of the line and read the last digits. 446.000 400 MHz would be 400 Hz.',
    ppm: 'Divide your Hz by 446 and keep one decimal.',
  },
};

const higherSheet: Worksheet = {
  id: 'o05-higher',
  title: 'The same error, higher up',
  prompt: 'Take an error of 1 ppm, close to what you found.',
  fields: [
    { id: 'at1296', label: 'How many Hz is 1 ppm at 1296 MHz?', kind: 'number', answer: 1296, tolerance: 1 },
    { id: 'at146', label: 'How many Hz is 1 ppm at 146 MHz?', kind: 'number', answer: 146, tolerance: 1 },
    {
      id: 'why',
      label: 'You set the correction once. Why does it hold on both references?',
      kind: 'choice',
      options: [
        'Because every signal moves by the same number of hertz',
        'Because the error in ppm is the same at every frequency',
        'Because the two references are sent from the same antenna',
      ],
      answer: 'Because the error in ppm is the same at every frequency',
    },
  ],
  explanation: 'The receiver has one clock, and every frequency it tunes is made from it. The error in ppm stays the same, so the error in hertz grows with the frequency.',
  wrongFeedback: {
    at1296: '1 ppm is 1 Hz for each megahertz.',
    at146: '1 ppm is 1 Hz for each megahertz.',
    why: 'Compare your hertz at 146 and at 1296 MHz. They are not the same.',
  },
};

const CLUB = 'The club reference, locked to GPS, good to 0.01 ppm';
const referenceSheet: Worksheet = {
  id: 'o05-reference',
  title: 'Pick a reference',
  prompt: 'You want to know your receiver to better than 1 ppm. Here is what you could measure against.',
  fields: [
    { id: 'fm', label: 'An FM broadcast station on 100 MHz may be 2 kHz off. How many ppm is that?', kind: 'number', answer: 20, tolerance: 0.1 },
    {
      id: 'best',
      label: 'Which one do you use?',
      kind: 'choice',
      options: ['An FM broadcast station, allowed to be 2 kHz off', "A friend's handheld radio, good to 2.5 ppm", CLUB],
      answer: CLUB,
    },
    {
      id: 'rule',
      label: 'What makes something a reference?',
      kind: 'choice',
      options: ['It is stronger than anything else on the band', 'It is known better than the thing you are checking', 'It is on the frequency you use most of the time'],
      answer: 'It is known better than the thing you are checking',
    },
  ],
  explanation: 'If the reference can be 20 ppm off, you cannot use it to find an error of 1 ppm. A reference has to be better than what you check with it.',
  wrongFeedback: {
    fm: '2 kHz is 2000 Hz. Divide it by 100.',
    best: 'Write all three in ppm and compare them with 1 ppm.',
    rule: 'Look at your answer for the FM station. It is strong enough. Why is it no good here?',
  },
};

export const o05Station: HamStationConfig = {
  ...createReceiveStation({
    pauseOnQuiz: true,
    seed: O05_SEED,
    bench3d: 'shack',
    bench,
    faults: [],
    emitters: [],
    worksheets: [measureSheet, higherSheet, referenceSheet],
    cards: [
      {
        id: 'o05-reference-card',
        title: 'Club frequency reference',
        body: 'Plain carriers on 446.000 000 and 1296.000 000 MHz, locked to GPS. Good to 0.01 ppm.',
      },
      {
        id: 'o05-ppm',
        title: 'Parts per million',
        body: 'ppm = error in Hz divided by frequency in MHz. If the receiver reads high, the correction is positive. The error drifts a few tenths of a ppm while the receiver runs, so one decimal is enough.',
      },
    ],
    hints: {
      'find-the-reference': ['Click the laptop, type 446.000 in the frequency box and press Enter.', 'The reference has no sound. Look for one thin line.'],
      'measure-the-error': [
        'Set the span to 25 kHz. The line is a little to the right of the middle.',
        'Point at the line and read the frequency at the pointer. The part after 446.000 is the error.',
        'The worksheet is in the Logbook.',
      ],
      'correct-it': ['Type your ppm number in the Correction (ppm) box and press Enter.', 'The line should move to the middle. If it moved away, the sign is wrong.'],
      'check-it-higher-up': [
        'Type 1296.000 in the frequency box. Keep the correction, and look where the line sits.',
        'If it is still well to one side, change the correction by a tenth and look again.',
      ],
      'pick-a-reference': ['The worksheet is in the Logbook. Turn each accuracy into ppm first.'],
    },
  }),
  seatRequiresPowerOff: false,
};

const seen = (hz: number, label: string) => receiverReads('sdr', (r) => Math.abs(r.tunedHz - hz) <= 5_000 && (r.snrDb ?? -99) >= O05_SEEN_SNR_DB, label);
const corrected = (label: string) => radioSetting('sdr', (s) => Math.abs(s.ppm - O05_ERROR_PPM) <= O05_TOLERANCE_PPM + 1e-9, label);

export const hamSdrO05Data: ScenarioData = {
  id: 'ham-sdr-o05',
  url: 'ham-sdr/scenarios/ham-sdr-o05',
  imageUrl: 'home-sdr/4/card.png',
  number: 5,
  title: 'How Far Off?',
  subtitle: "Measure your receiver's frequency error and correct it",
  duration: '15-20 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>Your receiver shows every station a little to one side of where it really is. The club has a reference on the air with a frequency you can trust. Measure the error, correct it, and check it on a higher band.</p><p>This session is receive-only.</p>',
  equipment: ['USB SDR receiver', 'Laptop', 'Short coax jumper and SMA adapter', 'Simple vertical antenna'],
  settings: {
    ...techSettings(5, o05Station),
    missionBriefUrl: inlineBrief('How Far Off?', [
      'Riley logs a station on 446.000 MHz. You log the same one a few hundred hertz higher. One of the two receivers is off.',
      'Every receiver makes its frequencies from one small crystal, and no crystal is perfect. The error is given in ppm: parts per million.',
      'Tonight the club sends a reference on 446.000 000 and 1296.000 000 MHz. It is locked to GPS and good to 0.01 ppm.',
      'This session is receive-only.',
    ]),
    hamSimulatedRadio: { seed: O05_SEED, scene: O05_SCENE },
  },
  objectives: [
    briefObjective('Open the mission brief.'),
    ...chain('review-mission-brief', [
      {
        id: 'find-the-reference',
        nice: ['K0925'],
        title: 'Find the Reference',
        description: `Tune to 446.000 MHz in ${SIGNALBENCH_NAME} and find the thin line of the club reference.`,
        points: 10,
        conditions: [locatedAt(seen(O05_LOW_HZ, 'Reference seen near 446.000 MHz'), `laptop > ${SIGNALBENCH_OPEN_LABEL}`), openingQuiz('O05-Q1'), openingQuiz('O05-Q9')],
      },
      {
        id: 'measure-the-error',
        nice: ['K0925', 'K0773'],
        title: 'Measure the Error',
        description: 'Read how far the line sits from 446.000 000 MHz, and turn that into ppm.',
        points: 25,
        conditions: [
          locatedAt(worksheetCorrect('o05-measure', 'Error measured'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O05-Q2'),
          openingQuiz('O05-Q3'),
          openingQuiz('O05-Q4'),
        ],
      },
      {
        id: 'correct-it',
        nice: ['T1567'],
        title: 'Correct It',
        description: 'Type your ppm number in the Correction box and watch where the line goes.',
        points: 15,
        conditions: [
          corrected('Correction set to the measured error'),
          seen(O05_LOW_HZ, 'Reference still in view'),
          openingQuiz('O05-Q5'),
          openingQuiz('O05-Q6'),
          openingQuiz('O05-A2'),
        ],
      },
      {
        id: 'check-it-higher-up',
        nice: ['T0431', 'K0773'],
        title: 'Check It Higher Up',
        description: 'Tune to the second reference on 1296.000 MHz with the correction still set. Then work out what the error would have been there.',
        points: 20,
        conditions: [
          seen(O05_HIGH_HZ, 'Reference seen on 1296.000 MHz'),
          corrected('Correction still set'),
          locatedAt(worksheetCorrect('o05-higher', 'Error worked out for other bands'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O05-Q7'),
          openingQuiz('O05-Q8'),
          openingQuiz('O05-A1'),
        ],
      },
      {
        id: 'pick-a-reference',
        nice: ['K0773'],
        title: 'Pick a Reference',
        description: 'The club reference is not always on the air. Work out what else is good enough, and what is not.',
        points: 15,
        conditions: [locatedAt(worksheetCorrect('o05-reference', 'Reference chosen'), 'Logbook > Worksheets', 'kit:logbook'), openingQuiz('O05-Q10')],
      },
    ]),
  ],
  dialogClips: {
    intro: riley('You and I logged the same station on two different frequencies. One of us is off, and I would like it to be you.', Emotion.HAPPY),
    objectives: {
      'review-mission-brief': riley('Find the club reference first. It is one thin line, and it is where it says it is.', Emotion.NEUTRAL),
      'find-the-reference': riley('There it is, and it is not quite in the middle. Zoom in and tell me how far off you are.', Emotion.CONFIDENT),
      'measure-the-error': riley('About one part in a million. That is good for a small receiver. Now take it out.', Emotion.CONFIDENT),
      'correct-it': riley('Right in the middle. But one frequency proves little. Try the reference higher up.', Emotion.SKEPTICAL),
      'check-it-higher-up': riley('Without the correction you would have been about 1300 hertz off up there. The error grows with the frequency.', Emotion.CONFIDENT),
      'pick-a-reference': riley('A reference has to be better than what you check with it. That holds for more than radios.', Emotion.HAPPY),
    },
  },
};
