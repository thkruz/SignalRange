/**
 * @file o03-real-or-radio - C3 opening mission O3 (receive only): which marks are on the air and which the receiver makes
 * @description One club station on 446.100 MHz, a quiet site, and the receiver's own marks. The two fixed lines are the
 * ones measured on the bench V3 with a terminated input (rftk RTLSDR_V3_FIXED_SPURS, 446.4003 and 445.5027 MHz), so they
 * come from the front-end model and not from this scene. The center spike is the model's DC offset. Levels are checked in
 * test/campaigns/ham-sdr/opening-missions.test.ts. No mirror image is taught: the model has none.
 *
 * The 50 ohm termination is a load with an SMA plug. Package HRF's `termination` kind replaces it once merged.
 */
import { connectionSeated, eventHappened, receiverReads, worksheetCorrect } from '@app/ham/ham-conditions';
import type { HamStationConfig, Worksheet } from '@app/ham/ham-station-config';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_NAME, SIGNALBENCH_OPEN_LABEL } from '@app/sdr/app/signalbench';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { inlineBrief, openingQuiz } from './o02-03-helpers';
import { briefObjective, chain, locatedAt, riley, techSettings } from './s01-04-helpers';
import { createReceiveBench, createReceiveStation } from './s01-station';

export const O03_CLUB_HZ = 446_100_000;
export const O03_LINE_A_HZ = 445_502_700;
export const O03_LINE_B_HZ = 446_400_300;
export const O03_START_HZ = 445_950_000;
/** Far enough that the receiver has to move its own center */
export const O03_AWAY_HZ = 447_200_000;
export const O03_TERMINATION_CONNECTION = 'sdr.ant~term.in';
export const O03_REFIT_CONNECTION = 'sdr.ant~sdr-adapter.a';
/** A mark stands out from this; with nothing there the reading is at or under 0 dB */
export const O03_MARK_SNR_DB = 6;

export const O03_SCENE: SimRadioScene = {
  ambient: false,
  stations: [
    {
      id: 'club',
      frequencyHz: O03_CLUB_HZ,
      levelDbm: -98,
      bearing: { azDeg: 90, elDeg: 0 },
      polarization: 'vertical',
      kind: 'nfm',
      deviationHz: 5000,
      programmeOffsetS: 0,
    },
  ],
};

const bench = createReceiveBench({
  radio: { vfoMHz: O03_START_HZ / 1e6, mode: 'FM', filterHz: 15000, squelch: 0, volume: 3, rfGainDb: 49.6 },
  smaSeated: true,
  usbConnected: true,
});
bench.devices.push({ id: 'term', kind: 'dummy-load', label: '50 ohm termination', location: 'bench', connector: { family: 'SMA', gender: 'plug' } });

const AIR = 'On the air';
const RADIO = 'Made by the receiver';
const mark = (id: string, label: string, answer: string) => ({ id, label, kind: 'choice' as const, options: [AIR, RADIO], answer });

const sortSheet: Worksheet = {
  id: 'o03-sort',
  title: 'Sort the four marks',
  prompt: 'For each mark, say where it comes from.',
  fields: [
    mark('m445503', '445.503 MHz', RADIO),
    mark('center', 'The short spike that moved to the middle when you retuned far away', RADIO),
    mark('m446100', '446.100 MHz', AIR),
    mark('m446400', '446.400 MHz', RADIO),
  ],
  explanation: 'What goes away with the antenna was on the air. What stays at its frequency, or follows your tuning, is made by the receiver.',
  wrongFeedback: {
    m445503: 'Look at this one again with the antenna off.',
    center: 'Retune far away and watch which mark comes with you.',
    m446100: 'Look at this one again with the antenna off.',
    m446400: 'Look at this one again with the antenna off.',
  },
};

export const o03Station: HamStationConfig = {
  ...createReceiveStation({
    pauseOnQuiz: true,
    seed: 103,
    bench3d: 'shack',
    bench,
    faults: [],
    emitters: [],
    worksheets: [sortSheet],
    cards: [
      {
        id: 'o03-real',
        title: 'Real or radio?',
        body: 'Fit a termination: a real signal disappears. Retune far away: the center spike follows. A line that stays is made inside the receiver.',
      },
    ],
    hints: {
      'read-the-marks': ['Click the laptop. Tune to 446.100, then 446.400, then 445.503, and wait a moment on each.', 'Type the frequency in the box and press Enter.'],
      'take-the-antenna-off': ['Unplug the SMA adapter from the receiver, then plug the 50 ohm termination into the receiver.', 'Tune back to 446.100 and see what is left.'],
      'check-the-lines': ['Keep the termination on. Tune to 446.400, then 445.503.'],
      'move-the-receiver': ['Tune to 447.200. Watch the middle of the screen.'],
      'refit-and-sort': ['Unplug the termination, plug the SMA adapter back into the receiver, and tune to 446.100.', 'The worksheet is in the Logbook.'],
    },
  }),
  // The termination is swapped by hand on a live receiver: nothing here needs the power off
  seatRequiresPowerOff: false,
};

const at = (tunedHz: number, hz: number): boolean => Math.abs(tunedHz - hz) <= 2_000;
const markAt = (hz: number, label: string) => receiverReads('sdr', (r) => at(r.tunedHz, hz) && (r.snrDb ?? -99) >= O03_MARK_SNR_DB, label);

export const hamSdrO03Data: ScenarioData = {
  id: 'ham-sdr-o03',
  url: 'ham-sdr/scenarios/ham-sdr-o03',
  imageUrl: 'home-sdr/4/card.png',
  number: 3,
  title: 'Real or Radio?',
  subtitle: 'Sort the marks on the screen into real signals and receiver-made ones',
  duration: '15-20 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>Four marks show near 446 MHz. The club only wants real stations in its log. Take the antenna off, move the receiver, and find out which marks are which.</p><p>This session is receive-only.</p>',
  equipment: ['USB SDR receiver', 'Laptop', 'Short coax jumper and SMA adapter', 'Simple vertical antenna', '50 ohm termination'],
  settings: {
    ...techSettings(3, o03Station),
    missionBriefUrl: inlineBrief('Real or Radio?', [
      'Riley is filling in the club log and sees four marks near 446 MHz: at 445.503, 446.100, 446.400, and a short spike in the middle of the screen.',
      'Only stations on the air belong in the log. A receiver also draws marks of its own.',
      'On the bench: the receiver, the laptop, the vertical antenna, and a 50 ohm termination: a resistor in a plug that takes the place of the antenna and hears nothing.',
      'This session is receive-only.',
    ]),
    hamSimulatedRadio: { seed: 103, scene: O03_SCENE },
  },
  objectives: [
    briefObjective('Open the mission brief.'),
    ...chain('review-mission-brief', [
      {
        id: 'read-the-marks',
        title: 'Read the Marks',
        description: `Tune to each mark in ${SIGNALBENCH_NAME}: 446.100, 446.400 and 445.503 MHz. Note how each one looks with the antenna on.`,
        points: 10,
        conditions: [
          locatedAt(markAt(O03_CLUB_HZ, 'Read 446.100 MHz'), `laptop > ${SIGNALBENCH_OPEN_LABEL}`),
          markAt(O03_LINE_B_HZ, 'Read 446.400 MHz'),
          markAt(O03_LINE_A_HZ, 'Read 445.503 MHz'),
          openingQuiz('O03-Q1'),
          openingQuiz('O03-Q2'),
          openingQuiz('O03-Q3'),
          openingQuiz('O03-Q4'),
        ],
      },
      {
        id: 'take-the-antenna-off',
        title: 'Take the Antenna Off',
        description: 'Unscrew the antenna lead from the receiver and fit the 50 ohm termination. Then look at 446.100 MHz again.',
        points: 20,
        conditions: [
          eventHappened(`connect:${O03_TERMINATION_CONNECTION}`, {}, 'Termination fitted to the receiver'),
          connectionSeated(O03_TERMINATION_CONNECTION, 'Termination still on'),
          receiverReads('sdr', (r) => at(r.tunedHz, O03_CLUB_HZ) && (r.snrDb ?? 99) <= 0, '446.100 MHz has gone'),
          openingQuiz('O03-Q5'),
        ],
      },
      {
        id: 'check-the-lines',
        title: 'Check the Lines',
        description: 'With the termination still on, tune to 446.400 and then 445.503 MHz.',
        points: 15,
        conditions: [
          markAt(O03_LINE_B_HZ, '446.400 MHz is still there'),
          markAt(O03_LINE_A_HZ, '445.503 MHz is still there'),
          openingQuiz('O03-Q6'),
          openingQuiz('O03-Q7'),
          openingQuiz('O03-A1'),
        ],
      },
      {
        id: 'move-the-receiver',
        title: 'Move the Receiver',
        description: 'Tune to 447.200 MHz and look at the middle of the screen. One mark has come with you.',
        points: 10,
        conditions: [receiverReads('sdr', (r) => at(r.tunedHz, O03_AWAY_HZ), 'Receiver moved to 447.200 MHz'), openingQuiz('O03-Q8'), openingQuiz('O03-A2')],
      },
      {
        id: 'refit-and-sort',
        title: 'Refit and Sort',
        description: 'Put the antenna lead back on the receiver, find the club station again, and sort the four marks for the log.',
        points: 25,
        conditions: [
          eventHappened(`connect:${O03_REFIT_CONNECTION}`, {}, 'Antenna back on the receiver'),
          markAt(O03_CLUB_HZ, 'The club station is back on 446.100 MHz'),
          locatedAt(worksheetCorrect('o03-sort', 'Four marks sorted'), 'Logbook > Worksheets', 'kit:logbook'),
          openingQuiz('O03-Q9'),
          openingQuiz('O03-Q10'),
        ],
      },
    ]),
  ],
  dialogClips: {
    intro: riley("I've got four marks near 446 and a log to fill in. If I write down a station that does not exist, the club will never let me forget it.", Emotion.HAPPY),
    objectives: {
      'review-mission-brief': riley('Visit each mark first. You want to know what it looks like before you change anything.', Emotion.NEUTRAL),
      'read-the-marks': riley('All three look like signals. Now take away the antenna and fit the termination. A real station has no way in.', Emotion.CONFIDENT),
      'take-the-antenna-off': riley('The one on 446.100 is gone, so it came in through the antenna. Check the other two while the antenna is off.', Emotion.EXCITED),
      'check-the-lines': riley('Those two never needed an antenna. Now move far away and watch the middle of the screen.', Emotion.CONFIDENT),
      'move-the-receiver': riley('The spike moved with the receiver, and nothing on the air does that. Put the antenna back and fill in the log.', Emotion.CONFIDENT),
      'refit-and-sort': riley('One real station and three ghosts. Terminate, retune, and only then write it down.', Emotion.HAPPY),
    },
  },
};
