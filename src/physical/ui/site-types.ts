/**
 * @file site-types - Shapes for the site view and the part close-ups
 * @description Coordinates are 0..1 from the top-left of the picture. The 3D view computes them; the data
 * that uses these types lives in campaigns/frontline/site-hotspots.ts.
 */

import type { KitAction } from '@app/campaigns/frontline/site3d/kit-things';
import type { OverlayShape } from '@app/site3d/interaction/overlay-svg';
import type { UiVerb } from './plant-ui-helpers';

export type SiteShape = OverlayShape;

/** One close-up per item: never group two items in one painting */
export type CloseupId =
  | 'router'
  | 'modem'
  | 'laptop'
  | 'power-station'
  | 'power-strip'
  | 'flap-in'
  | 'skylink-dish'
  | 'vsat-dish'
  | 'lnb'
  | 'generator'
  | 'flap-out'
  | 'skylink-cable'
  | 'vsat-ifl';

export type SiteView = 'inside' | 'outside';

/** One clickable object in a site view; opens a close-up (or switches view) and shows a status pip */
export interface SiteHotspot {
  id: string;
  /** Which painted view the hotspot belongs to */
  view: SiteView;
  label: string;
  shapes: SiteShape[];
  /** Pip and label anchor */
  anchor: [number, number];
  /** Close-up to open on click; absent for a door */
  closeup?: CloseupId;
  /** A door switches to the other view (opening or closing a trip), a thing of the field kit is taken: no close-up opens */
  action?: 'go-outside' | 'go-inside' | KitAction;
  /** Plant parts whose supply state drives the pip */
  partIds: string[];
  /** Extra plant ids (cables) that must exist on the site for the hotspot to show */
  requires?: string[];
  /** Belongs to the tent (door, flap): never shown on a forward site */
  tentOnly?: boolean;
}

/** A part drawn as a selectable region in a close-up (snow, power cycle, swap, measure supply) */
export interface CloseupRegion {
  id: string;
  /** Plant part id */
  target: string;
  label: string;
  shape: SiteShape;
  /** Opens the SkyLink app instead of selecting (the laptop) */
  opensApp?: boolean;
  /** Clickable, but without a dot: the thing the picture is of, or a cord that runs through it */
  unmarked?: boolean;
  /** Verbs and tools this region offers; omitted means everything that applies to the target */
  affordances?: Array<UiVerb | 'multimeter' | 'cable-tester'>;
}

/** A connector probe point */
export interface CloseupProbe {
  id: string;
  /** Plant connector id */
  target: string;
  label: string;
  x: number;
  y: number;
}

/** A cable drawn as a polyline from its `from` end (t = 0) to its `to` end (t = 1) */
export interface CloseupCable {
  /** Plant cable id */
  target: string;
  label: string;
  points: Array<[number, number]>;
}

/** When a fault is physically present (what is seen is the evidence, found or not) */
export type LayerPresence =
  | { type: 'connector'; target: string; fault: 'corrosion' | 'moisture'; min: number }
  | { type: 'cable'; targets: string[]; kinds: Array<'nick' | 'pinch' | 'crush' | 'water'> }
  | { type: 'part-fault'; target: string; fault: 'snow' | 'net' }
  | { type: 'unlit'; target: string };

/** A fault that shows on a close-up */
export interface CloseupFault {
  id: string;
  closeup: CloseupId;
  /** Only with the EuroSat modem fitted */
  onlyOn?: 'eurosat';
  present: LayerPresence;
  /** Evidence shown once the matching fact is revealed; `text` is keyed by damage kind for cables */
  callout?: { fact: string; text: string | Record<string, string> };
}

export interface CloseupLedAnchor {
  /** The part whose lights these are (a part on the service path) */
  target: string;
  x: number;
  y: number;
}

export interface CloseupDef {
  id: CloseupId;
  title: string;
  /** Width / height of the frame until the 3D view sets its own */
  aspect: number;
  regions: CloseupRegion[];
  probes: CloseupProbe[];
  cables: CloseupCable[];
  /** Where each part's painted LED area sits (0..1 of the painting): the part's status lenses are laid over it. A part with no anchor keeps its lenses on the side plate */
  leds?: CloseupLedAnchor[];
  /** A thing of the forward site: the camp fault rules never apply */
  forward?: boolean;
  /** The forward close-up with the EuroSat modem fitted */
  eurosat?: boolean;
}
