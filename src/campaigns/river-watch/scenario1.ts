import { Character, Emotion } from '@app/modal/character-enum';
import { checkoutStep } from '@app/payload-checkout/checkout-desk';
import type { ScenarioData } from '@app/ScenarioData';
import { vermontGroundStation } from '../nats/ground-stations';
import { tidemark1Satellite } from '../nats/satellites';
import { REED1_MASK_DEG, reed1Satellite } from './satellites';

/**
 * The River Watch, mission 1: "The Black Frame" (issue #485)
 *
 * REED-1's first camera checkout. The 02:16 pass ended with one black picture on
 * the ground. The player shows from telemetry that the cover was closed, files
 * the picture as a dark reference, then opens the cover on the next pass and
 * brings down a picture of the test target.
 *
 * The clock: the session begins at 02:25:20 UTC, inside the 02:16:32 to 02:26:03
 * pass, and the shift before takes the black picture for real. The mission starts
 * at 02:27:00. The next passes rise at 03:55:24, 05:35, 07:14 and 08:53, so a
 * missed pass costs time and not the mission.
 *
 * NICE: T0431 (check system hardware availability, functionality, integrity, and
 * efficiency): match CLOSED and OPEN readings to the two verified pictures and
 * approve only the working camera's picture.
 */

const clip = (text: string, emotion: Emotion) => ({ text, character: Character.CATHERINE_VEGA, emotion, audioUrl: '' });

export const riverWatchScenario1Data: ScenarioData = {
  id: 'river-watch-scenario1',
  url: 'river-watch/scenarios/river-watch-scenario1',
  imageUrl: 'river-watch/1/card.png',
  number: 1,
  title: 'The Black Frame',
  subtitle: 'REED-1 Camera Checkout',
  duration: '15-20 min',
  difficulty: 'beginner',
  missionType: 'Payload Operations',
  description:
    'REED-1 is a small NATS satellite that will photograph rivers. Its first checkout picture has arrived in Vermont, and it is black.<br><br>Find out what the black picture proves. Then use the next pass to show that the camera works. For this checkout the camera looks at a lit test target inside the spacecraft, so it works at night.',
  equipment: ['REED-1 Camera Console', 'Cover Telemetry', 'Picture Files'],
  settings: {
    isSync: true,
    groundStations: [vermontGroundStation],
    satellites: [tidemark1Satellite, reed1Satellite],
    isExtraSatellitesVisible: true,
    scenarioStartDate: '2026-12-21',
    scenarioStartWallTime: '02:27:00',
    timeSkip: { leadTimeS: 60, minSkipS: 300, horizonHours: 4 },
    payloadCheckout: { groundStationId: 'VT-01', maskDeg: REED1_MASK_DEG, leadInS: 100, hours: 8, seed: 485 },
  },
  objectives: [
    {
      id: 'take-the-console',
      nice: ['T0431'],
      title: 'Take Over the Camera Console',
      description: 'Select Vermont Ground Station and open the Payload tab.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: [],
      conditions: [{ type: 'tab-active', description: 'Payload Tab Open', params: { tab: 'payload' }, mustMaintain: false }],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'explain-black-picture',
      nice: ['T0431'],
      title: 'Explain the Black Picture',
      description: 'Compare the capture time with the cover telemetry. In the shift log, cite the reading that explains the picture and file the label it supports.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['take-the-console'],
      conditions: [{ type: 'custom', description: 'Black picture filed with the right label', params: { evaluator: checkoutStep('darkReferenceFiled') }, mustMaintain: false }],
      conditionLogic: 'AND',
      points: 30,
    },
    {
      id: 'open-the-cover',
      nice: ['T0431'],
      title: 'Open the Camera Cover',
      description: 'Commands need a live pass. Skip ahead to the next one, open the cover, and wait until telemetry reads OPEN.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['explain-black-picture'],
      conditions: [{ type: 'custom', description: 'Telemetry reads OPEN', params: { evaluator: checkoutStep('coverOpenConfirmed') }, mustMaintain: false }],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'take-second-picture',
      nice: ['T0431'],
      title: 'Take a Second Picture',
      description: 'Capture one picture with the cover open. The command is finished when its state is completed and its answer names an image.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['open-the-cover'],
      conditions: [{ type: 'custom', description: 'Capture completed with the cover open', params: { evaluator: checkoutStep('secondCaptureCompleted') }, mustMaintain: false }],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'bring-picture-down',
      nice: ['T0431'],
      title: 'Bring the Picture Down',
      description: 'List the images on the spacecraft, then download the new one before the pass ends.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['take-second-picture'],
      conditions: [{ type: 'custom', description: 'New picture verified on the ground', params: { evaluator: checkoutStep('patternRetrieved') }, mustMaintain: false }],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'approve-the-camera',
      nice: ['T0431'],
      title: 'Approve the Camera',
      description: 'Compare the two pictures. Approve the camera with the one that proves it can see.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['bring-picture-down'],
      conditions: [{ type: 'custom', description: 'Camera approved with the right picture', params: { evaluator: checkoutStep('approved') }, mustMaintain: false }],
      conditionLogic: 'AND',
      points: 20,
    },
  ],
  dialogClips: {
    intro: clip(
      `
      <p>Morning. Or whatever two thirty is. REED-1 just went below the horizon, and I have one picture from the camera checkout. It's black.</p>
      <p>The file is all there and the checksum matches. I ran out of pass before I could work out why, and my shift is over. The next pass is in about an hour and a half.</p>
      <p>Everything I have is on the Payload tab in Vermont. Nobody signs off that camera until we know what this picture is.</p>
    `,
      Emotion.CONCERNED
    ),
    objectives: {
      'take-the-console': clip(
        `
        <p>The picture is in Bay A with its capture time under it. The cover telemetry is on the right.</p>
        <p>Put those two together before you decide what to call it.</p>
      `,
        Emotion.NEUTRAL
      ),
      'explain-black-picture': clip(
        `
        <p>So the cover was closed, and black is exactly what a working camera should send us. We can keep that one as the dark reference.</p>
        <p>It still doesn't show that the camera can see. For that you need the cover open and a second picture. Skip ahead to the next pass when you're ready.</p>
      `,
        Emotion.HAPPY
      ),
      'open-the-cover': clip('<p>There it is, OPEN, from the spacecraft itself and not just from our command. Take the picture.</p>', Emotion.CONFIDENT),
      'take-second-picture': clip('<p>Completed, with an image number. Now ask for the list and bring it down.</p>', Emotion.NEUTRAL),
      'bring-picture-down': clip('<p>Oh, that is a good looking test pattern. You have both pictures now. Which one goes on the approval?</p>', Emotion.EXCITED),
      'approve-the-camera': clip(
        `
        <p>Signed. Cover closed, black picture. Cover open, test pattern. That is a camera that works.</p>
        <p>Downloading the first file again would have given us the same black picture. And if you had stopped when the capture was accepted, there would have been no image number to look for.</p>
      `,
        Emotion.HAPPY
      ),
    },
  },
};
