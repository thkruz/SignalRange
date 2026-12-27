import { connectionSeated, driverInstalled, eventHappened, faultCleared, heard, heardNow, radioSetting, signalVisible, worksheetCorrect } from '@app/ham/ham-conditions';
import { Emotion } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_NAME, SIGNALBENCH_OPEN_LABEL } from '@app/sdr/app/signalbench';
import { briefObjective, chain, locatedAt, quiz, riley, techSettings } from './s01-04-helpers';
import { S01_SCENE, s01Station } from './s01-station';

/**
 * C3 Technician Scenario 1 - "The First Signal" (receive-only)
 *
 * Fixtures (see s01-station.ts and the S1 mission brief):
 * - USB SDR -> SMA adapter -> 3 m RG-58 -> simple vertical, laptop on USB.
 * - The SMA plug at the SDR is only finger-loose (fault `loose-sma`, about 12 dB of extra loss). It
 *   can only be seated with the SDR powered down; it has no switch, so that means pulling its USB plug.
 *   The USB cable starts unplugged.
 * - The SDR boots on 146.200 MHz, 25 kHz filter, squelch 10, volume 5.
 * - Received by the simulated RTL-SDR (S01_SCENE). Training transmission: 146.550 MHz FM, measured 6.3 dB SNR with the plug loose
 *   and 18.1 dB seated (15 kHz filter, 29.7 dB gain). Squelch 10 (20 dB above the noise) stays closed on it either way, which is
 *   the "audio path" lesson.
 * - Filter lesson: the training signal is the reference FM voice transmission (5 kHz peak deviation, 3 kHz
 *   audio, Carson occupied bandwidth about 16 kHz). The 12.5, 15 and 25 kHz presets pass it cleanly; the
 *   500 Hz, 2.4 kHz and 6 kHz presets clip its deviation (filter-too-narrow) and the voice garbles.
 *
 * Evidence: rx:sdr:filter-too-narrow is a transition event logged by the receive loop the
 * first time that impairment appears on the training signal. The audio-path row is order-free: hearing
 * the signal needs the squelch open, however early the player lowered it (issue 131).
 */
const NARROW = 'rx:sdr:filter-too-narrow';

export const hamTechS01Data: ScenarioData = {
  id: 'ham-tech-s01',
  url: 'ham-sdr/scenarios/ham-tech-s01',
  imageUrl: 'home-sdr/cards/s01.webp',
  number: 1,
  title: 'The First Signal',
  subtitle: 'Trace a receive chain and hear your first signal',
  duration: '20-25 min',
  difficulty: 'beginner',
  missionType: 'Station Session',
  description:
    '<p>Riley has put a USB receiver, a laptop and a short antenna cable on the bench. Follow the signal from the antenna to the laptop, fix what is loose, then tune in a fictional club training transmission and write down its message.</p><p>This session is receive-only. Nothing here lets you transmit.</p>',
  equipment: ['USB SDR receiver', 'Laptop', 'Short coax jumper and SMA adapter', 'Simple vertical antenna'],
  settings: {
    ...techSettings(1, {
      ...s01Station,
      driverRequired: { receiver: 'sdr', legacyWorksheet: 's01-trace' },
      cards: [
        ...s01Station.cards,
        {
          id: 's01-usb',
          title: 'If the computer does not see the receiver',
          body: `1. Plug directly into another USB port. Skip the hub.
2. Try a data cable. A charging cable can supply power without carrying data.
3. Close other programs that may have the receiver open.
4. Check the device list. A driver tells the computer how to talk to the receiver. Match the device before you install anything.
Windows: Check Device Manager. Use the driver tool from the maker's setup page.
macOS: Check USB in System Information. Approve the accessory if asked.
Linux: Check the USB device list and your account's device permissions.`,
        },
      ],
      hints: {
        ...s01Station.hints,
        'install-receiver-driver': ['Open the laptop. Compare the device list with what you just plugged in.', 'Choose the unknown USB device. The keyboard already works.'],
      },
    }),
    hamSimulatedRadio: { seed: 101, scene: S01_SCENE },
  },
  objectives: [
    briefObjective('Open the mission brief. It shows the bench layout and the training signal card.'),
    ...chain('review-mission-brief', [
      {
        id: 'trace-receive-path',
        nice: ['T1566', 'K0787'],
        title: 'Trace the Receive Path',
        description: 'Match each part of the bench to its job, then plug the receiver into the laptop so the whole chain from antenna to laptop is connected.',
        points: 10,
        conditions: [
          locatedAt(worksheetCorrect('s01-trace', 'Receive path matched'), 'Logbook > Worksheets, or click each part on the bench', 'kit:logbook'),
          connectionSeated('sdr.usb~laptop.usb1', 'Receiver connected to the laptop'),
          quiz('S01-Q1'),
          quiz('S01-Q2'),
        ],
      },
      {
        id: 'install-receiver-driver',
        title: 'Identify the Receiver',
        nice: ['T1567'],
        description: 'The laptop sees a USB device but has no driver for it. Open Reference cards beside the Logbook, then open the laptop and install the receiver driver.',
        points: 5,
        conditions: [locatedAt(driverInstalled('sdr', 'USB SDR receiver recognized'), 'Laptop > USB devices')],
      },
      {
        id: 'inspect-antenna-plug',
        nice: ['T0431', 'T1589', 'S0595'],
        title: 'Inspect the Antenna Plug',
        description: 'Inspect the antenna plug at the receiver. Unplug the receiver from the laptop to power it down, tighten the connector fully, then plug it back in.',
        points: 10,
        conditions: [
          eventHappened('inspect:sdr-sma', {}, 'Plug inspected'),
          eventHappened('seat:sdr-sma', { afterEvent: 'inspect:sdr-sma' }, 'Plug seated after inspection'),
          faultCleared('loose-sma', 'Loose connector corrected'),
          // Seating is refused while the receiver has USB power, so the plug-in must follow the seat
          eventHappened('connect:sdr.usb~laptop.usb1', { afterEvent: 'seat:sdr-sma' }, 'Receiver plugged back in'),
        ],
      },
      {
        id: 'find-training-signal',
        nice: ['T1567', 'K0925'],
        title: 'Find the Training Signal',
        description: 'Tune to 146.550 MHz in FM and pick the 15 kHz filter. The signal should show up in the waterfall.',
        points: 10,
        conditions: [
          locatedAt(signalVisible('training', 'sdr', 10, 'Training signal in the waterfall'), `laptop > ${SIGNALBENCH_OPEN_LABEL}`),
          radioSetting('sdr', (s) => Math.abs(s.vfoMHz - 146.55) < 0.002 && s.mode === 'FM' && s.filterHz === 15000, '146.550 MHz, FM, 15 kHz filter'),
        ],
      },
      {
        id: 'open-audio-path',
        nice: ['T0237', 'T1567', 'K0925'],
        title: 'Open the Audio Path',
        description: 'You can see the signal but hear nothing. Turn the volume up first and watch what happens, then work out which control is holding the audio back and open it.',
        points: 15,
        conditions: [
          locatedAt(heard('training', 0.5, { deviceId: 'sdr' }, 'Audio reaches the speaker'), `${SIGNALBENCH_NAME}: volume, squelch, filter`),
          quiz('S01-Q3'),
          quiz('S01-Q4'),
          quiz('S01-A1'),
        ],
      },
      {
        id: 'compare-filter-settings',
        nice: ['T1567', 'K0773'],
        title: 'Compare the Filter Settings',
        description:
          'Select a filter narrower than the signal and listen to the distortion. Then restore a filter that suits an FM voice signal and confirm the audio is clear again.',
        points: 15,
        conditions: [
          eventHappened(NARROW, {}, 'Too-narrow filter heard'),
          // Live reception now, not the best transcript so far: a 100 percent transcript from before the narrow
          // filter must not count as "clear again"
          heardNow('training', 0.8, { deviceId: 'sdr', afterEvent: NARROW }, 'Clear audio after the filter change'),
          radioSetting('sdr', (s) => s.filterHz >= 12000 && s.filterHz <= 30000, 'Filter suited to FM voice'),
          quiz('S01-Q5'),
          quiz('S01-Q6'),
          quiz('S01-A2'),
        ],
      },
      {
        id: 'recover-message',
        nice: ['K0925'],
        title: 'Recover the Message',
        description: 'Hold a stable, clear reception and select the message the training transmission actually sent.',
        points: 20,
        conditions: [
          locatedAt(heard('training', 0.8, { deviceId: 'sdr' }, 'Stable, intelligible reception'), `${SIGNALBENCH_NAME} > heard list`),
          locatedAt(worksheetCorrect('s01-message', 'Message recorded'), 'Logbook > Worksheets', 'kit:logbook'),
          quiz('S01-Q7'),
          quiz('S01-Q8'),
        ],
      },
    ]),
  ],
  dialogClips: {
    intro: riley("I've put the receiver and cables on the bench. Let's follow the signal from the antenna to the laptop before we turn anything on.", Emotion.HAPPY),
    objectives: {
      'review-mission-brief': riley("Good, you've seen the bench. Next, match each part to its job, because you can't fix a path you haven't traced.", Emotion.NEUTRAL),
      'trace-receive-path': riley('The receiver has power, but the laptop still needs a driver. Check the new device before you install one.', Emotion.CONFIDENT),
      'install-receiver-driver': riley('Now the laptop knows the receiver by name. Look closely at the antenna plug. Is it tight?', Emotion.CONFIDENT),
      'inspect-antenna-plug': riley(
        "It's seated properly, and the receiver was off while you did it. Fun fact: a loose connector can cost more signal than a long cable run. Now go find the training signal.",
        Emotion.HAPPY
      ),
      'find-training-signal': riley("There it is on the waterfall! A signal you can see isn't always one you can hear, though, so let's find out why it's quiet.", Emotion.EXCITED),
      'open-audio-path': riley(
        "Volume only makes sound louder once it exists. The squelch is the gate in front of it, so you opened the right control. Next we'll see what the filter does.",
        Emotion.CONFIDENT
      ),
      'compare-filter-settings': riley(
        "Too narrow and the voice gets clipped, wide enough and it sounds natural. You've heard the difference yourself, so you won't be guessing later.",
        Emotion.CONFIDENT
      ),
      'recover-message': riley(
        'You followed the signal through every connection, and now you can hear the message. Keep that approach when the station gets bigger.',
        Emotion.HAPPY
      ),
    },
  },
};
