import type { CampaignData } from '@app/campaigns/campaign-types';
import type { ScenarioData } from '@app/ScenarioData';
import { vermontGroundStation } from '../ground-stations';
import { tidemark1Satellite } from '../satellites';

/**
 * Pilot: "No GPS Signal"
 *
 * Tries out a fault variant in a mission. For developers only: it is in no campaign list and has no voice. The player finds
 * a GPS antenna cable in the wrong port of a clock and reports it. As in the rest of Campaign 1, nobody touches a cable.
 */
export const wrongPortPilotData: ScenarioData = {
  id: 'nats-pilot-wrong-port',
  url: 'nats-pilots/scenarios/nats-pilot-wrong-port',
  imageUrl: 'nats/1/card.webp',
  number: 1,
  title: 'No GPS Signal',
  subtitle: 'Fault Finding at the Rack',
  duration: '5-10 min',
  difficulty: 'beginner',
  missionType: 'Troubleshooting',
  description:
    'A crew worked behind Rack 1 last night. Since then the clock of the station, GPSDO A, has had no GPS signal.<br><br>Find out why and report it. Do not move any cables. The maintenance team does that.',
  equipment: ['GPSDO A', 'GPS antenna cable'],
  settings: {
    isSync: true,
    groundStations: [vermontGroundStation],
    faultVariant: 'gps-antenna-wrong-port',
    satellites: [tidemark1Satellite],
    scenarioStartDate: '2026-02-03',
    scenarioStartWallTime: '08:00:00',
  },
  timeLimitSeconds: 30 * 60,
  objectives: [
    {
      id: 'check-gps-timing',
      nice: ['T0153'],
      title: 'Check the Clock on the Console',
      description: 'Sit down at the computer, select the Vermont Ground Station and open the GPS Timing tab. Read the GNSS signal of the GPSDO.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: [],
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Vermont Ground Station Selected',
          params: { groundStationId: 'VT-01' },
          mustMaintain: true,
        },
        {
          type: 'tab-active',
          description: 'GPS Timing Tab Open',
          params: { tab: 'gps-timing' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'GNSS Signal Read',
          params: {
            question: 'What does the console show for the GPSDO?',
            options: ['It has power, but no GNSS signal', 'It has power and a good GNSS signal', 'It has a weak GNSS signal from three satellites', 'It is off'],
            correctIndex: 0,
            explanation: 'The GPSDO is on, but nothing comes in from its GPS antenna. The console cannot tell you why.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'read-gpsdo-front',
      nice: ['T0237'],
      title: 'Look at the Unit',
      description: 'Stand up, go to Rack 1 and read the front of GPSDO A.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['check-gps-timing'],
      conditions: [
        {
          type: 'unit-read',
          description: 'GPSDO A Front Read',
          next: 'Go to Rack 1 and read GPSDO A.',
          params: { part: 'gpsdo.A' },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Front Reported',
          params: {
            question: 'What does the front of GPSDO A show?',
            options: [
              'The display works, the antenna lamp is off and the alarm lamp is red',
              'The display and all the lamps are dark',
              'The display works, the antenna lamp is lit and the alarm lamp is off',
              'The display is dark, but the alarm lamp is red',
            ],
            correctIndex: 0,
            explanation: 'The unit has power and sees the same problem as the console: no antenna. Next, look at the cable.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'find-gps-cable',
      nice: ['T0237', 'S0671'],
      title: 'Find the GPS Antenna Cable',
      description:
        'Go behind Rack 1. GPSDO A is near the top. Find the cable from the GPS antenna and see which connector it goes to. You can also pick the cable from the Read a cable list. The list calls GPSDO A the GPS frequency reference A.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['read-gpsdo-front'],
      conditions: [
        {
          type: 'status-check',
          description: 'Cable Found',
          params: {
            question: 'Where does the cable from the GPS antenna go?',
            options: [
              'To 10 MHz out 3 of GPSDO A. The antenna input is empty.',
              'To the antenna input of GPSDO A, where it belongs',
              'Nowhere. The cable is missing.',
              'To the antenna input of GPSDO B. The one of GPSDO A is empty.',
            ],
            correctIndex: 0,
            explanation: 'The plug fits both connectors, so nothing stopped the crew from using the wrong one. An output cannot take in the antenna signal.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'report-fault',
      nice: ['T1588'],
      title: 'Report the Fault',
      description: 'Report what you found to the maintenance team. Leave the cable where it is.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['find-gps-cable'],
      conditions: [
        {
          type: 'status-check',
          description: 'Fault Reported',
          params: {
            question: 'What do you report to the maintenance team?',
            options: [
              'The GPS antenna cable of GPSDO A is in 10 MHz out 3. It belongs in the antenna input. I did not move it.',
              'GPSDO A has no power and needs a new power supply.',
              'The GPS antenna on the roof is broken and has to be replaced.',
              'GPSDO A had no signal, so I moved the cable to the antenna input.',
            ],
            correctIndex: 0,
            explanation: 'That says which cable, where it is and where it belongs. The maintenance team can fix it without a search.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
  ],
};

/** Not in any list: found by its address, /campaigns/nats-pilots/scenarios/nats-pilot-wrong-port */
export const natsPilotsData: CampaignData = {
  id: 'nats-pilots',
  title: 'Pilots (developers only)',
  subtitle: 'Not shown in menus',
  description: 'Missions that try something out.',
  imageUrl: 'nats/1/card.webp',
  scenarios: [wrongPortPilotData],
  difficulty: 'beginner',
  totalDuration: 'n/a',
  campaignType: 'dev',
};
