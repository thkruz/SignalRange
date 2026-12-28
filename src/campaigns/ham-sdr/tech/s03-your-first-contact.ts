import {
  contactComplete,
  contactItems,
  DIAL_DWELL_S,
  eventHappened,
  faultCleared,
  heard,
  keyReleased,
  listenedBeforeFirstCall,
  monitoredChannelClear,
  radioSetting,
  worksheetCorrect,
} from '@app/ham/ham-conditions';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { briefObjective, chain, quiz, riley, techSettings } from './s01-04-helpers';
import { extendedStation, S03_CHANNEL_MHZ, S03_CHAT_A, S03_CHAT_B, s03Station } from './s03-station';

/**
 * C3 Technician Scenario 3 - "Your First Contact"
 *
 * Fixtures (see s03-station.ts and the S3 mission brief):
 * - 5 W dual-band handheld, supplied rubber-duck antenna, license technician (K0XQW).
 * - The battery pack starts unseated (fault ht-battery); the radio boots on 146.520 MHz at 5 W.
 * - Contact channel 146.550 MHz FM simplex with W0SRC "Sam" (replies 3 s after a decoded call).
 * - Two operators (N0DLE, W0PAT) hold a scripted conversation on the channel for 35 s after the player tunes
 *   to it. A call during it is a collision (note 'channel-busy', no reply, never a contact).
 * - The HT mic gain starts at 9. Sam flags distorted audio; setting the gain to 4-6 earns 'mic-adjusted'.
 *
 * Evidence: monitoredChannel counts simulated seconds with a powered radio on the channel (paused
 * quizzes do not advance it). listenedBeforeFirstCall is true once the first call has gone out
 * after at least 10 s of monitoring. contactItems and contactComplete read the contact record.
 */
const CH = S03_CHANNEL_MHZ;
const onChannel = (s: { vfoMHz: number; mode: string; offset: string }): boolean => Math.abs(s.vfoMHz - CH) < 0.002 && s.mode === 'FM' && s.offset === 'simplex';

export const contactPractice: ScenarioData = {
  id: 'ham-tech-contact',
  url: 'ham-sdr/scenarios/ham-tech-contact',
  optionalPractice: true,
  followUpFor: 'ham-tech-s03',
  prerequisiteScenarioIds: ['ham-tech-s03'],
  imageUrl: 'home-sdr/cards/s03.webp',
  number: 18,
  title: 'Practice a Longer Contact',
  subtitle: 'Check the station, listen first, then make a simple contact',
  duration: '25-35 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>Practice a longer exchange with Sam and correct distorted microphone audio. Riley has handed you a 5 W handheld. Confirm your privileges, check the battery and antenna, listen to the channel and then work a fictional club operator on simplex.</p><p>The call signs in this session are fictional training stations. Completing the session earns an in-game badge, not a license.</p>',
  equipment: ['5 W dual-band handheld', 'Battery pack', 'Supplied rubber-duck antenna', 'Privilege and contact reference cards'],
  settings: {
    ...techSettings(3, extendedStation),
    missionBriefUrl: 'https://docs.signalrange.space/campaign-3/followup-contact?content-only=true&dark=true',
  },
  objectives: [
    briefObjective('Open the mission brief. It explains the words you will meet. The privilege chart and the contact script are on the reference cards at the bench.'),
    ...chain('review-mission-brief', [
      {
        id: 'confirm-station-privileges',
        nice: ['K0645'],
        title: 'Confirm the Station Privileges',
        description: 'Check the privilege card and answer the worksheet: where you may transmit, how much power to use, and when to give your call sign.',
        points: 10,
        conditions: [worksheetCorrect('s03-privileges', 'Privileges confirmed'), quiz('S03-Q1'), quiz('S03-Q2')],
      },
      {
        id: 'check-power-connection',
        nice: ['T0431', 'T1589', 'S0595'],
        title: 'Check the Power Connection',
        description: 'Inspect the handheld and its antenna. Reseat the battery pack so the radio has power, then confirm the antenna is attached.',
        points: 10,
        conditions: [
          eventHappened('inspect:ht', {}, 'Handheld inspected'),
          eventHappened('inspect:ht-ant', {}, 'Antenna inspected'),
          faultCleared('ht-battery', 'Battery pack seated'),
        ],
      },
      {
        id: 'review-antenna-clearance',
        nice: ['K0645'],
        title: 'Review the Antenna Clearance',
        description: 'Answer the exposure worksheet about how to hold the radio and which choice lowers your exposure.',
        points: 10,
        conditions: [worksheetCorrect('s03-exposure', 'Exposure worksheet complete'), quiz('S03-Q3'), quiz('S03-Q4'), quiz('S03-A1')],
      },
      {
        id: 'listen-before-calling',
        nice: ['T1567', 'K0645', 'K0925'],
        title: 'Listen Before Calling',
        description:
          'Tune to 146.550 MHz FM simplex and choose a low transmit power. Listen. If two operators are talking, wait until they are done, then keep listening for 10 more seconds with the channel clear before you call.',
        points: 15,
        conditions: [
          radioSetting('ht', (s) => onChannel(s) && s.txPowerW <= 2.5, '146.550 MHz FM simplex, low power', undefined, DIAL_DWELL_S),
          heard(S03_CHAT_A, 0.3, { deviceId: 'ht' }, 'You heard the ongoing conversation'),
          heard(S03_CHAT_B, 0.3, { deviceId: 'ht' }, 'You heard both operators'),
          monitoredChannelClear(CH, 10, 'Channel clear for 10 seconds'),
        ],
      },
      {
        id: 'make-first-call',
        nice: ['K0645', 'K0925'],
        title: 'Make the First Call',
        description:
          'Once the channel is clear, key the radio (press its talk button), call W0SRC with your call sign, and release the key. Then listen for the answer. A call over another conversation is a collision and nobody will answer.',
        points: 15,
        conditions: [listenedBeforeFirstCall(10, 'Called on a clear channel after listening first'), heard('sam', 0.5, { deviceId: 'ht' }, 'W0SRC answers your call')],
      },
      {
        id: 'exchange-signal-report',
        nice: ['T1567', 'S0610'],
        title: 'Exchange a Signal Report',
        description:
          'Send your name, your location and a signal report (how well you hear them) one at a time, releasing the key between transmissions. Wait for Sam to answer each one. If Sam says your audio is distorted, lower the microphone gain to between 4 and 6 and send again until he says it is clean.',
        points: 15,
        conditions: [
          contactItems('sam', ['name', 'location', 'report', 'mic-adjusted'], 'Name, location and report exchanged, audio clean'),
          keyReleased('Key released'),
          quiz('S03-Q5'),
          quiz('S03-Q6'),
          quiz('S03-A2'),
        ],
      },
      {
        id: 'close-the-contact',
        nice: ['K0645'],
        title: 'Close the Contact',
        description: 'Finish with your call sign and release the key. The contact only counts when you identify at the end.',
        points: 25,
        conditions: [contactComplete('sam', { identified: true }, 'Contact closed with your call sign'), keyReleased('Key released'), quiz('S03-Q7'), quiz('S03-Q8')],
      },
    ]),
  ],
  dialogClips: {
    intro: riley('Let’s try a longer exchange with Sam. Check the privilege and exposure worksheets, then listen for his report on your microphone.', Emotion.HAPPY),
    objectives: {
      'review-mission-brief': riley(
        "Good. Before anything gets keyed, let's confirm what your license lets you do, because the radio will transmit wherever you tell it to.",
        Emotion.NEUTRAL
      ),
      'confirm-station-privileges': riley(
        "That's your starting point: the whole two meter band, the minimum power you need, and your call sign at the end. Now let's see if this radio even has power.",
        Emotion.CONFIDENT
      ),
      'check-power-connection': riley(
        "The battery wasn't clicked in, so the radio never had a chance. Fun fact: a loose battery is one of the most common reasons a handheld looks dead.",
        Emotion.HAPPY
      ),
      'review-antenna-clearance': riley(
        "Antenna away from your head and the power as low as you can get away with. That's a good habit to start with. Now we'll listen before we talk.",
        Emotion.CONFIDENT
      ),
      'listen-before-calling': riley(
        "They finished, and then you gave the channel ten quiet seconds. Now it's fine to call. Skipping this step is how new operators talk over a conversation.",
        Emotion.CONFIDENT
      ),
      'make-first-call': riley(
        'W0SRC heard you and answered. A call only counts when the other station decodes it, so that reply is the proof. Now give Sam your details.',
        Emotion.EXCITED
      ),
      'exchange-signal-report': riley(
        'Name, location and a report, one transmission at a time. Your audio was too hot at first, and backing off the mic is what made it clean. Letting go of the key between them leaves room for Sam to answer.',
        Emotion.HAPPY
      ),
      'close-the-contact': riley('They heard you clearly, and you left room for the reply. That completes the longer exchange.', Emotion.HAPPY),
    },
  },
};

// Keep objective IDs for returning operators. The full exchange and all ten pool items remain in practice.
export const hamTechS03Data: ScenarioData = {
  id: 'ham-tech-s03',
  url: 'ham-sdr/scenarios/ham-tech-s03',
  imageUrl: contactPractice.imageUrl,
  number: 3,
  title: 'Your First Contact',
  subtitle: 'Listen for a gap, exchange one report and log the contact',
  // Design target pending a first-time player timing pass before release.
  duration: '10-15 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>Riley supervises your first simulated contact. Your training license is Technician and your call sign is K0XQW. Check the handheld, listen on 146.550 MHz FM simplex and exchange one signal report with Sam. Identify, release the key and log the contact.</p><p>The call signs and license are for this simulation only.</p>',
  equipment: contactPractice.equipment,
  settings: techSettings(3, s03Station),
  objectives: [
    ...contactPractice.objectives.map((objective) => {
      switch (objective.id) {
        case 'confirm-station-privileges':
          return {
            ...objective,
            description: 'Use the privilege card to confirm the channel and power choice in the Logbook.',
            conditions: [worksheetCorrect('s03-privileges', 'Privileges and power confirmed')],
          };
        case 'review-antenna-clearance':
          return {
            ...objective,
            description: 'Choose how to hold the antenna in the Logbook before keying.',
            conditions: [worksheetCorrect('s03-exposure', 'Antenna clearance checked')],
          };
        case 'listen-before-calling':
          return { ...objective, description: 'Check the 146.550 MHz FM simplex preset and low power. Listen to both operators, then wait for ten quiet seconds.' };
        case 'exchange-signal-report':
          return {
            ...objective,
            description:
              'Choose Reply, send a signal report, release the key and listen for Sam. “Five by nine” is a report: the first number is how well you understand him, from 1 to 5. The second is how strong he is, from 1 to 9.',
            conditions: [contactItems('sam', ['report'], 'Signal report exchanged'), keyReleased('Key released')],
          };
        case 'close-the-contact':
          return {
            ...objective,
            points: 15,
            conditions: [contactComplete('sam', { items: ['report'], identified: true }, 'Identified at the end of the exchange'), keyReleased('Key released')],
          };
        default:
          return objective;
      }
    }),
    ...chain('close-the-contact', [
      {
        id: 'log-contact',
        title: 'Log the Contact',
        description: 'Record Sam’s call sign, the channel and your exchange in the Logbook.',
        points: 10,
        nice: ['T1567'],
        conditions: [worksheetCorrect('s03-log', 'Contact logged')],
      },
    ]),
  ],
  dialogClips: {
    intro: riley(
      'You listened to the club net. Now I’ll supervise your first call. In this simulation you have a Technician license and your call sign is Kilo Zero X-ray Quebec Whiskey.',
      Emotion.HAPPY
    ),
    objectives: {
      'listen-before-calling': riley('Ten quiet seconds. Call Sam now, then let go of the key and listen.', Emotion.CONFIDENT),
      'make-first-call': riley('Sam answered, so your call got through. Give him time to finish before you key again.'),
      'close-the-contact': riley('You signed off and released the key. Put the contact in your logbook.'),
      'log-contact': riley('You started by copying the club net. Now you have a contact of your own in the log. Nicely done.', Emotion.HAPPY),
    },
  },
};
