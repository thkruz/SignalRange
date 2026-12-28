/**
 * @file o06-length-direction-place - C3 opening mission O6 (receive only): which change to one dipole helps, and how much
 * @description An unmodulated club beacon on 144.290 MHz, sent with a horizontal antenna. The dipole starts too short, upright and
 * on the bench. The player sets the arm length, turns it level and carries it to the window sill, and reads the signal after
 * each change. Levels are checked in test/campaigns/ham-sdr/opening-missions.test.ts.
 *
 * Chosen game values: the beacon's level, the pass limits, and what the bench and the sill cost (PLACE_LOSS_DB). No
 * text states a place loss as a measured or general figure. What length and polarization cost comes from the antenna model.
 */
import { antennaAt, heardAll, receiverReads, squelchSetOn, worksheetCorrect } from '@app/ham/ham-conditions';
import type { HamStationConfig, Worksheet } from '@app/ham/ham-station-config';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_NAME, SIGNALBENCH_OPEN_LABEL } from '@app/sdr/app/signalbench';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { openingBrief, openingQuiz } from './o02-03-helpers';
import { briefObjective, chain, locatedAt, riley, techSettings } from './s01-04-helpers';
import { createReceiveBench, createReceiveStation } from './s01-station';

export const O06_BEACON_HZ = 144_290_000;
/** Short enough that the length gains clearly more on the screen than the sill does: its level cannot read under the noise */
export const O06_SHORT_M = 0.3;
/** One arm of a half-wave dipole for the beacon: 7150 / 144.29 */
export const O06_ARM_CM = 49.6;
/** Limits for the signal over the noise, each out of reach without its own change */
export const O06_LENGTH_SNR_DB = 5;
export const O06_LEVEL_SNR_DB = 24;
export const O06_SILL_SNR_DB = 34;

const NET_MHZ = 146.94;
const turns = [
  [0, 'W0ZQP', 'This is Whiskey Zero Zulu Quebec Papa, net control for the Pine Ridge Club Net. Check-ins, please call now.'],
  [10, 'K0VQX', 'Kilo Zero Victor Quebec X-ray, checking in. No traffic.'],
  [16, 'W0ZQP', 'K0VQX, welcome. Next check-in, please.'],
  [22, 'K0ZQJ', 'Kilo Zero Zulu Quebec Juliett, checking in with traffic.'],
  [29, 'W0ZQP', 'K0ZQJ, go ahead with your traffic.'],
  [35, 'K0ZQJ', 'For the antenna crew, meet at the west gate at noon. K0ZQJ.'],
  [42, 'W0ZQP', 'Copied, west gate at noon. Any more check-ins?'],
  [49, 'N0QXV', 'November Zero Quebec X-ray Victor, checking in. No traffic.'],
  [56, 'W0ZQP', 'N0QXV, welcome. This closes the Pine Ridge Club Net. The repeater is free. W0ZQP.'],
] as const;
// Each turn has its own history entry. Leave one second between transmissions and nine before the next pass.
const periodS = 72;
const net: HamStationConfig['emitters'] = turns.map(([offsetS, callsign, text], i) => ({
  id: `club-net-${i + 1}`,
  label: `Club net, turn ${i + 1}`,
  freqMHz: NET_MHZ,
  mode: 'FM',
  erpDbm: 4.4,
  position: { xKm: 8, yKm: 0, heightM: 20 },
  polarization: 'V',
  schedule: { periodS, offsetS, onS: (turns[i + 1]?.[0] ?? periodS) - offsetS - (i === turns.length - 1 ? 9 : 1) },
  payload: { kind: 'voice', callsign, text },
}));

export const O06_SCENE: SimRadioScene = {
  ambient: false,
  nfmRecording: { url: '/sfx/ham-sdr/o06-net.mp3', periodS },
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
    {
      id: 'club-output',
      frequencyHz: NET_MHZ * 1e6,
      levelDbm: -98,
      bearing: { azDeg: 90, elDeg: 0 },
      polarization: 'vertical',
      kind: 'nfm',
      captionOnly: true,
      deviationHz: 5000,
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

const calls = ['K0VQX', 'K0ZQJ', 'W0ZQP', 'N0QXV'];
const message = 'Meet at the west gate at noon';
const procedure = 'Net control calls on one station at a time so signals do not overlap';
const netSheet: Worksheet = {
  id: 'o06-net',
  title: 'Who was on the net?',
  prompt: 'Start with the opening call. Use the phonetic alphabet card and the numbered turns in Heard earlier.',
  fields: [
    { id: 'control', label: 'Who ran the net?', kind: 'choice', options: calls, answer: 'W0ZQP' },
    { id: 'first', label: 'Who checked in first?', kind: 'choice', options: calls, answer: 'K0VQX' },
    { id: 'third', label: 'Who checked in third?', kind: 'choice', options: calls, answer: 'N0QXV' },
    {
      id: 'message',
      label: 'What was the message for the antenna crew?',
      kind: 'choice',
      options: ['Meet at the east gate at noon', message, 'Meet at the west gate at nine'],
      answer: message,
    },
    {
      id: 'turns',
      label: 'Why does nobody talk at the same time?',
      kind: 'choice',
      options: ['The repeater saves overlapping calls and plays them in order', 'Squelch keeps other stations from transmitting', procedure],
      answer: procedure,
    },
  ],
  explanation: 'W0ZQP ran the net. K0VQX, K0ZQJ and N0QXV checked in. W0ZQP gave K0ZQJ a clear turn to pass the message.',
  wrongFeedback: {
    control: 'Listen for the call that opens and closes the net.',
    first: 'Find the first reply after the opening call.',
    third: 'Find the last reply before the net closes.',
    message: 'Check both the gate and the time.',
    turns: 'Listen for who gives K0ZQJ permission to speak.',
  },
};

export const o06Station: HamStationConfig = {
  ...createReceiveStation({
    pauseOnQuiz: true,
    seed: 106,
    bench3d: 'shack',
    bench,
    faults: [],
    emitters: net,
    worksheets: [lengthSheet, resultSheet, netSheet],
    cards: [
      {
        id: 'o06-dipole',
        title: 'Three questions for an antenna',
        body: 'Is it the right length for the frequency? Does it point the same way, upright or level, as the antenna that sends? Is it in a good place? Change one thing at a time, and read the level after each change.',
      },
      { id: 'o06-beacon', title: 'Club beacon', body: '144.290 MHz, a plain carrier from a level dipole. The beacon is on all morning.' },
      {
        id: 'o06-schedule',
        title: 'Club net schedule',
        body: '15:00 UTC (10:00 a.m. CDT)\nW0CLB output · 146.940 MHz\nFM · 15 kHz filter · upright antenna\nRaise squelch just until the hiss stops between calls.\nThree check-ins, one message. Repeats every 72 seconds.\nAnyone may listen. You need an amateur license to check in on your own.',
      },
      {
        id: 'o06-phonetics',
        title: 'Phonetic alphabet',
        body: 'Read down each column. Write the first letter of each word. Zero is the number 0.',
        table: {
          notes: [],
          headers: ['A–G', 'H–N', 'O–U', 'V–Z'],
          rows: [
            ['A Alfa', 'H Hotel', 'O Oscar', 'V Victor'],
            ['B Bravo', 'I India', 'P Papa', 'W Whiskey'],
            ['C Charlie', 'J Juliett', 'Q Quebec', 'X X-ray'],
            ['D Delta', 'K Kilo', 'R Romeo', 'Y Yankee'],
            ['E Echo', 'L Lima', 'S Sierra', 'Z Zulu'],
            ['F Foxtrot', 'M Mike', 'T Tango', ''],
            ['G Golf', 'N November', 'U Uniform', ''],
          ],
        },
      },
    ],
    hints: {
      'listen-to-the-net': [
        'Stand the dipole upright on the sill. Tune to 146.940 MHz, select FM and 15 kHz, then try squelch 2.',
        'Read the numbered turns in Heard earlier. No traffic means the station has no message to pass. Fill in the net worksheet in the Logbook.',
      ],
      'read-the-start': [
        'Click the laptop, type 144.290 in the frequency box and press Enter. There may be very little to see. Press Record reading here and after each change, and the program lists your readings.',
        'The worksheet is in the Logbook. Divide 7150 by 144.29.',
      ],
      'set-the-length': [
        'Click the dipole to see all of it, choose Adjust, and open its controls at the right. Set Element A and Element B to the length you worked out.',
        'Both arms must be the same. Go back to the laptop and read 144.290 MHz again.',
      ],
      'turn-it-level': ['Click the dipole, choose Adjust, and set Orientation to Horizontal.', 'Leave the arms as they are, so you know which change did it.'],
      'move-to-the-sill': ['Click the dipole and choose Put on the window sill.', 'Read 144.290 MHz once more. The arms should still be close to 49.6 cm and level.'],
      'say-what-helped': [
        'You need four readings: at the start, and after each of the three changes. Compare each one with the reading before it. The ones you recorded are listed under Record reading.',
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
  imageUrl: 'home-sdr/cards/o06.webp',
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
    missionBriefUrl: openingBrief(6),
    hamSimulatedRadio: { seed: 106, scene: O06_SCENE },
  },
  objectives: [
    briefObjective('Open the mission brief.'),
    ...chain('review-mission-brief', [
      {
        id: 'read-the-start',
        nice: ['K0925'],
        title: 'Read the Start',
        description: `Tune to 144.290 MHz in ${SIGNALBENCH_NAME} and note how far the beacon is above the noise. Then work out how long one arm should be. The arm length worksheet in the Logbook gives the rule.`,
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
      {
        id: 'listen-to-the-net',
        nice: ['K0773'],
        title: 'Listen to the Net',
        description:
          'Tune the repeater on the club net schedule. Match its antenna, then set squelch and follow the live caption for all nine turns, one each time a station speaks. Listen only. Catch missed turns on the next pass.',
        points: 10,
        conditions: [
          locatedAt(squelchSetOn('sdr', NET_MHZ, 'Set squelch so the net comes through'), `laptop > ${SIGNALBENCH_OPEN_LABEL}`),
          locatedAt(
            heardAll(
              'sdr',
              net.map((turn) => turn.id),
              'Copy all nine turns of the club net'
            ),
            `laptop > ${SIGNALBENCH_OPEN_LABEL} > Heard earlier`
          ),
          locatedAt(worksheetCorrect('o06-net', 'Identify net control, two stations, the message and how they take turns'), 'Logbook > Worksheets', 'kit:logbook'),
        ],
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
      'say-what-helped': riley('The club net is on. Try the repeater with the dipole still level on the sill. Which way does the repeater antenna point?', Emotion.HAPPY),
      'listen-to-the-net': riley('Level for the beacon, upright for the repeater. Same sill, same dipole. And you got the message.', Emotion.HAPPY),
    },
  },
};
