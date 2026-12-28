/**
 * @file step-places - Where the work of each Campaign 6 checklist row happens
 * @description Read from the condition itself, so the words after a row and the thing that is outlined in the scene cannot
 * differ from what the row checks. A row that names nothing the player could walk to gets no place.
 */

import type { Condition, Objective, ObjectiveState } from '@app/objectives/objective-types';
import { buildServicePathDiagram } from '@app/physical/service-path-diagram';
import type { FrontlineScenarioData } from './scenario-support';
import { TARGETS } from './site3d/site3d-map';

/** Everything else of the camp stands outside */
const INSIDE = new Set(['skylink-router', 'vsat-modem', 'laptop', 'power-station', 'power-strip', 'skylink-cable:router', 'vsat-ifl:modem']);
const PAPERS: ReadonlyArray<readonly [RegExp, string, string | null]> = [
  [/^c6:handover/u, 'Clipboard > Handover form', 'kit:clipboard'],
  [/^c6:(?:recordAccepted|correction)/u, 'Clipboard > Equipment log', 'kit:clipboard'],
  [/^c6:diagramSelection/u, 'Documents > Wiring diagram', 'kit:documents'],
  [/^c6:groundInspected/u, 'Generator, SkyLink mast and power station', null],
  [/^c6:heatCleared/u, 'SkyLink dish', 'skylink-dish'],
  [/^c6:(?:skyChecked|heatRead)/u, 'laptop', 'laptop'],
  [/^c6:laptopConnected/u, 'laptop', 'laptop'],
  [/^c6:workload(?:Verified|RunFinished)/u, 'laptop', 'laptop'],
];

type Row = Pick<Condition, 'id' | 'type' | 'params'>;

/** The plant parts a row is about */
function partsIn({ id = '', type, params }: Row): string[] {
  if (type === 'part-inspected' && params?.partId) return [params.partId];
  const [, list] = /^c6:siteChecked:(.+)$/u.exec(id) ?? /^c6:(?:powerRead|modeIs):([a-z-]+)/u.exec(id) ?? [];

  return list ? list.split(',') : [];
}

export function placeOf(row: Row, isForward: boolean): string | null {
  const parts = partsIn(row);
  if (parts.length === 0) return PAPERS.find(([id]) => id.test(row.id ?? ''))?.[1] ?? null;
  if (isForward) return parts.every((p) => ['vsat-modem', 'vsat-ifl:modem'].includes(p)) ? 'SkyLink router and EuroSat modem case' : null;
  const within = parts.filter((part) => INSIDE.has(part)).length;
  if (within === parts.length) return 'inside the tent';

  return within > 0 ? 'inside and outside, uses a trip' : 'outside, uses a trip';
}

/** Key in the scene of the thing a row starts with */
export function thingOf(row: Row): string | null {
  const [first] = partsIn(row);
  // A plug is outlined with the thing it is on only in a close-up; from where the player stands its cable is what shows
  const key = first?.startsWith('skylink-cable') ? 'skylink-cable' : first?.startsWith('vsat-ifl') ? 'vsat-ifl' : first;
  const found = key ?? PAPERS.find(([id]) => id.test(row.id ?? ''))?.[2];

  return found && found in TARGETS ? found : null;
}

/** The thing of the first open row */
export function neededThing(states: readonly ObjectiveState[]): string | null {
  for (const { objective, isActive, isCompleted, conditionStates } of states) {
    if (!isActive || isCompleted) continue;
    const row = objective.conditions.find((c, i) => !c.hidden && !(conditionStates[i]?.isSatisfied || conditionStates[i]?.isMaintenanceComplete));
    if (row) return thingOf(row);
  }

  return null;
}

export function withPlaces(data: FrontlineScenarioData): FrontlineScenarioData {
  const isForward = data.settings.physicalPlant?.site?.mode === 'forward';
  const plant = data.settings.physicalPlant;
  const labels = new Map<string, string>();
  if (plant && data.objectives.some((o) => o.conditions.some((c) => c.diagramSelection))) {
    const local = new Map([...plant.parts, ...plant.connectors, ...plant.cables].map((p) => [p.id, p.label]));
    const diagram = buildServicePathDiagram(plant, (id) => local.get(id) ?? id);
    for (const lane of diagram.lanes) for (const node of lane.nodes) labels.set(node.id, node.label);
  }
  const objectives = data.objectives.map((o: Objective) => ({
    ...o,
    conditions: o.conditions.map((c) => ({
      ...c,
      ...(c.diagramSelection
        ? { description: `${c.description}. Mark together in Documents > Wiring diagram: ${c.diagramSelection.include.map((id) => labels.get(id) ?? id).join(', ')}.` }
        : {}),
      where: c.where ?? placeOf(c, isForward) ?? undefined,
    })),
  }));

  return { ...data, objectives };
}
