import { audioReported, bearingFound, contactComplete, eventHappened, faultCleared, measured, measuredContrast, worksheetCorrect } from '@app/ham/ham-conditions';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { briefObjective, chain, quiz, riley, techSettings } from './s01-04-helpers';
import { audioPracticeStation, S08_FAULT_ID, S08_FEEDBACK_FAULT_ID, S08_SOURCE_BEARING_DEG, s08Station } from './s08-station';

/**
 * C3 Technician Scenario 8 - "Noise in the Shack" (isolating a noise source)
 *
 * Fixtures (see s08-station.ts and the S8 mission brief):
 * - SDR on 146.550 MHz FM, 15 kHz filter, on a direction-finding Yagi; the noise rise is read with the player's own recordings.
 * - The suspect supply adds about 23 dB of noise with the Yagi at its starting heading and about 30 dB when pointed at it (55 degrees).
 *   A reflection lobe appears about 110 degrees away, 8 dB weaker. Powered off, or replaced by the spare, the rise is 0 dB.
 * - Every comparison holds frequency, bandwidth, gain and mode (and heading) unchanged between the two readings.
 * - The mobile radio runs 15 W at a clean mic gain of 5, but its feed line has no choke (rf-feedback above 8 W). Riley's voice-test reports separate that from mic overdrive (gain above 7 at any power).
 */
const SAME = ['vfoMHz', 'filterHz', 'rfGainDb', 'mode', 'azDeg'];
const SUSPECT = 'on:suspect-supply';
const CHARGER = 'on:laptop-charger';
const SPARE_INSTALLED = 'install:spare-supply';

export const hamTechS08Data: ScenarioData = {
  id: 'ham-tech-s08',
  url: 'ham-sdr/scenarios/ham-tech-s08',
  imageUrl: 'home-sdr/cards/s08.webp',
  number: 8,
  title: 'Noise in the Shack',
  subtitle: 'Measure your own equipment before you blame the neighbors',
  duration: '20-25 min',
  difficulty: 'intermediate',
  missionType: 'Station Session',
  description:
    '<p>The receive noise jumps whenever you sit down at the desk. Record the pattern, switch things off one at a time, find the direction the noise comes from, swap in a clean supply and interpret Riley’s two reports. This session is receive only.</p>',
  equipment: ['USB SDR and laptop', 'Direction-finding Yagi', 'Switching supply and laptop charger', 'Spare supply', 'Mobile radio on a 13.8 V supply'],
  prerequisiteScenarioIds: ['ham-tech-s02'],
  isDisabled: false,
  settings: techSettings(8, s08Station),
  objectives: [
    briefObjective('Open the mission brief. It covers comparing noise readings under the same settings and finding a noise source with a directional antenna.'),
    ...chain('review-mission-brief', [
      {
        id: 'record-pattern',
        nice: ['T1611'],
        title: 'Record the Noise Pattern',
        description:
          'With the plug-in supply and the laptop charger both on, leave the tuning, gain and bandwidth alone and record the receiver noise. Every later reading is compared with this one.',
        points: 10,
        conditions: [measured({ instrument: 'receiver', quantity: 'noise-rise', min: 10, current: false }, 'Baseline noise recorded'), quiz('S08-Q1'), quiz('S08-Q2')],
      },
      {
        id: 'battery-baseline',
        nice: ['T0237', 'T1506'],
        title: 'Try the Battery Baseline',
        description: 'Power off the suspect supply and the laptop charger, then record again with the same settings. Compare the two readings.',
        points: 15,
        conditions: [
          measuredContrast(
            { quantity: 'noise-rise', better: { [SUSPECT]: false, [CHARGER]: false }, worse: { [SUSPECT]: true, [CHARGER]: true }, same: SAME, minDelta: 8, improvesBy: 'lower' },
            'Noise drops with the suspect supply and the charger off'
          ),
        ],
      },
      {
        id: 'isolate-source',
        nice: ['T0237', 'S0672'],
        title: 'Isolate the Source',
        description: 'Turn things back on one at a time and record after each. Find which one brings the noise back.',
        points: 20,
        conditions: [
          measuredContrast(
            { quantity: 'noise-rise', better: { [SUSPECT]: false, [CHARGER]: true }, worse: { [SUSPECT]: true, [CHARGER]: true }, same: SAME, minDelta: 8, improvesBy: 'lower' },
            'The charger alone is quiet'
          ),
          measuredContrast(
            { quantity: 'noise-rise', better: { [SUSPECT]: true, [CHARGER]: false }, worse: { [SUSPECT]: false, [CHARGER]: false }, same: SAME, minDelta: 8 },
            'The noise returns with the suspect supply alone'
          ),
          quiz('S08-Q3'),
          quiz('S08-Q4'),
          quiz('S08-A1'),
        ],
      },
      {
        id: 'locate-direction',
        nice: ['K0925', 'S0842'],
        title: 'Locate the Strongest Direction',
        description: 'Power the suspect supply back on. Turn the Yagi in steps and record the noise at four or more headings. Then explain the weaker second peak.',
        points: 20,
        conditions: [
          bearingFound(S08_SOURCE_BEARING_DEG, 25, { minReadings: 4, require: { [SUSPECT]: true } }, 'Strongest reading points at the supply'),
          worksheetCorrect('s08-reflection', 'Reflections explained'),
        ],
      },
      {
        id: 'substitute-supply',
        nice: ['T1589'],
        title: 'Substitute the Noisy Supply',
        description: 'Record a noisy reading, swap in the spare supply and record again with the same settings and heading. The noise should drop without any change to the gain.',
        points: 15,
        conditions: [
          eventHappened(SPARE_INSTALLED, {}, 'Spare supply installed'),
          faultCleared(S08_FAULT_ID, 'Noisy supply replaced'),
          measured({ instrument: 'receiver', quantity: 'noise-rise', max: 3, afterEvent: SPARE_INSTALLED, current: false }, 'Noise stays near the floor with the spare'),
          measuredContrast(
            { quantity: 'noise-rise', better: {}, worse: { [SUSPECT]: true }, same: SAME, minDelta: 8, improvesBy: 'lower', betterAfterEvent: SPARE_INSTALLED },
            'Noise dropped at the same settings and heading'
          ),
          quiz('S08-Q5'),
          quiz('S08-Q6'),
          quiz('S08-A2'),
        ],
      },
      {
        id: 'compare-audio',
        nice: ['T0237', 'S0889'],
        title: 'Compare Two Audio Problems',
        description: 'Read Riley’s two reports in the Logbook. Match each symptom to its cause and choose a remedy. Leave the transmitter off.',
        points: 15,
        conditions: [worksheetCorrect('s08-audio-cause', 'Symptoms matched to causes and remedy')],
      },
      {
        id: 'name-the-symptom',
        nice: ['K0761'],
        title: 'Name the Symptom',
        description: 'Decide which problem causes distorted transmit audio and which one raises the receive noise.',
        points: 5,
        conditions: [worksheetCorrect('s08-symptoms', 'Symptom matched to cause'), quiz('S08-Q7'), quiz('S08-Q8')],
      },
    ]),
  ],
  dialogClips: {
    intro: riley("I thought this was coming from the neighbor's lights. Let's check our own equipment before we ask anyone else to change theirs.", Emotion.NEUTRAL),
    objectives: {
      'review-mission-brief': riley('Good. The brief shows the method: record first, change one thing, then record again with the same settings.', Emotion.NEUTRAL),
      'record-pattern': riley("That's our baseline. Now every change we make has something to be compared against.", Emotion.CONFIDENT),
      'battery-baseline': riley("The noise dropped when those two were off, so it's coming from our desk. Let's work out which one.", Emotion.SURPRISED),
      'isolate-source': riley("The charger is quiet and the supply brings the noise back. We've got the culprit, and nobody had to go next door.", Emotion.CONFIDENT),
      'locate-direction': riley('The strongest reading points straight at the shelf. The weaker peak is a reflection, so we trust the strong one.', Emotion.NEUTRAL),
      'substitute-supply': riley('Same settings and the noise is gone, so the fix worked without turning anything up.', Emotion.HAPPY),
      'compare-audio': riley(
        'In those earlier tests, distortion followed the microphone gain. The hum only came with high power. Now compare that with the noise you measured at the desk.',
        Emotion.NEUTRAL
      ),
      'name-the-symptom': riley('You found the noisy supply without touching the transmit key. The receiver is quiet. Now we can listen for a gap and call Sam.', Emotion.HAPPY),
    },
  },
};

export const audioPractice: ScenarioData = {
  ...hamTechS08Data,
  id: 'ham-tech-audio',
  url: 'ham-sdr/scenarios/ham-tech-audio',
  title: 'Check the Outgoing Audio',
  subtitle: 'Separate microphone overload from RF feedback',
  description: 'Use the mobile radio on the noise bench. Compare two test tones, fit the choke and check the repair with Riley.',
  duration: '10 min',
  number: 19,
  optionalPractice: true,
  followUpFor: 'ham-tech-s07',
  prerequisiteScenarioIds: ['ham-tech-s07'],
  settings: {
    ...techSettings(8, audioPracticeStation),
    missionBriefUrl: 'https://docs.signalrange.space/campaign-3/followup-audio?content-only=true&dark=true',
  },
  objectives: [
    briefObjective('Read the outgoing audio exercise in the brief.'),
    ...chain('review-mission-brief', [
      {
        id: 'compare-audio',
        nice: ['T0237', 'S0889'],
        title: 'Compare Two Audio Problems',
        description:
          'Choose Test tone on the mic card and send it to Riley twice. First at 15 W with the mic gain at 5, then at 5 W with the mic gain turned up to 9. Read her two reports: one problem follows the power, the other follows the gain. Then answer the worksheet. A ferrite choke, one of the remedies listed there, is a magnetic sleeve on a cable that keeps stray radio energy from traveling along it.',
        points: 40,
        conditions: [
          audioReported('feedback', 'Riley hears hum and squeal at high power with normal gain'),
          audioReported('overdrive', 'Riley hears distortion at low power with high gain'),
          worksheetCorrect('s08-audio-cause', 'Symptoms matched to causes and remedy'),
        ],
      },
      {
        id: 'check-audio',
        nice: ['T1589', 'T1092'],
        title: 'Check the Outgoing Audio',
        description:
          'Set the radio back to 15 W with the mic gain at 5 and call Riley on 146.550. Apply the remedy the evidence supports, send again at the same power until she says the audio is clean, then finish with your call sign.',
        points: 60,
        conditions: [
          faultCleared(S08_FEEDBACK_FAULT_ID, 'Feed line with a choke fitted'),
          contactComplete('riley', { items: ['feedback-cleared'], identified: true }, 'Riley confirms clean audio at full power'),
        ],
      },
    ]),
  ],
  dialogClips: {
    objectives: {
      'compare-audio': riley('Now put the gain back at five. Call me at full power so we can check the feed line.'),
      'check-audio': riley('Clean at full power. That hum came from the high power, not the gain, so the choke on the feed line was the right fix.', Emotion.HAPPY),
    },
  },
};
