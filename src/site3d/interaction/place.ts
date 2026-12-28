/**
 * @file place - What a place in 3D tells the kit about its parts
 * @description A place lists its parts and the spots to stand at. An action is a function of the place that changes the
 * simulation; the kit never knows what the equipment is. Pure.
 */

import type { BufferGeometry, InstancedMesh, Object3D } from 'three';
import type { Spot } from '../layout/site-layout';
import type { EyeRoom } from './camera';
import type { MenuItem, MenuModel } from './menu';
import type { Vec3 } from './projection';

/** Where the player clicked, in window pixels */
export interface ClickPoint {
  x: number;
  y: number;
}

export interface PartAction {
  id: string;
  label: string;
  /** Shown beside the name, such as the time it takes */
  detail?: string;
  disabled?: boolean;
  /** The setting the part is at now */
  checked?: boolean;
  /** Asked once before it runs */
  confirm?: string;
  /** What a plain click does. The first action that is not under "More" when none says so. */
  primary?: boolean;
  /** Only by its name in the menu or the panel, never by a plain click */
  named?: boolean;
  /** Listed under "More" */
  more?: boolean;
  run: (at: ClickPoint) => void;
}

/** A close look at a part */
export interface CloseLook {
  /** Meters of the scene in the height of the picture */
  size: number;
  /** From the part to the eye */
  dir: Vec3;
  /** What to look at; the middle of the part when left out */
  at?: Vec3;
  /** The room the eye must stay in */
  room?: EyeRoom;
}

export interface PickablePart {
  /** The same for as long as the place is open; the part key of the site layout for equipment */
  id: string;
  /** What the player reads */
  name: string;
  /** The model: what lights up, and what is clicked unless there is a hit area. One copy of an instanced mesh is `{ mesh, copy }`. */
  object?: Object3D | { mesh: InstancedMesh; copy: number };
  /** A clickable shape that is not drawn: over a part of a merged mesh, or larger than a small knob. In world axes, or in those of `on`. */
  hit?: { geometry: BufferGeometry; on?: Object3D };
  /** Easier to hit than it looks: a cable always, a plug as far as it is small */
  reach?: 'cable' | 'plug';
  /** Parts that a cable or plug may be clicked over, such as the device it is in */
  over?: readonly string[];
  /** The player has to stand here to do anything with it; a click from elsewhere goes there. Or name the part in the spot. */
  spot?: string;
  /** Asked again every time, so it says what is possible now */
  actions?: () => readonly PartAction[];
  /** What the part shows now, in a few words: "Override on", "14:02:31" */
  state?: () => string;
  /** Extra attributes on its clickable shape, for styles and checks */
  attrs?: () => Readonly<Record<string, string>>;
  closeup?: CloseLook;
  /** Shown beside its close look, between its name and its actions; the same element for as long as the place is open */
  controls?: HTMLElement;
}

export interface Place {
  spots: readonly Spot[];
  /** Asked again after every action and refresh */
  parts: () => readonly PickablePart[];
}

/** Where the player is: at a spot, and looking closely at a part or not */
export interface Here {
  spot: string;
  look: string | null;
}

export type Command = { kind: 'go'; spot: string } | { kind: 'look'; part: string } | { kind: 'back' } | { kind: 'run'; action: PartAction };

const spotOf = (place: Place, part: PickablePart): string | undefined => part.spot ?? place.spots.find((s) => s.part === part.id)?.id;

/** The spot to go to before anything can be done with a part, null when the player is there */
function wayTo(place: Place, part: PickablePart, here: Here): Spot | null {
  const id = spotOf(place, part);

  return id === undefined || id === here.spot ? null : (place.spots.find((s) => s.id === id) ?? null);
}

/** Whether something can be done with a part from here */
export const inReach = (place: Place, part: PickablePart, here: Here): boolean => wayTo(place, part, here) === null;

/** What a plain click on a part does: walk to it, look closely, then its main action. 'menu' when the player has to choose. */
export function clickOn(place: Place, part: PickablePart, here: Here): Command | 'menu' {
  const way = wayTo(place, part, here);
  if (way) {
    return { kind: 'go', spot: way.id };
  }
  if (part.closeup && here.look !== part.id) {
    return { kind: 'look', part: part.id };
  }
  const actions = part.actions?.() ?? [];
  const action = actions.find((a) => a.primary) ?? actions.find((a) => !a.more && !a.named);

  return action && !action.disabled && !action.confirm ? { kind: 'run', action } : 'menu';
}

export function actionItem(action: PartAction): MenuItem<Command> {
  const { id, label, detail, disabled, checked, confirm } = action;

  return { id: `do:${id}`, label, detail, disabled, checked, confirm, command: { kind: 'run', action } };
}

/** Everything the player can do with a part from here, the main action first */
export function menuOf(place: Place, part: PickablePart, here: Here): MenuModel<Command> {
  const way = wayTo(place, part, here);
  if (way) {
    return { title: part.name, items: [{ id: 'go', label: `Go to ${way.name}`, command: { kind: 'go', spot: way.id } }] };
  }
  const actions = [...(part.actions?.() ?? [])].sort((a, b) => Number(b.primary ?? false) - Number(a.primary ?? false));
  const more = actions.filter((a) => a.more).map(actionItem);
  const items = actions.filter((a) => !a.more).map(actionItem);
  if (more.length > 0) {
    items.push({ id: 'more', label: 'More', children: more });
  }
  if (part.closeup && here.look !== part.id) {
    items.push({ id: 'look', label: 'Look closer', command: { kind: 'look', part: part.id } });
  }
  if (here.look !== null) {
    items.push({ id: 'back', label: 'Step back', command: { kind: 'back' } });
  }

  return { title: part.name, items };
}
