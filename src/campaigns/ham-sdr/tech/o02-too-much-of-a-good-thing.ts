/**
 * @file o02-too-much-of-a-good-thing - C3 opening mission O2 (receive only): the gain that shows a weak station without overload
 * @description A weak station on 89.1 MHz (horizontal) sits 600 kHz from a strong one on 89.7 MHz (circular). Every level below
 * is read from the simulated RTL-SDR in test/campaigns/ham-sdr/opening-missions.test.ts, on a quiet site: on the 2 m vertical
 * the weak station never gets 10 dB above the noise; on the horizontal dipole it passes 22 dB only at gain labels 25.4, 28.0
 * and 29.7; at 32.8 and above the converter overloads.
 */

import type { EngineReading } from '@app/ham/engine-reading';
import { eventHappened, receiverReads, worksheetCorrect } from '@app/ham/ham-conditions';
import type { HamStationConfig, Worksheet } from '@app/ham/ham-station-config';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_OPEN_LABEL } from '@app/sdr/app/signalbench';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { bandCard } from './listening-guide';
import { openingBrief, openingQuiz } from './o02-03-helpers';
import { briefObjective, chain, locatedAt, riley, techSettings } from './s01-04-helpers';
import { createReceiveBench, createReceiveStation } from './s01-station';

export const O02_WEAK_MHZ = 89.1;
export const O02_STRONG_MHZ = 89.7;
/** Signal over noise that shows the station is coming in through the dipole, dB */
export const O02_HEARD_SNR_DB = 8;
/** Signal over noise the last objective asks for, dB */
export const O02_GOOD_SNR_DB = 22;
/** The player's own connection of the coax to the dipole */
export const O02_DIPOLE_CONNECTION = 'sdr-coax.b~sdr-dipole.in';

export const O02_SCENE: SimRadioScene = {
  ambient: false,
  stations: [
    {
      id: 'strong',
      frequencyHz: O02_STRONG_MHZ * 1e6,
      levelDbm: -52,
      bearing: { azDeg: 90, elDeg: 0 },
      polarization: 'circular',
      kind: 'wfm-mono',
      deviationHz: 75000,
      programmeOffsetS: 0,
    },
    {
      id: 'college',
      frequencyHz: O02_WEAK_MHZ * 1e6,
      levelDbm: -82,
      bearing: { azDeg: 90, elDeg: 0 },
      polarization: 'horizontal',
      kind: 'wfm-mono',
      deviationHz: 75000,
      programmeOffsetS: 7,
    },
  ],
};

const bench = createReceiveBench({ radio: { vfoMHz: O02_STRONG_MHZ, mode: 'FM', filterHz: 180000, squelch: 0, volume: 4, rfGainDb: 7.7 }, smaSeated: true, usbConnected: true });
bench.devices.push({
  id: 'sdr-dipole',
  kind: 'antenna',
  label: 'Horizontal dipole',
  location: 'bench',
  antenna: { kind: 'adjustable-dipole', overrides: { elementLengthsM: [0.8, 0.8], orientation: 'horizontal', azDeg: 90 } },
});

const floorSheet: Worksheet = {
  id: 'o02-floor',
  title: 'What the top gain did',
  prompt: 'You turned the gain to the top on the vertical. What did the screen show?',
  fields: [
    {
      id: 'floor',
      label: 'At the top gain',
      kind: 'choice',
      options: [
        'The station rose out of the noise and became clear',
        'The noise floor jumped, the overload warning showed, and the station was still not clear',
        'Nothing on the screen changed',
      ],
      answer: 'The noise floor jumped, the overload warning showed, and the station was still not clear',
    },
  ],
  explanation: 'Gain raises the noise along with the station, and a strong neighbor drives the converter to its limits.',
  wrongFeedback: { floor: 'Set the gain to the top again and watch the noise floor and the warning.' },
};

const gainSheet: Worksheet = {
  id: 'o02-gain',
  title: 'The gain rule',
  prompt: 'Write the rule you will use next time.',
  fields: [
    {
      id: 'rule',
      label: 'How much gain?',
      kind: 'choice',
      options: [
        'Always the top of the control',
        'Enough to see the station clearly above the noise, and less than what overloads the receiver',
        'Always the bottom of the control',
      ],
      answer: 'Enough to see the station clearly above the noise, and less than what overloads the receiver',
    },
  ],
  explanation: 'More gain is not more sensitivity. The best setting is below the point where the converter overloads.',
};

export const o02Station: HamStationConfig = createReceiveStation({
  pauseOnQuiz: true,
  seed: 102,
  bench3d: 'shack',
  bench,
  faults: [],
  emitters: [],
  worksheets: [
    {
      id: 'o02-band',
      title: 'Choose a filter',
      prompt: 'Open Reference cards beside the Logbook. Read “What is where.”',
      fields: [{ id: 'filter', label: 'Which filter fits a broadcast station at 89.1 MHz?', kind: 'choice', options: ['15 kHz', '200 kHz', '12.5 kHz'], answer: '200 kHz' }],
      explanation: 'Broadcast FM carries a wider signal than a two-way voice radio.',
      wrongFeedback: { filter: 'Find 89.1 in the FM broadcast row. A narrow voice filter cuts off much of the signal.' },
    },
    floorSheet,
    gainSheet,
  ],
  cards: [
    bandCard,
    {
      id: 'o02-gain',
      title: 'Gain',
      body: 'Raise gain until the station stands clear of the noise. Stop before the overload warning. Near a strong station that point comes sooner.',
    },
  ],
  hints: {
    'find-college-station': [
      'Click the laptop. Type 89.1 in the frequency box and press Enter.',
      'The strong station you started on is 89.7. The one you want is 600 kHz below it.',
    ],
    'turn-it-up': ['Move the RF gain slider all the way up while you stay on 89.1.', 'Watch the noise floor and the warning. Then answer the worksheet in the Logbook.'],
    'move-to-dipole': ['Unplug the coax from the vertical antenna, then plug it into the dipole.', 'The college station sends horizontal waves. The dipole lies flat.'],
    'set-the-gain': [
      'Come down from the top a few steps at a time. Stop when the warning is gone.',
      'Go on down or up until the station stands highest above the noise. The useful settings are between about 25 and 30 on the RF gain readout.',
    ],
  },
});

const onCollege = (r: Readonly<EngineReading>): boolean => Math.abs(r.tunedHz - O02_WEAK_MHZ * 1e6) <= 50_000;

export const hamSdrO02Data: ScenarioData = {
  id: 'ham-sdr-o02',
  url: 'ham-sdr/scenarios/ham-sdr-o02',
  imageUrl: 'home-sdr/cards/o02.webp',
  number: 2,
  title: 'Too Much of a Good Thing',
  subtitle: 'Find the gain that shows a weak station without overload',
  duration: '15-20 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>A small college station is hiding next to a strong one. Turning the gain up looks like the answer, and it is not. Find the antenna and the gain that bring the small station out.</p><p>This session is receive-only.</p>',
  equipment: ['USB SDR receiver', 'Laptop', 'Short coax jumper and SMA adapter', 'Simple vertical antenna', 'Dipole antenna'],
  settings: {
    ...techSettings(2, o02Station),
    missionBriefUrl: openingBrief(2),
    hamSimulatedRadio: { seed: 102, scene: O02_SCENE },
  },
  objectives: [
    briefObjective('Open the mission brief.'),
    ...chain('review-mission-brief', [
      {
        id: 'find-college-station',
        nice: ['K0925'],
        title: 'Look for the College Station',
        description: 'Tune the receiver to 89.1 MHz. Look for the small station next to the strong one. Use the What is where card to answer Choose a filter.',
        points: 10,
        conditions: [
          locatedAt(receiverReads('sdr', onCollege, 'Receiver on 89.1 MHz'), `laptop > ${SIGNALBENCH_OPEN_LABEL}`),
          locatedAt(worksheetCorrect('o02-band', 'Choose a filter using What is where'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O02-Q1'),
          openingQuiz('O02-Q2'),
          openingQuiz('O02-Q3'),
        ],
      },
      {
        id: 'turn-it-up',
        nice: ['T1611', 'K0925'],
        title: 'Turn It All the Way Up',
        description: 'You cannot read it yet. Stay on 89.1 MHz, turn the RF gain to the top, and watch what the noise floor does.',
        points: 15,
        conditions: [
          receiverReads('sdr', (r) => onCollege(r) && (r.gainDb ?? 0) >= 43 && r.overloaded, 'Top gain tried on 89.1 MHz: the receiver overloads'),
          locatedAt(worksheetCorrect('o02-floor', 'What you saw, written down'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O02-Q4'),
          openingQuiz('O02-Q5'),
          openingQuiz('O02-A1'),
        ],
      },
      {
        id: 'move-to-dipole',
        nice: ['T0237', 'K0925'],
        title: 'Try the Other Antenna',
        description: 'The college station sends horizontal waves, and the upright antenna misses most of them. Move the coax to the dipole lying flat and look again.',
        points: 15,
        conditions: [
          eventHappened(`connect:${O02_DIPOLE_CONNECTION}`, {}, 'Coax moved to the dipole'),
          // The vertical never gets this far above the noise, so only the dipole can tick this
          receiverReads('sdr', (r) => onCollege(r) && (r.snrDb ?? 0) >= O02_HEARD_SNR_DB, 'College station showing above the noise on the dipole'),
          openingQuiz('O02-Q6'),
          openingQuiz('O02-Q7'),
        ],
      },
      {
        id: 'set-the-gain',
        nice: ['T1567', 'K0925'],
        title: 'Set the Gain That Works',
        description:
          'The dipole brings in more of everything, including the strong station. Find the gain where the college station is at least 22 dB above the noise and nothing overloads.',
        points: 30,
        conditions: [
          receiverReads('sdr', (r) => onCollege(r) && !r.overloaded && (r.snrDb ?? 0) >= O02_GOOD_SNR_DB, `College station ${O02_GOOD_SNR_DB} dB above the noise, no overload`),
          locatedAt(worksheetCorrect('o02-gain', 'Gain rule written down'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O02-Q8'),
          openingQuiz('O02-Q9'),
          openingQuiz('O02-Q10'),
          openingQuiz('O02-A2'),
        ],
      },
    ]),
  ],
  dialogClips: {
    intro: riley('The college station has a notice board on 89.1, and I can never find it. It sits right beside the loud one. See what you can do.', Emotion.HAPPY),
    objectives: {
      'review-mission-brief': riley('Start by looking. Tune to the station and see what the screen gives you.', Emotion.NEUTRAL),
      'find-college-station': riley('There is almost nothing there. Most people reach for the gain first. Go ahead and try it.', Emotion.NEUTRAL),
      'turn-it-up': riley('Everything went up, noise and all, and the receiver hit its limit. Gain cannot make an antenna hear better. Change the antenna.', Emotion.CONFIDENT),
      'move-to-dipole': riley('More signal at the input. That also means the loud neighbor is bigger, so the gain you had is now far too much.', Emotion.CONFIDENT),
      'set-the-gain': riley('Clear, and no overload. Remember that the right gain depends on the antenna and on who is next door.', Emotion.HAPPY),
    },
  },
};
