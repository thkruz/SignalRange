/**
 * @file next-lines - The free "Next: ..." line of each C6 checklist row
 * The line is worked out from what the row checks and the labels of the plant, so it cannot drift from the site. It names
 * the place and the control, never the reading to expect, the cause or the answer. A row with its own `next` keeps it.
 */
import type { Condition, Objective } from '@app/objectives/objective-types';
import type { PlantConfig } from '@app/physical/physical-plant-types';
import type { FrontlineScenarioData } from './scenario-support';

/** Parts that stand outside the tent */
const OUTSIDE = new Set(['skylink-dish', 'vsat-dish', 'vsat-lnb', 'generator']);
const goOutFor = (partId: string): string => (OUTSIDE.has(partId) ? 'go outside, then ' : '');

type NextLine = (args: string[], plant: PlantConfig) => string;

const EQUIPMENT_LOG = 'open the Clipboard and turn to the Equipment log';
const MODE_NAME: Readonly<Record<string, string>> = { run: 'Running', standby: 'Standby' };

const partName = (plant: PlantConfig, id: string): string => plant.parts.find((p) => p.id === id)?.label ?? id;
const formName = (plant: PlantConfig, id: string): string => plant.handovers?.find((f) => f.id === id)?.title ?? id;
const cardName = (plant: PlantConfig, id: string): string => plant.workloads?.cards.find((c) => c.id === id)?.label ?? id;
const pathOf = (plant: PlantConfig, id: string) => plant.service?.paths.find((p) => p.id === id);
const serviceName = (plant: PlantConfig, id: string): string => pathOf(plant, id)?.label ?? id;

/** The box beside the laptop that shows the lights of this service */
function boxName(plant: PlantConfig, serviceId: string): string {
  const path = pathOf(plant, serviceId);
  const router = path?.localPartIds?.find((id) => id !== 'laptop');

  return partName(plant, router ?? path?.terminalPartId ?? serviceId);
}

function readLayer(plant: PlantConfig, serviceId: string, layer: string): string {
  const service = serviceName(plant, serviceId);
  switch (layer) {
    case 'power':
      return `look closely at the ${boxName(plant, serviceId)} and read its Power light`;
    case 'local':
      return `in NetProbe on the laptop, pick Local network under ${service} and press Ping`;
    case 'registration':
      return `in NetProbe on the laptop, pick Through the terminal under ${service} and press Link status`;
    case 'account':
      return `in the Browser on the laptop, open the ${service} Account page`;
    case 'provider':
      return `in the Browser on the laptop, open the ${service} Network status page, or ask the pilot on the Radio (CH1 PILOT)`;
    default:
      return `finish a run in MissionRunner on ${service}, or ask the remote operator about ${service} on the Radio (CH2 Remote operator) after a run`;
  }
}

/** One line for several readings: the laptop pages are named once */
function readLayers(plant: PlantConfig, serviceId: string, layers: string[]): string {
  if (layers.length === 1) return `${readLayer(plant, serviceId, layers[0])}.`;
  const service = serviceName(plant, serviceId);
  const steps: string[] = [];
  if (layers.includes('power')) steps.push(`read the Power light on the ${boxName(plant, serviceId)}`);
  const probe = [layers.includes('local') && 'Local network (Ping)', layers.includes('registration') && 'Through the terminal (Link status)'].filter(Boolean);
  if (probe.length) steps.push(`use NetProbe for ${probe.join(' and ')}`);
  const pages = [layers.includes('account') && 'Account', layers.includes('provider') && 'Network status'].filter(Boolean);
  if (pages.length) steps.push(`open ${pages.join(' and ')} in the Browser`);
  if (layers.includes('application')) steps.push('finish a run in MissionRunner, or ask the remote operator on the Radio (CH2 Remote operator) after a run');

  return `take each ${service} reading: ${steps.join('; ')}.`;
}

const startRun = (plant: PlantConfig, card: string, services: string): string => {
  const [first, ...rest] = services.split(',').map((id) => serviceName(plant, id));
  const again = rest.length ? ` Then do the same on ${rest.join(' and ')}.` : '';

  return `in MissionRunner on the laptop, choose ${cardName(plant, card)}, set Route to ${first} and press Start run.${again}`;
};

const forecast: NextLine = (_args, plant) =>
  plant.parts.some((p) => p.modes)
    ? 'open Documents and turn to the Power plan. Read the forecast against the reserve, and try another mode in the Plan column if it falls short.'
    : 'open Documents and turn to the Power plan, then read the forecast against the reserve.';

const signForm: NextLine = ([form], plant) => `open the Clipboard, turn to the Handover form and choose "${formName(plant, form)}". Fill it in, press Check, then Sign.`;

const EVIDENCE = 'look closely at each part and plug along the SkyLink chain and press Inspect, before you repair or change anything.';
const REPAIR = 'look closely at the place where you found the trouble and choose the action that fits what you saw.';

const LINES: Readonly<Record<string, NextLine>> = {
  'status-check': () => 'answer the Knowledge Check: use F Answer on the banner.',
  'plant-fault-cleared': () => REPAIR,
  'c6:siteChecked': () => 'look closely at each item this row names and press Inspect. For a cable, select the plug at the end you want to check.',
  'c6:layerObserved': ([service, layer], plant) => `${readLayer(plant, service, layer)}.`,
  'c6:samplesCurrent': ([service, layers], plant) => readLayers(plant, service, layers.split(',')),
  'c6:sampleAfterEvent': ([service, layer], plant) => `take a new reading after the change: ${readLayer(plant, service, layer)}.`,
  'c6:interruptionPattern': ([service], plant) =>
    `in NetProbe on the laptop, pick Through the terminal under ${serviceName(plant, service)} and press Link status while the link is down and again when it is back. Then Ping the Local network.`,
  'c6:recoveryObserved': ([service], plant) =>
    `leave the terminal running and do not restart it. In NetProbe, press Link status under ${serviceName(plant, service)} until the link is back.`,
  'c6:workloadVerified': ([card, service], plant) => `${startRun(plant, card, service)} Let the run finish.`,
  'c6:serviceReserveVerified': ([card, service], plant) => `${startRun(plant, card, service)} Leave the power alone until the run finishes.`,
  'c6:workloadRunFinished': ([card, service], plant) => `${startRun(plant, card, service)} Wait for the result.`,
  'c6:workloadsInspected': () => 'in MissionRunner on the laptop, choose each application and press Inspect.',
  'c6:anyServiceSupports': ([card], plant) =>
    `check that the terminal is running and its link is up, then compare it with the limits of ${cardName(plant, card)} in MissionRunner.`,
  'c6:handoverValid': signForm,
  'c6:handoverCurrent': signForm,
  'c6:powerRead': ([part], plant) => `look closely at the ${partName(plant, part)}, press Inspect and read its display.`,
  'c6:forecastMeetsReserve': forecast,
  'c6:forecastMeetsReserveInMode': ([part, mode], plant) =>
    `set the ${partName(plant, part)} to ${MODE_NAME[mode] ?? mode}, then open Documents and read the forecast on the Power plan.`,
  'c6:groundInspected': () => 'select the generator, SkyLink dish and power station in turn. Look at each ground clamp, click it and secure any loose connection.',
  'c6:skyChecked': () => 'open SkyLink > Obstructions on the laptop. Start the check at the open dish pad and skip to its result.',
  'c6:heatRead': () => 'open SkyLink on the laptop. On Home, read the temperature and record the warning.',
  'c6:heatCleared': () => 'look closely at the SkyLink dish. Clear its air vents, then skip ahead to let it cool.',
  'c6:laptopConnected': () => 'on the laptop, open NetProbe and choose Network. Compare the network name with the new terminal before testing.',
  'c6:modeIs': ([part, mode], plant) => `${goOutFor(part)}look closely at the ${partName(plant, part)} and turn its mode selector to ${MODE_NAME[mode] ?? mode}.`,
  'c6:eventFired': ([event]) =>
    /notice/u.test(event)
      ? `the notice comes on its own. Then ${EQUIPMENT_LOG}, and read it in the Notice inbox.`
      : 'this happens on its own as the shift goes on. Finish the open rows and keep watching the service.',
  'c6:hypothesisFiled': () => 'open the Notebook, mark the entries that support your idea, choose the suspected cause and press Write it down.',
  'c6:negativeChecksKept': () => 'keep checking the other parts along the path. A check that finds nothing wrong also counts, and the Notebook keeps it.',
  'c6:diagramSelection': () => 'open Documents and turn to the Wiring diagram. Click each part you want to mark, then press Mark selection.',
  'c6:correctionFiled': ([rule]) =>
    /referral|alternative-equipment/u.test(rule) ? `${EQUIPMENT_LOG}, then press Send request.` : `${EQUIPMENT_LOG}, fill in the correction slip and press File correction slip.`,
  'c6:correctionReplyRead': () => `${EQUIPMENT_LOG}, then select Open reply in the Notice inbox.`,
  'c6:correctionApproved': () => `the reply takes a little time. ${EQUIPMENT_LOG.replace('open', 'Open')}, and read it in the Notice inbox.`,
  'c6:recordAccepted': () => `${EQUIPMENT_LOG}, compare the record with the unit in front of you and press Initial here if they match.`,
  'c6:priorityDeferred': () => 'in MissionRunner on the laptop, set the Priority of each application.',
  's3-observed-connector-evidence': () => EVIDENCE,
  's3-evidence-before-intervention': () => REPAIR,
  's4-observed-environment-evidence': () => 'go outside, look closely at the SkyLink dish and press Inspect.',
  's4-evidence-before-correction': () => REPAIR,
  'c6:faultEvidenceRecorded': () => EVIDENCE,
  'c6:faultClearedWithEvidence': () => REPAIR,
};

/** The next line of a row, or undefined for a kind of row that has none yet */
export function nextOf(condition: Condition, plant: PlantConfig): string | undefined {
  if (condition.type === 'part-inspected') {
    const id = condition.params?.partId ?? '';

    return `${goOutFor(id)}look closely at the ${partName(plant, id)} and press Inspect.`;
  }
  const id = condition.id ?? '';
  if (!id.startsWith('c6:')) return (LINES[id] ?? LINES[condition.type])?.([], plant);
  const [prefix, kind, ...args] = id.split(':');

  return LINES[`${prefix}:${kind}`]?.(args, plant);
}

export function withNextLines(data: FrontlineScenarioData): FrontlineScenarioData {
  const plant = data.settings.physicalPlant;
  if (!plant) return data;
  const objectives = data.objectives.map(
    (objective): Objective => ({ ...objective, conditions: objective.conditions.map((c) => (c.next ? c : { ...c, next: nextOf(c, plant) })) })
  );

  return { ...data, objectives };
}
