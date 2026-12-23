/**
 * @file part-menu-model - What the right-click menu of a part, plug or cable offers
 * @description Built from the verb table (verbsFor, toolAppliesTo) and the close-up's regions, so a new verb
 * shows up without touching this file's lists. Nothing here may depend on a hidden fault: the items and their
 * order follow from the kind of thing and where the player stands; only a visible fact (no spare) disables one.
 */

import { closeupFor } from '@app/campaigns/frontline/site-hotspots';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import { affordanceOf, DISRUPTIVE_ACTIONS } from '@app/physical/plant-verb-rules';
import { actionCost, batteryText, METER_LABELS, METER_TOOLS, type PlantAction } from './plant-actions';
import { formatCost, toolAppliesTo, VERB_LABELS, verbsFor } from './plant-ui-helpers';
import type { CloseupDef, CloseupRegion, SiteHotspot } from './site-types';

export type MenuCommand =
  | { type: 'action'; action: PlantAction; target: string; label: string }
  | { type: 'laptop' }
  | { type: 'look' }
  | { type: 'go'; view: 'inside' | 'outside' };

export interface MenuItem {
  id: string;
  label: string;
  /** Time, battery and spares, shown beside the name */
  detail?: string;
  disabled?: boolean;
  /** The mode the part is in now (mode items only) */
  checked?: boolean;
  command?: MenuCommand;
  /** A plug or cable of the part, with its own items */
  children?: MenuItem[];
  /** Asked once before the command runs */
  confirm?: string;
}

export interface MenuModel {
  title: string;
  items: MenuItem[];
}

export interface MenuContext {
  plant: PhysicalPlantManager;
  /** The close-up that shows the target: its regions narrow the verbs and name the history lines */
  def: CloseupDef;
  /** The thing right clicked; null for a place with no part of its own (the cable entry flap) */
  target: string | null;
  title: string;
  /** Set in a close-up: only this region's verbs */
  regionId?: string;
  where: 'site' | 'closeup';
}

/** Looking first, then fixing, meters, and what takes the part down last. A verb not listed goes before those. */
const ORDER = [
  'inspect',
  'wiggle',
  'feel',
  'multimeter',
  'cable-tester',
  'tighten',
  'seal',
  'refuel',
  'setMode',
  'clearSnow',
  'removeNet',
  'reroute',
  'plugIn',
  'reseat',
  'unplug',
  'swap',
  'powerCycle',
];
const rank = (key: string): number => {
  const i = ORDER.indexOf(key);

  return i < 0 ? ORDER.indexOf('reseat') - 0.5 : i;
};

const shortLabel = (label: string): string => label.split(': internet')[0];

/** Which side of the tent flap the player has to be on for the target, when it is not this one */
export function otherSide(plant: PhysicalPlantManager, target: string): 'inside' | 'outside' | null {
  const location = plant.getTargetTraits(target)?.location;
  if (plant.getSiteMode() === 'forward' || !location || location === 'either') {
    return null;
  }
  if ((location === 'outdoor') === plant.isOutside()) {
    return null;
  }

  return location === 'outdoor' ? 'outside' : 'inside';
}

export const goItem = (view: 'inside' | 'outside'): MenuItem => ({ id: `go:${view}`, label: view === 'outside' ? 'Go outside' : 'Go inside', command: { type: 'go', view } });

/** The actions on one target */
function targetItems(context: MenuContext, target: string, fallbackLabel: string, regionId?: string): MenuItem[] {
  const { plant, def } = context;
  const away = otherSide(plant, target);
  if (away) {
    return [goItem(away)];
  }
  const regions = def.regions.filter((r) => r.target === target && (!regionId || r.id === regionId));
  const regionFor = (what: string): CloseupRegion | undefined => regions.find((r) => !r.affordances || (r.affordances as string[]).includes(affordanceOf(what)));
  const allowed = (what: string): boolean => regions.length === 0 || regionFor(what) !== undefined;

  const item = (id: string, label: string, action: PlantAction, what: string): MenuItem => {
    const seconds = actionCost(plant, action, target);
    const battery = batteryText(plant, seconds);
    const name = action.kind === 'mode' ? plant.getLabel(target) : shortLabel(regionFor(what)?.label ?? fallbackLabel);

    return { id, label, detail: [formatCost(seconds), battery].filter(Boolean).join(' · '), command: { type: 'action', action, target, label: name } };
  };

  const entries: Array<{ rank: number; item: MenuItem }> = [];
  for (const verb of verbsFor(plant, target)) {
    if (verb === 'setMode' || !allowed(verb)) continue;
    const entry = item(`verb:${verb}`, VERB_LABELS[verb], { kind: 'verb', verb }, verb);
    if (verb === 'swap') {
      const left = plant.getSwapSpares(target);
      entry.disabled = left <= 0;
      entry.detail += left <= 0 ? ' · no spares left' : ` · uses 1 of ${left} spare${left === 1 ? '' : 's'}`;
    }
    if (verb === 'swap' || (DISRUPTIVE_ACTIONS.has(verb) && verb === 'powerCycle')) {
      entry.label += '...';
      entry.confirm = `${VERB_LABELS[verb]} ${entry.command?.type === 'action' ? entry.command.label : ''}?`;
    }
    entries.push({ rank: rank(verb), item: entry });
  }
  for (const tool of METER_TOOLS) {
    if (toolAppliesTo(plant, tool, target) && allowed(tool)) {
      entries.push({ rank: rank(tool), item: item(`measure:${tool}`, METER_LABELS[tool].action, { kind: 'measure', tool }, tool) });
    }
  }
  if (allowed('setMode')) {
    const current = plant.getPartMode(target);
    for (const mode of plant.getModeOptions(target)) {
      entries.push({ rank: rank('setMode'), item: { ...item(`mode:${mode.id}`, mode.label, { kind: 'mode', mode: mode.id }, 'setMode'), checked: current === mode.id } });
    }
  }

  return entries.sort((a, b) => a.rank - b.rank).map((e) => e.item);
}

/** The plugs, ports and cables that belong with what was clicked */
function childTargets(context: MenuContext): Array<{ target: string; label: string }> {
  const { plant, def, target } = context;
  const found = new Map<string, string>();
  const add = (id: string, label: string): void => {
    if (id !== target && !found.has(id) && plant.getTargetTraits(id)) found.set(id, shortLabel(label));
  };
  const connectors = plant.getConfig().connectors;
  if (target && plant.getTargetTraits(target)?.type === 'cable') {
    // A cable: its two ends
    for (const c of connectors) {
      if (c.cableId === target) add(c.id, plant.getLabel(c.id));
    }
  } else if (!target || plant.getTargetTraits(target)?.type === 'part') {
    for (const r of def.regions) add(r.target, r.label);
    for (const p of def.probes) add(p.target, p.label);
    for (const c of def.cables) add(c.target, c.label);
    for (const id of [...found.keys()]) {
      const cable = connectors.find((c) => c.id === id)?.cableId;
      if (cable) add(cable, def.cables.find((c) => c.target === cable)?.label ?? plant.getLabel(cable));
    }
  }

  return [...found].map(([id, label]) => ({ target: id, label }));
}

export function buildPartMenu(context: MenuContext): MenuModel {
  const { plant, def, target, title, where, regionId } = context;
  const away = target ? otherSide(plant, target) : null;
  const items: MenuItem[] = [];
  const opensApp = target !== null && def.regions.some((r) => r.target === target && r.opensApp);
  if (opensApp && !away) {
    items.push({ id: 'laptop', label: 'Use laptop', command: { type: 'laptop' } });
  }
  if (target) {
    items.push(...targetItems(context, target, title, regionId));
  }
  if (!away) {
    for (const child of childTargets(context)) {
      const children = targetItems(context, child.target, child.label);
      if (children.length > 0) items.push({ id: `child:${child.target}`, label: child.label, children });
    }
    if (where === 'site') {
      items.push({ id: 'look', label: 'Look closer', command: { type: 'look' } });
    }
  }

  return { title, items };
}

export interface SiteMenu {
  model: MenuModel;
  /** What the hotspot's close-up would have in view while an action runs, so a look is credited the same way */
  viewParts: string[];
  /** The history lines that close-up shows */
  scope: Set<string>;
}

/** The menu of a site hotspot that opens a close-up (null for a door) */
export function buildSiteMenu(plant: PhysicalPlantManager, spot: SiteHotspot): SiteMenu | null {
  if (!spot.closeup) {
    return null;
  }
  const def = closeupFor(spot.closeup, plant.getSiteMode(), (id) => plant.getTargetTraits(id) != null);
  const target = spot.partIds[0] ?? spot.requires?.[0] ?? null;
  const region = def.regions.find((r) => r.target === target);
  const viewParts = def.regions.map((r) => r.target);

  return {
    model: buildPartMenu({ plant, def, target, title: region ? shortLabel(region.label) : spot.label, where: 'site' }),
    viewParts,
    scope: new Set([...viewParts, ...def.probes.map((p) => p.target), ...def.cables.map((c) => c.target)]),
  };
}
