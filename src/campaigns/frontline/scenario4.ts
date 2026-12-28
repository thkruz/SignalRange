import { Character, Emotion } from '@app/modal/character-enum';
import type { HandoverFormConfig } from '@app/physical/field-records';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { applyCampField, OLA_CHECK_CARD, SKYLINK_SERVICE } from './camp-field-config';
import { eventFired, handoverValid, recoveryObserved, sampleAfterEvent, workloadVerified } from './frontline-conditions';
import { withNextLines } from './next-lines';
import { pick, reading, repaired } from './report-choices';
import { createFrontlineSettings, type FrontlineScenarioData } from './scenario-support';
import { withPlaces } from './step-places';

/**
 * S4: normal terminal recovery, then one authored net obstruction.
 * The net MUST be introduced after the normal-recovery observation. It is not
 * seeded at load because that would merge the transient and persistent problem.
 * Event s4-recovery-start (anchored to Observe Normal Recovery) stages a normal 90 s terminal boot with
 * no fault. Event s4-obstruction (anchored to s4-recognize-persistence, so it only fires once the
 * recovery was observed and dialogs have closed) injects the named net fault exactly once.
 * Net inspection and removal are the plant's own verbs.
 */
const settings = createFrontlineSettings(4);
const faultId = 'c6-s4-terminal-obstruction';
const RECOVERY_EVENT = 's4-recovery-start';
const OBSTRUCTION_EVENT = 's4-obstruction';

/** An effective removal of the net is logged. Whether it followed an observation is the debrief's business (unsupported fixes cost points). */
function netRemoved(): boolean {
  const log = PhysicalPlantService.plantOrNull()?.getLog() ?? [];

  return log.some((entry) => entry.cleared.includes(faultId) && entry.effective === true);
}

const environmentForm: HandoverFormConfig = {
  id: 'environment-report',
  title: 'Environment report',
  documentSection: 'Environment',
  fields: [
    {
      key: 'recovery',
      label: 'Normal recovery you waited through',
      required: true,
      rule: {
        // Only the up reading is required: the restart window is short and the player may not be checking during it
        evidence: [
          reading('up', 'a Terminal link (registration) reading of Up, taken after the restart finished', SKYLINK_SERVICE, 'registration', ['up'], { afterEvent: RECOVERY_EVENT }),
        ],
      },
    },
    {
      key: 'condition',
      label: 'Condition found at the terminal',
      required: true,
      rule: pick(
        {
          obstruction: 'Something blocking the terminal view of the sky',
          'power-loss': 'The terminal losing power',
          'cable-fault': 'A fault in the cable to the terminal',
          'slow-restart': 'A restart that was just slow to finish',
        },
        ['obstruction']
      ),
    },
    {
      key: 'correction',
      label: 'Correction you made',
      required: true,
      rule: { evidence: [repaired('fix', 'a correction that changed the terminal surroundings', ['skylink-dish'])] },
    },
    { key: 'verified', label: 'Fresh application check after the correction', required: true, rule: { workload: { cardId: OLA_CHECK_CARD.id, is: ['supported'] } } },
  ],
};

if (settings.physicalPlant) {
  applyCampField(settings.physicalPlant, [OLA_CHECK_CARD], [environmentForm]);
  settings.physicalPlant.events = [
    {
      id: RECOVERY_EVENT,
      startAfterObjectiveId: 's4-observe-recovery',
      skipIfPassed: true,
      actions: [{ kind: 'reboot-part', partId: 'skylink-dish' }],
      logLine: 'The terminal restarts after a brief power dip.',
    },
    {
      id: OBSTRUCTION_EVENT,
      startAfterObjectiveId: 's4-recognize-persistence',
      quietSeconds: 10,
      actions: [{ kind: 'inject-fault', fault: { id: faultId, target: 'skylink-dish', kind: 'net' } }],
      logLine: 'The terminal loses its signal again and stays down.',
    },
  ];
}

export const frontlineScenario4Data: FrontlineScenarioData = withPlaces(
  withNextLines({
    id: 'frontline-scenario4',
    url: 'frontline/scenarios/frontline-scenario4',
    imageUrl: 'frontline/cards/outside-mast.webp',
    number: 4,
    isDisabled: false,
    prerequisiteScenarioIds: ['frontline-scenario3'],
    difficulty: 'beginner',
    title: 'Recognize an Environmental Problem',
    subtitle: 'Normal Recovery and Persistent Obstruction',
    duration: '25-35 min',
    missionType: 'Field Fault Diagnosis',
    description:
      'A terminal recovering normally can look unavailable before it is ready. Learn to observe that transition without repeatedly restarting it, then investigate a persistent environmental problem. Finish by verifying service through a fresh check and recording what the environment changed.',
    equipment: ['SkyLink terminal and router', 'Terminal status display', 'Outdoor site inspection', 'Pilot workstation'],
    settings,
    mechanicTodos: [],
    objectives: [
      {
        id: 's4-identify-recovery',
        title: 'Identify the Normal Start Time',
        description: 'Inspect the SkyLink dish outside. Decide how long a normal start takes before the terminal can carry traffic.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: [],
        points: 10,
        nice: ['K0741', 'T0431'],
        conditions: [
          { type: 'part-inspected', description: 'SkyLink dish inspected (satellite terminal, outside)', params: { partId: 'skylink-dish' }, mustMaintain: false },
          {
            type: 'status-check',
            description: 'Normal start time identified',
            params: {
              character: Character.SYSTEM,
              question: 'SkyLink is up. If it restarts, about how long will it normally take to carry traffic again?',
              reviewHint: 'Compare the start time in the equipment guide with the time it takes to run a service test.',
              options: [
                'Under ten seconds, so anything longer is a fault.',
                'About a minute and a half, so waiting is the right first step.',
                'Until someone restarts it, because it will not finish by itself.',
              ],
              correctIndex: 1,
              explanation:
                'This terminal takes about 90 seconds to start. During that time the application is unavailable even though nothing is broken, so you wait before deciding it needs work.',
            },
            mustMaintain: false,
          },
        ],
      },
      {
        id: 's4-observe-recovery',
        title: 'Observe Normal Recovery',
        description: 'Watch the terminal through the stated recovery interval. Avoid restarting a device that is still making the expected progress.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s4-identify-recovery'],
        points: 15,
        nice: ['K0741', 'T0153'],
        conditions: [recoveryObserved(SKYLINK_SERVICE, RECOVERY_EVENT, 'skylink-dish', 'Registration came back without another restart')],
      },
      {
        id: 's4-recognize-persistence',
        title: 'Recognize the Persistent Problem',
        description:
          'Compare the new service symptoms with the completed recovery period and the healthy reference. Decide whether more waiting still explains the current limitation.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s4-observe-recovery'],
        points: 15,
        nice: ['T0081', 'K0740'],
        conditions: [
          eventFired(OBSTRUCTION_EVENT, 'New symptoms appeared after the recovery'),
          sampleAfterEvent(SKYLINK_SERVICE, 'registration', 'down', OBSTRUCTION_EVENT, 'Registration read down after the recovery had finished'),
          sampleAfterEvent(SKYLINK_SERVICE, 'application', 'down', OBSTRUCTION_EVENT, 'Remote operator reported the application down on CH2', 'endpoint-report'),
          {
            type: 'status-check',
            description: 'Waiting ruled out as the explanation',
            params: {
              character: Character.SYSTEM,
              question: 'The terminal came back up. Now registration and the application are down again. What does that tell you?',
              reviewHint: 'Check the order of events. Did the second loss happen before or after normal service returned?',
              options: [
                'Waiting will not explain it, because the normal start is over.',
                'The start time was wrong, so wait for another minute and a half to pass.',
                'The router must be broken, because it is the only other part in the kit.',
              ],
              correctIndex: 0,
              explanation: "Service returned and then failed again, so another cause is at work. That's why you now inspect the site instead of waiting or restarting.",
            },
            mustMaintain: false,
          },
        ],
      },
      {
        id: 's4-inspect-environment',
        title: 'Inspect the Terminal Environment',
        description: 'Inspect the terminal and its immediate surroundings. Identify an observable environmental condition that could explain the remaining symptom.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s4-recognize-persistence'],
        points: 15,
        nice: ['T0431', 'S0421'],
        conditions: [
          {
            id: 's4-observed-environment-evidence',
            type: 'custom',
            description: 'Environmental fault evidence observed',
            // Recovery route: a net removed without looking leaves nothing to inspect, so the effective removal also satisfies this (the debrief charges the unsupported fix)
            params: { evaluator: () => PhysicalPlantService.plantOrNull()?.isFactRevealed('skylink-dish', 'net') === true || netRemoved() },
            mustMaintain: false,
          },
        ],
      },
      {
        id: 's4-correct-environment',
        title: 'Correct the Observed Condition',
        description: 'Use the permitted corrective action for the condition you observed. Record the work before testing whether it restored the required service.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s4-inspect-environment'],
        points: 20,
        nice: ['T1502'],
        conditions: [
          { type: 'plant-fault-cleared', description: 'Observed environmental defect cleared', params: { faultId }, mustMaintain: true },
          {
            id: 's4-evidence-before-correction',
            type: 'custom',
            description: 'Correction made (after the environmental observation, or done without earlier evidence, which costs points in the debrief)',
            params: { evaluator: netRemoved },
            mustMaintain: false,
          },
        ],
      },
      {
        id: 's4-verify-environment-result',
        title: 'Verify the Environmental Correction',
        description: 'Complete a fresh service observation window and record its result. Distinguish the earlier normal recovery from the environmental fault you later corrected.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s4-correct-environment'],
        points: 25,
        nice: ['T0153', 'K0740'],
        conditions: [
          workloadVerified({ card: OLA_CHECK_CARD.id, service: SKYLINK_SERVICE, afterFaultCleared: faultId }, 'Fresh application check passed after the correction'),
          handoverValid('environment-report', 'Environment report submitted'),
        ],
      },
    ],
    dialogClips: {
      intro: {
        character: Character.MAREK_DOMANSKI,
        audioUrl: '',
        text: "<p>SkyLink is working. Check the dish and review its normal start time before the recovery exercise. Later, you'll have a separate service problem to assess.</p><p>Your task sheet is on the clipboard.</p>",
      },
      objectivesOnStart: {
        's4-identify-recovery': {
          character: Character.MAREK_DOMANSKI,
          audioUrl: '',
          text: '<p>Inspect the dish while the link is up. How long would you allow for a normal start?</p>',
        },
        's4-observe-recovery': {
          character: Character.ALEKSANDRA_WYSOCKA,
          audioUrl: '',
          text: "<p>I'll wait while you watch the recovery. Tell me when it's ready for a check rather than giving me a result before you've seen it.</p>",
        },
        's4-recognize-persistence': {
          character: Character.MAREK_DOMANSKI,
          audioUrl: '',
          text: '<p>Now compare the new observations with the recovery you just watched. Decide whether the current evidence still fits normal startup behavior.</p>',
        },
        's4-inspect-environment': {
          character: Character.MAREK_DOMANSKI,
          audioUrl: '',
          text: "<p>Check the terminal's surroundings as well as the equipment. Describe what you can actually observe before choosing corrective work.</p>",
        },
        's4-correct-environment': {
          character: Character.MAREK_DOMANSKI,
          audioUrl: '',
          text: '<p>Your inspection has identified an environmental condition. Use the supported correction and keep a record of what changed.</p>',
        },
        's4-verify-environment-result': {
          character: Character.ALEKSANDRA_WYSOCKA,
          audioUrl: '',
          text: "<p>Let's run a new check after the correction. I'll report that run's result so it doesn't get mixed up with the earlier recovery.</p>",
        },
      },
      objectives: {
        's4-observe-recovery': {
          character: Character.MAREK_DOMANSKI,
          audioUrl: '',
          text: "<p>You've observed the normal recovery interval. Keep that result as a reference for the next stage of the exercise.</p>",
        },
        's4-correct-environment': {
          character: Character.MAREK_DOMANSKI,
          audioUrl: '',
          text: '<p>The observed obstruction has been removed. That establishes what changed at the site; the service check will establish its result.</p>',
        },
        's4-verify-environment-result': {
          character: Character.MAREK_DOMANSKI,
          emotion: Emotion.HAPPY,
          audioUrl: '',
          text: "<p>Your record separates normal recovery from the later obstruction and includes a fresh verification. That's enough evidence to explain why waiting was appropriate first and intervention was appropriate later.</p>",
        },
      },
    },
  })
);
