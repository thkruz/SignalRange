import { Character, Emotion } from '@app/modal/character-enum';
import type { Condition } from '@app/objectives/objective-types';
import type { SurveyWindow } from '@app/payload-checkout/survey';
import { surveyLost, surveyStep } from '@app/payload-checkout/survey-desk';
import type { ScenarioData } from '@app/ScenarioData';
import { vermontGroundStation } from '../nats/ground-stations';
import { tidemark1Satellite } from '../nats/satellites';
import { REED1_MASK_DEG, reed1Satellite } from './satellites';

/**
 * The River Watch, mission 2: "Still Turning" (issue #485)
 *
 * The river desk needs a picture of Alder Narrows (a made-up reach) from before
 * the flood crest. FLIGHT turns REED-1 from the Sun to the ground, which takes
 * about six minutes. The first window opens four minutes into the pass, while the
 * camera is still turning. The player follows the measured angle, lets that window
 * go, and shoots in the second one.
 *
 * The clock: the mission starts at 16:19:00 UTC. The passes rise at 16:21:54 and
 * 18:01:15. The windows are when the reach is in a picture taken straight down;
 * test/campaigns/river-watch.test.ts holds them to the spacecraft's orbit. The next
 * passes do not cross the reach, so the second window is the last one.
 *
 * NICE: T0431 (check system hardware availability, functionality, integrity, and
 * efficiency): check the cover and the measured pointing angle against the limit of
 * two readings in a row before the shutter.
 */

export const ALDER_NARROWS = { latDeg: 51.1, lonDeg: -76.6 };

export const ALDER_NARROWS_WINDOWS: SurveyWindow[] = [
  { opensAtMs: Date.UTC(2027, 4, 28, 16, 25, 45), closesAtMs: Date.UTC(2027, 4, 28, 16, 26, 11) },
  { opensAtMs: Date.UTC(2027, 4, 28, 18, 4, 33), closesAtMs: Date.UTC(2027, 4, 28, 18, 4, 59) },
];

const clip = (text: string, emotion: Emotion) => ({ text, character: Character.CATHERINE_VEGA, emotion, audioUrl: '' });

const step = (name: Parameters<typeof surveyStep>[0], description: string): Condition[] => [
  { type: 'custom', description, params: { evaluator: surveyStep(name) }, mustMaintain: false },
];

const lost: { failWhen: Condition; failMessage: string } = {
  failWhen: { type: 'custom', description: 'No window left', params: { evaluator: surveyLost }, mustMaintain: false },
  failMessage:
    'No window is left that can give the river desk its picture from before the crest. REED-1 needs about six minutes to turn from the Sun to the ground, so it must start in the first pass. In the second pass, open the cover and check two readings before the window, then use the one exposure inside it.',
};

export const riverWatchScenario2Data: ScenarioData = {
  id: 'river-watch-scenario2',
  url: 'river-watch/scenarios/river-watch-scenario2',
  imageUrl: 'river-watch/2/card.png',
  number: 2,
  title: 'Still Turning',
  subtitle: 'Alder Narrows, Before the Crest',
  duration: '15-20 min',
  difficulty: 'beginner',
  missionType: 'Payload Operations',
  description:
    'A flood crest is on its way to Alder Narrows, and the river desk needs a picture from before it arrives. REED-1 crosses the reach twice today.<br><br>The camera faces the Sun and has to turn to the ground first. Use the measured angle to decide when it is ready. You have one exposure in each pass.',
  equipment: ['REED-1 Camera Console', 'Pointing Telemetry', 'River Desk Request'],
  settings: {
    isSync: true,
    groundStations: [vermontGroundStation],
    satellites: [tidemark1Satellite, reed1Satellite],
    isExtraSatellitesVisible: true,
    scenarioStartDate: '2027-05-28',
    scenarioStartWallTime: '16:19:00',
    timeSkip: { leadTimeS: 60, minSkipS: 300, horizonHours: 4 },
    payloadCheckout: {
      groundStationId: 'VT-01',
      maskDeg: REED1_MASK_DEG,
      leadInS: 900,
      hours: 5,
      seed: 486,
      survey: { reach: 'Alder Narrows', at: ALDER_NARROWS, flood: 0.8, windows: ALDER_NARROWS_WINDOWS },
    },
  },
  objectives: [
    {
      id: 'open-the-request',
      nice: ['T0431'],
      title: 'Open the River Desk Request',
      description: 'Select Vermont Ground Station and open the Payload tab. The request shows when REED-1 crosses the reach.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: [],
      conditions: [{ type: 'tab-active', description: 'Payload Tab Open', params: { tab: 'payload' }, mustMaintain: false }],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'start-the-turn',
      nice: ['T0431'],
      title: 'Start the Turn',
      description: 'When REED-1 rises, ask FLIGHT to point it straight down. Telemetry shows when it has the new target.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['open-the-request'],
      conditions: step('nadirSet', 'Telemetry shows the target straight down'),
      conditionLogic: 'AND',
      points: 15,
      ...lost,
    },
    {
      id: 'judge-first-window',
      nice: ['T0431'],
      title: 'Judge the First Window',
      description: 'Follow the measured angle against the 5° limit until the first window closes. Shoot only if the camera is ready.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['start-the-turn'],
      conditions: step('firstWindowOver', 'First window over'),
      conditionLogic: 'AND',
      points: 10,
      ...lost,
    },
    {
      id: 'clear-the-camera',
      nice: ['T0431'],
      title: 'Clear the Camera',
      description: 'In a pass with a window, get the cover OPEN and two readings in a row inside the limit. Then clear the camera to shoot. Between passes you can skip ahead.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['judge-first-window'],
      conditions: step('cleared', 'Camera cleared on cover and angle'),
      conditionLogic: 'AND',
      points: 25,
      ...lost,
    },
    {
      id: 'photograph-the-reach',
      nice: ['T0431'],
      title: 'Photograph Alder Narrows',
      description: 'Capture one picture while a window is open.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['clear-the-camera'],
      conditions: step('shotTaken', 'Exposure inside the window'),
      conditionLogic: 'AND',
      points: 15,
      ...lost,
    },
    {
      id: 'download-the-reach',
      nice: ['T0431'],
      title: 'Bring the River Down',
      description: 'List the images on the spacecraft and download the new one.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['photograph-the-reach'],
      conditions: step('retrieved', 'Picture verified on the ground'),
      conditionLogic: 'AND',
      points: 15,
      failWhen: lost.failWhen,
      failMessage: 'The last pass of the shift is over, and the picture is still on the spacecraft. List the images and download the new one before REED-1 sets.',
    },
    {
      id: 'file-before-crest',
      nice: ['T0431'],
      title: 'File the Picture',
      description: 'Put the picture in the river desk request as the one from before the crest.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['download-the-reach'],
      conditions: step('filed', 'Picture filed as before the crest'),
      conditionLogic: 'AND',
      points: 15,
    },
  ],
  dialogClips: {
    intro: clip(
      `
      <p>REED-1 has its first real customer. There's a flood crest coming down to Alder Narrows, and the river desk wants two pictures of it: one from before the crest and one from after. Today we get the first.</p>
      <p>It rises in about three minutes, and it's facing the Sun right now. FLIGHT has to turn it to the ground, and it doesn't turn fast. It crosses the Narrows twice this afternoon, once on this pass and once on the next. After that the crest is there.</p>
      <p>The request is on the Payload tab in Vermont.</p>
    `,
      Emotion.CONFIDENT
    ),
    objectives: {
      'open-the-request': clip(
        `
        <p>The big number is how far the camera is from looking straight down, measured on the spacecraft. The green band is when the Narrows is under it.</p>
        <p>As soon as we have contact, ask FLIGHT for the turn.</p>
      `,
        Emotion.NEUTRAL
      ),
      'start-the-turn': clip(
        `
        <p>FLIGHT says completed. That means REED-1 has the new target. It doesn't mean it's looking there yet.</p>
        <p>Watch the angle. You get one exposure this pass, so you make the call on the first window.</p>
      `,
        Emotion.NEUTRAL
      ),
      'judge-first-window': clip(
        `
        <p>That window was gone before the camera got there. It happens, and it's why the desk asked for two.</p>
        <p>REED-1 finishes the turn on its own. Skip ahead to the next pass, and have the cover open before the window.</p>
      `,
        Emotion.NEUTRAL
      ),
      'clear-the-camera': clip('<p>Cover open, two good readings. A clearance rests on exactly that. One exposure, inside the green band.</p>', Emotion.CONFIDENT),
      'photograph-the-reach': clip('<p>Right over it. Now list the images and get it down before the pass ends.</p>', Emotion.HAPPY),
      'download-the-reach': clip('<p>Look at that. You can see the brown water backing up above the Narrows. Send it to the desk.</p>', Emotion.EXCITED),
      'file-before-crest': clip(
        `
        <p>The desk has it. One picture from before the crest, and we can tell them exactly where the camera was looking when it was taken.</p>
        <p>A completed command only gave REED-1 its target. In that first window it was still turning, and a picture then would have missed the river. And if the angle ever reads unknown, that isn't a yes either.</p>
      `,
        Emotion.HAPPY
      ),
    },
  },
};
