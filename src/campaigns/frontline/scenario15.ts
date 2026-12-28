import { Character, Emotion } from '@app/modal/character-enum';
import type { EvidenceGroup, HypothesisSpec } from '@app/physical/evidence-predicates';
import type { HandoverFormConfig } from '@app/physical/field-records';
import type { PlantEventConfig } from '@app/physical/physical-plant-types';
import { SKYLINK_SERVICE } from './camp-field-config';
import { C5_REFERRAL_ID } from './continuity-fallbacks';
import {
  applyForwardEurosat,
  applyForwardField,
  DUAL_CORRECT_DRAIN_W,
  FORWARD_EUROSAT_ACCOUNT,
  FORWARD_EUROSAT_PROVIDER,
  FORWARD_EUROSAT_SERVICE,
  FORWARD_EUROSAT_UNIT,
  FORWARD_FIRST_CARD,
  FORWARD_SKYLINK_ACCOUNT,
  reserveStartWh,
} from './forward-field-config';
import {
  correctionApproved,
  correctionFiled,
  correctionReplyRead,
  eventFired,
  forecastMeetsReserve,
  handoverValid,
  held,
  hypothesisFiled,
  interruptionPattern,
  layerObserved,
  modeIs,
  negativeChecksKept,
  reserveUnreachable,
  reserveUnreachableMessage,
  siteChecked,
  workloadVerified,
} from './frontline-conditions';
import { withNextLines } from './next-lines';
import { pick } from './report-choices';
import { createFrontlineSettings, type FrontlineScenarioData } from './scenario-support';
import { S11_TRANSFER_CARD } from './scenario11';
import { withPlaces } from './step-places';

/**
 * Frontline Signals — Scenario 15: Report the EuroSat Incident.
 * Initial state: both terminals run on the battery at the forward post (SkyLink unrestricted, EuroSat registered). Resources
 * are reduced: 300 Wh against a 150 Wh reserve, so both terminals running for the whole shift misses the reserve and the modem in standby keeps it (about an hour of both is covered).
 * The anomaly is a run of EuroSat registration drops on the radio path (an authored, seeded link impairment; the modem is
 * not restarted and a restart does not clear it) while the local network, the power chain and the SkyLink service stay up.
 * The windows are the only evidence: they support "suspected interference" or an "unexplained outage" and never a source,
 * a location or an actor. The symptom names no cause. Nothing freezes the clock; the drops are staged on
 * objective activation, with later recurrences so a player who misses a down window gets another.
 * The incident form (id 'incident') is the record Campaign 5 may enrich from (see continuity-fallbacks.ts). Filing it is
 * optional continuity: nothing here reads the campaign store or requires a completed C6 record, and Campaign 5 is unchanged.
 * Eastern European accents belong to VO performance; audio is not recorded yet.
 */
export const S15_EVENT_ONSET = 's15-eurosat-onset';
export const S15_EVENT_REPEAT_A = 's15-eurosat-repeat-a';
export const S15_EVENT_REPEAT_B = 's15-eurosat-repeat-b';
export const S15_EVENT_REPEAT_C = 's15-eurosat-repeat-c';
export const S15_REPLY_NOTICE = 's15-request-reply';
export const S15_EVENT_ACK = 's15-referral-acknowledged';
export const S15_REFERRAL = 's15-investigation-referral';
export const S15_IMPAIRMENT = 's15-eurosat-link-loss';
/** Each armed episode keeps the loss windows recurring this long; a repeat event re-arms it without moving the windows */
export const S15_EPISODE_S = 1200;

export const S15_RESERVE_WH = 150;
/**
 * End of shift (scenario seconds): the battery-reserve forecast looks at this fixed point, not a rolling window. No authored shift
 * length exists, so this is a named constant; Ted wants a tunable knob, edit this one value to retune (start charge derives from it).
 */
export const S15_SHIFT_END_S = 7200;
/**
 * How long both terminals may run before the modem is parked and the reserve still holds. The modem has to run while the
 * drops are read (objectives 1-4) and only objective 5 asks for standby, so a careful player spends 45-60 sim min on 170 W
 * (c6-s15-F8: the 10 min allowance left a player who parked at 46 min with no way back).
 */
export const S15_PARK_DELAY_S = 3600;
/** Start charge derived from the shift end: reserve + correct-arrangement drain to shift end + an hour of both terminals + 3 Wh margin */
export const S15_START_WH = reserveStartWh(S15_RESERVE_WH, DUAL_CORRECT_DRAIN_W, S15_SHIFT_END_S, S15_PARK_DELAY_S);

const EUS = FORWARD_EUROSAT_SERVICE;
const TRANSFER = S11_TRANSFER_CARD.id;
/** What the repeated drops must show, as typed predicates: the sample itself, not how many were ticked */
const LOCAL_GOOD: EvidenceGroup = {
  id: 'local-good',
  label: 'a reading of the local network, up, taken after the first drop',
  match: { kind: 'observation', serviceId: EUS, layer: 'local', valueIn: ['up'], afterEvent: S15_EVENT_ONSET },
};
const REG_DOWN: EvidenceGroup = {
  id: 'reg-down',
  label: 'a EuroSat registration reading, down, taken after the first drop',
  match: { kind: 'observation', serviceId: EUS, layer: 'registration', valueIn: ['down'], causeIn: ['link-lost'], afterEvent: S15_EVENT_ONSET },
};
const REG_RECOVERED: EvidenceGroup = {
  id: 'reg-up',
  label: 'a EuroSat registration reading, up, taken after the first drop',
  match: { kind: 'observation', serviceId: EUS, layer: 'registration', valueIn: ['up'], afterEvent: S15_EVENT_ONSET },
};
const ONSET_MARK: EvidenceGroup = { id: 'onset', label: 'the first-drop event entry', match: { kind: 'result', eventId: S15_EVENT_ONSET } };
/** Stronger symptoms: the registration was down more than once, so one reading is not enough */
const REG_DOWN_REPEATED: EvidenceGroup = { ...REG_DOWN, id: 'reg-down-repeated', label: 'two separate EuroSat registration readings, down, after the first drop', min: 2 };
const PATTERN: EvidenceGroup[] = [LOCAL_GOOD, REG_DOWN, REG_RECOVERED];

const CLASSIFICATIONS = {
  'suspected-interference': 'Suspected interference',
  'unexplained-outage': 'Unexplained outage',
  'terminal-fault': 'Terminal fault',
  'provider-fault': 'Provider fault',
};
const CLASSIFICATION_BACKING: Record<string, EvidenceGroup[]> = {
  'suspected-interference': [LOCAL_GOOD, REG_DOWN_REPEATED, REG_RECOVERED],
  'unexplained-outage': [LOCAL_GOOD, REG_DOWN],
};
const classification = pick(CLASSIFICATIONS, ['suspected-interference', 'unexplained-outage'], CLASSIFICATION_BACKING);
const sourceStatus = pick({ 'not-established': 'Not established', 'nearest-transmitter': 'The nearest known transmitter', 'provider-ground': "The provider's ground segment" }, [
  'not-established',
]);

const HYPOTHESIS_OPTS: Omit<HypothesisSpec, 'causes'> = {
  minCited: 2,
  scopes: ['segment', 'endpoint'],
  targets: [EUS],
  routesByCause: { 'suspected-interference': [[LOCAL_GOOD, REG_DOWN_REPEATED, REG_RECOVERED]], 'unexplained-outage': [[LOCAL_GOOD, REG_DOWN]] },
};

const anomalyForm: HandoverFormConfig = {
  id: 'anomaly',
  title: 'Anomaly record',
  documentSection: 'Anomaly',
  fields: [
    {
      key: 'service',
      label: 'Affected service',
      hint: 'Open NetProbe history. Which service dropped first?',
      required: true,
      rule: pick({ eurosat: 'EuroSat', skylink: 'SkyLink', both: 'Both connections' }, ['eurosat']),
    },
    { key: 'onset', label: 'Onset event', required: true, rule: { evidence: [ONSET_MARK] } },
    { key: 'local', label: 'Local network at the same time', required: true, rule: { matchesCurrent: { serviceId: EUS, layer: 'local' } } },
    { key: 'skylink', label: 'SkyLink application now', required: true, rule: { matchesCurrent: { serviceId: SKYLINK_SERVICE, layer: 'application' } } },
    { key: 'symptoms', label: 'Readings that show the symptoms', required: true, rule: { evidence: [REG_DOWN] } },
  ],
};

const evidenceForm: HandoverFormConfig = {
  id: 'evidence',
  title: 'Evidence comparison',
  documentSection: 'Evidence',
  fields: [
    { key: 'pattern', label: 'Readings across the interruptions', required: true, rule: { evidence: PATTERN } },
    { key: 'provider', label: 'EuroSat provider status now', required: true, rule: { matchesCurrent: { serviceId: EUS, layer: 'provider' } } },
    {
      key: 'local',
      label: 'Local equipment explanation',
      required: true,
      rule: pick({ 'ruled-out': 'Checked and not supported by the readings', 'not-checked': 'Not checked yet', 'confirmed-fault': 'A local fault was found' }, ['ruled-out']),
    },
    {
      key: 'limits',
      label: 'What the quiet provider status shows',
      required: true,
      rule: pick(
        {
          'not-proof': 'A missing notice does not prove interference',
          'proves-interference': 'A quiet provider status shows the fault is not on the provider side, so it is interference',
          'proves-fault': 'A quiet provider status shows the terminal is at fault',
        },
        ['not-proof']
      ),
    },
  ],
};

const assessmentForm: HandoverFormConfig = {
  id: 'assessment',
  title: 'Incident assessment',
  documentSection: 'Assessment',
  fields: [
    { key: 'classification', label: 'Classification', required: true, rule: classification },
    {
      key: 'confidence',
      label: 'Confidence',
      required: true,
      rule: pick({ low: 'Low: too little to compare', moderate: 'Moderate: the pattern fits, nothing measured the cause', high: 'High: the cause is established' }, [
        'low',
        'moderate',
      ]),
    },
    { key: 'source', label: 'Source', required: true, rule: sourceStatus },
    { key: 'basis', label: 'Observations behind it', required: true, rule: { evidence: [LOCAL_GOOD, REG_DOWN] } },
  ],
};

const packageForm: HandoverFormConfig = {
  id: 'package',
  title: 'Incident package',
  documentSection: 'Package',
  fields: [
    { key: 'observations', label: 'Original observations', required: true, rule: { evidence: PATTERN } },
    { key: 'events', label: 'Staged events', required: true, rule: { evidence: [ONSET_MARK] } },
    { key: 'terminal', label: 'EuroSat modem configuration', required: true, rule: { modeIs: { partId: 'vsat-modem' } } },
    {
      key: 'gap',
      label: 'Missing observation',
      required: true,
      rule: pick(
        {
          'no-source-measurement': 'No measurement of the source or where it is',
          'no-times': 'No times for the interruptions',
          'no-config': 'No record of the modem configuration',
        },
        ['no-source-measurement']
      ),
    },
  ],
};

const alternativeForm: HandoverFormConfig = {
  id: 'alternative',
  title: 'Alternative service',
  documentSection: 'Alternative service',
  fields: [
    { key: 'verified', label: 'Task run on SkyLink', required: true, rule: { workload: { cardId: FORWARD_FIRST_CARD.id, is: ['supported'], serviceId: SKYLINK_SERVICE } } },
    { key: 'modem', label: 'EuroSat modem mode', required: true, rule: { modeIs: { partId: 'vsat-modem' } } },
    { key: 'energy', label: 'Battery energy now (Wh)', required: true, rule: { powerWithin: { metric: 'socWh', tol: 40, partId: 'power-station' } } },
    {
      key: 'unavailable',
      label: 'Work that is not available',
      required: true,
      rule: pick({ [TRANSFER]: 'Transfer task over EuroSat', [FORWARD_FIRST_CARD.id]: 'First task over SkyLink' }, [TRANSFER]),
    },
  ],
};

const incidentForm: HandoverFormConfig = {
  id: 'incident',
  title: 'Investigation handover',
  documentSection: 'Incident',
  fields: [
    {
      key: 'classification',
      label: 'Classification',
      required: true,
      rule: { ...classification, sameAs: { formId: 'assessment', key: 'classification', label: 'assessment' } },
    },
    { key: 'source', label: 'Source', required: true, rule: sourceStatus },
    { key: 'available', label: 'Service still available', required: true, rule: { matchesCurrent: { serviceId: SKYLINK_SERVICE, layer: 'application' } } },
    {
      key: 'unavailable',
      label: 'Work still unavailable',
      required: true,
      rule: pick({ [TRANSFER]: 'Transfer task over EuroSat', [FORWARD_FIRST_CARD.id]: 'First task over SkyLink' }, [TRANSFER]),
    },
    {
      key: 'open',
      label: 'Questions this post cannot answer',
      required: true,
      rule: pick({ 'source-and-cause': 'Where it comes from and what causes it', 'which-terminal': 'Which terminal was affected' }, ['source-and-cause']),
    },
    { key: 'evidence', label: 'Readings in the package', required: true, rule: { evidence: PATTERN } },
  ],
};

const drop = (id: string, anchor: string, offsetS: number, requiresFired?: string[]): PlantEventConfig => ({
  id,
  startAfterObjectiveId: anchor,
  offsetS,
  ...(requiresFired ? { requiresFired } : {}),
  actions: [{ kind: 'link-impairment', impairmentId: S15_IMPAIRMENT, active: true, durationS: S15_EPISODE_S }],
  logLine: 'EuroSat registration is lost. The local network and SkyLink show no change.',
});

const settings = createFrontlineSettings(15);
if (settings.physicalPlant) {
  const plant = settings.physicalPlant;
  applyForwardField(plant, [FORWARD_FIRST_CARD, S11_TRANSFER_CARD], [anomalyForm, evidenceForm, assessmentForm, packageForm, alternativeForm, incidentForm]);
  // Accepting the incident also files the optional Campaign 5 referral (built from the typed answers, never a source)
  plant.referrals = [{ formId: 'incident', referralId: C5_REFERRAL_ID }];
  applyForwardEurosat(plant, { modemRunning: true });
  // External loss of the EuroSat path: seeded windows of about 35 to 40 s every 100 to 120 s, none of them tied to the modem
  if (plant.service) {
    plant.service.impairments = [{ id: S15_IMPAIRMENT, serviceId: EUS, seed: 1505, periodS: 100, downMinS: 35, downMaxS: 40, jitterS: 20 }];
  }
  // The S10 restriction is over by S15; the reduced resources are the battery and its reserve
  const skylink = plant.service?.accounts.find((a) => a.id === FORWARD_SKYLINK_ACCOUNT);
  if (skylink) {
    skylink.restriction = undefined;
    skylink.capacityFactor = 1;
  }
  const battery = plant.parts.find((p) => p.id === 'power-station');
  if (battery) {
    battery.socWh = S15_START_WH;
  }
  plant.power = { reserveWh: S15_RESERVE_WH, planningHorizonS: S15_SHIFT_END_S, shiftEndS: S15_SHIFT_END_S, basis: 'battery-only' };
  plant.hypothesisSpecs = [{ causes: ['suspected-interference', 'unexplained-outage'], ...HYPOTHESIS_OPTS }];
  plant.causeOptions = [
    { id: 'suspected-interference', label: 'Suspected interference' },
    { id: 'unexplained-outage', label: 'Unexplained outage' },
    { id: 'terminal-fault', label: 'Terminal fault' },
    { id: 'provider-fault', label: 'Provider fault' },
    { id: 'named-source', label: 'A named source or location' },
  ];
  plant.equipment = {
    units: [
      {
        unitId: FORWARD_EUROSAT_UNIT,
        label: 'Commissioned EuroSat terminal',
        record: { serial: 'EUS-2208', accountId: 'forward-eurosat', configVersion: 'depot-v2' },
      },
    ],
    notices: [
      {
        id: S15_REPLY_NOTICE,
        version: 1,
        providerId: FORWARD_EUROSAT_PROVIDER,
        affects: { accountId: FORWARD_EUROSAT_ACCOUNT },
        kind: 'reply',
        issuedAtS: 0,
        issuedOnDelivery: true,
        text: 'Request received. The investigation team has accepted the EuroSat incident package. The source of the interruptions is still unknown. Keep the incident open in your handover.',
      },
    ],
    requests: [
      {
        id: S15_REFERRAL,
        unitId: FORWARD_EUROSAT_UNIT,
        field: 'accountId',
        to: 'investigation-review',
        responseEventId: S15_EVENT_ACK,
        referral: true,
        acceptedLabel: 'Accepted',
        replyNotice: S15_REPLY_NOTICE,
        note: 'Request a separate investigation of the EuroSat incident.',
      },
    ],
  };
  plant.events = [
    drop(S15_EVENT_ONSET, 's15-record-anomaly', 15),
    drop(S15_EVENT_REPEAT_A, 's15-record-anomaly', 240, [S15_EVENT_ONSET]),
    drop(S15_EVENT_REPEAT_B, 's15-review-evidence', 50, [S15_EVENT_ONSET]),
    drop(S15_EVENT_REPEAT_C, 's15-review-evidence', 150, [S15_EVENT_ONSET]),
    {
      id: S15_EVENT_ACK,
      startAfterRequestId: S15_REFERRAL,
      offsetS: 20,
      actions: [{ kind: 'respond-request', requestId: S15_REFERRAL, status: 'approved' }],
      logLine: 'The investigation team accepts the referral.',
    },
  ];
}

export const frontlineScenario15Data: FrontlineScenarioData = withPlaces(
  withNextLines({
    id: 'frontline-scenario15',
    url: 'frontline/scenarios/frontline-scenario15',
    imageUrl: 'frontline/cards/forward-eurosat-night.webp',
    number: 15,
    isDisabled: false,
    prerequisiteScenarioIds: ['frontline-scenario14'],
    difficulty: 'intermediate',
    title: 'Report the EuroSat Incident',
    subtitle: 'Evidence Before Attribution',
    duration: '25-35 min',
    missionType: 'Field Communications',
    description:
      "EuroSat develops an unexplained service anomaly. Preserve the observations, judge what they support, and keep the service report accurate while compatible work continues on the alternative connection. A separate investigation will assess the incident's source.",
    equipment: ['EuroSat and SkyLink terminals', 'Physical inspection kit', 'Provider and service histories', 'Synthetic workload monitor', 'Incident evidence package'],
    settings,
    mechanicTodos: [],
    objectives: [
      {
        id: 's15-record-anomaly',
        title: 'Record the Service Anomaly',
        description:
          "Capture the affected EuroSat service, the observed onset, and Ola's workload symptoms. Keep the first report and sample times so later evidence can be compared with the same event. The EuroSat interruptions recur (about every 100 s, down for 35 to 40 s), so press Check on the registration layer until it reads Down.",
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: [],
        nice: ['K0645'],
        points: 15,
        conditions: [eventFired(S15_EVENT_ONSET, 'EuroSat anomaly has begun'), handoverValid('anomaly', 'Affected service, onset and symptoms recorded')],
      },
      {
        id: 's15-review-evidence',
        title: 'Review the Available Evidence',
        description:
          'Compare the physical checks, provider status, and service observations around the anomaly. Record checks that rule out a local explanation as well as evidence that remains inconclusive. The interruptions recur about every 100 s and last 35 to 40 s, so press Check on the EuroSat registration layer again until it reads Down.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s15-record-anomaly'],
        nice: ['T0081', 'K0740', 'T0431'],
        points: 15,
        conditions: [
          interruptionPattern(EUS, 2, 'Repeated EuroSat interruptions read, with the local network up', { reasons: ['link-lost'] }),
          siteChecked(['vsat-feed', 'vsat-ifl:lnb', 'vsat-ifl:modem', 'power-station'], 'Antenna feed, both IFL cable ends and the power station checked'),
          negativeChecksKept(2, 'Checks that found nothing kept as evidence', { subjects: ['vsat-feed', 'vsat-ifl:lnb', 'vsat-ifl:modem', 'power-station'] }),
          layerObserved(EUS, 'provider', { status: 'up' }, 'EuroSat provider status read with no notice'),
          handoverValid('evidence', 'Evidence comparison recorded'),
        ],
      },
      {
        id: 's15-assess-confidence',
        title: 'State the Incident Confidence',
        description:
          'Decide whether the collected evidence supports suspected interference or an unexplained outage. Name the observations supporting that assessment and keep source attribution unresolved.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s15-review-evidence'],
        nice: ['T0081', 'K0741'],
        points: 15,
        conditions: [
          hypothesisFiled(['suspected-interference', 'unexplained-outage'], HYPOTHESIS_OPTS, 'Assessment filed on EuroSat with the readings that support it'),
          handoverValid('assessment', 'Classification, confidence and unresolved source recorded'),
          {
            type: 'status-check',
            description: 'Attribution Limit Understood',
            params: {
              character: Character.SYSTEM,
              question: 'A service record supports suspected interference but contains no source-location evidence. Which statement belongs in the incident report?',
              reviewHint: 'No source location was measured. Check whether your report claims more than the readings show.',
              options: [
                'The interference source is confirmed because the service changed.',
                'The nearest known transmitter caused the observed interruption.',
                'The provider is responsible because its terminal was affected.',
                'Interference is suspected; the source remains unestablished.',
              ],
              correctIndex: 3,
              explanation:
                'Evidence of a service anomaly can support a suspected mechanism without locating its source. The report should preserve that distinction so the later investigation starts from observations rather than an unsupported attribution.',
              pointPenalty: 5,
            },
            mustMaintain: false,
          },
        ],
      },
      {
        id: 's15-preserve-package',
        title: 'Preserve the Incident Record',
        description:
          'Save the relevant observations, configuration history, and confidence statement together. Retain original timestamps and identify any gaps in the record. Both terminals are still drawing on the battery, so check the forecast on the power planning sheet before the hour is out.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s15-assess-confidence'],
        nice: ['K0645'],
        points: 15,
        conditions: [handoverValid('package', 'Incident package preserved with its gaps')],
      },
      {
        id: 's15-maintain-supported-work',
        title: 'Verify the Remaining Service',
        description:
          'Choose only a workload supported by the remaining connection and resource allowance. Apply the permitted configuration, then verify the task with a fresh end-to-end result.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s15-preserve-package'],
        nice: ['T0153', 'K0741'],
        points: 15,
        failWhen: reserveUnreachable(),
        failMessage: () => reserveUnreachableMessage('the end of the shift'),
        conditions: [
          held(modeIs('vsat-modem', 'standby', 'EuroSat modem in standby')),
          held(forecastMeetsReserve({}, 'Forecast keeps the 150 Wh reserve with the modem in standby')),
          workloadVerified({ card: FORWARD_FIRST_CARD.id, service: SKYLINK_SERVICE, afterEvent: S15_EVENT_ONSET }, 'First task verified on SkyLink after the onset'),
          layerObserved(SKYLINK_SERVICE, 'application', { status: 'up' }, 'SkyLink application observed up'),
          handoverValid('alternative', 'Alternative service and unavailable work recorded'),
        ],
      },
      {
        id: 's15-submit-referral',
        title: 'Submit the Investigation Handover',
        description:
          'Refer the preserved incident package for the separate investigation. Include the service still available, the work still unavailable, and the questions that this post has not answered.',
        groundStation: 'FL-01',
        prerequisiteObjectiveIds: ['s15-maintain-supported-work'],
        nice: ['K0645'],
        points: 15,
        conditions: [
          handoverValid('incident', 'Investigation handover filed'),
          correctionFiled(S15_REFERRAL, 'Referral sent for the separate investigation'),
          correctionApproved(S15_REFERRAL, 'Investigation team accepted the referral'),
          correctionReplyRead(S15_REPLY_NOTICE),
        ],
      },
    ],
    dialogClips: {
      intro: {
        character: Character.IRENA_MAZUR,
        emotion: Emotion.NEUTRAL,
        audioUrl: '',
        text: "<p>This shift needs a clear incident record if the service changes. Preserve the observations before you decide what caused them. We can refer a suspected problem without pretending we've already identified its source. Both terminals are on the battery and the generator stays off this shift: the 150 Wh reserve holds only if the EuroSat modem goes to standby within about an hour, once you have the readings you need. Watch the forecast on the power planning sheet.</p>",
      },
      objectivesOnStart: {
        's15-review-evidence': {
          character: Character.ALEKSANDRA_WYSOCKA,
          emotion: Emotion.NEUTRAL,
          audioUrl: '',
          text: "<p>The EuroSat test stopped updating, and I've kept the last result with its time. I can't tell you the cause from the application. The local checks and service records need comparing.</p>",
        },
        's15-assess-confidence': {
          character: Character.IRENA_MAZUR,
          emotion: Emotion.NEUTRAL,
          audioUrl: '',
          text: '<p>State how far the evidence takes us. A suspected cause is useful if you explain why you suspect it; a source claim needs evidence we may not have.</p>',
        },
        's15-maintain-supported-work': {
          character: Character.ALEKSANDRA_WYSOCKA,
          emotion: Emotion.NEUTRAL,
          audioUrl: '',
          text: "<p>I'll run the task you select on the remaining connection. Keep the unavailable work in the report as well, so one successful test doesn't hide what we've lost.</p>",
        },
      },
      objectives: {
        's15-preserve-package': {
          character: Character.IRENA_MAZUR,
          emotion: Emotion.NEUTRAL,
          audioUrl: '',
          text: '<p>The observations and your assessment are preserved separately. That gives the investigators something they can review without treating every conclusion as a measured fact.</p>',
        },
        's15-submit-referral': {
          character: Character.IRENA_MAZUR,
          emotion: Emotion.NEUTRAL,
          audioUrl: '',
          text: "<p>The referral includes the evidence, the service we're still providing, and the questions we couldn't answer. The source investigation can begin from that record.</p>",
        },
      },
    },
  })
);
