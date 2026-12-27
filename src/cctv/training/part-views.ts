import type { CctvSite } from '../cctv-sites';
import type { AntennaJoint } from '../scene/antenna-rig';
import { FOUR_METER_PARTS } from './parts-4m';
import { NINE_METER_PARTS } from './parts-9m';
import { yardParts } from './parts-yard';

type Triple = readonly [number, number, number];

export interface PartLabel {
  text: string;
  /** The spot it names, in the same meters as the view */
  at: Triple;
  /** When the spot moves with another joint than the view does */
  on?: AntennaJoint;
}

/**
 * One close look at a part, with its explanation. Positions are meters from the first dish (x east, y up, z south),
 * given for that dish at azimuth 0 and elevation 0; `on` names the joint that carries viewer and part from there.
 */
export interface PartView {
  /** Stays the same for good: lessons refer to it */
  id: string;
  name: string;
  on?: AntennaJoint;
  from: Triple;
  to: Triple;
  fov: number;
  /** Everything nearer than this is cut away, meters */
  near?: number;
  /** Needs the plumbing inside the hub, which is otherwise not drawn */
  isInHub?: boolean;
  /** What it does */
  does: string;
  /** What an operator looks for on a walk-round */
  check: string;
  labels: readonly PartLabel[];
}

/** Where the part stands in the picture, as a share of it right of and above the middle: the words need the rest */
export const PART_CENTER = { x: 0.14, y: 0.03 } as const;

/** Everything to look at closely at a station: its antenna from the ground up, then the yard */
export function partViewsFor(site: CctvSite): readonly PartView[] {
  return [...(site.antenna.band === 'C' ? NINE_METER_PARTS : FOUR_METER_PARTS), ...yardParts(site)];
}
