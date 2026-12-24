/**
 * @file kit-things - The radio, the clipboard, the documents and the spares crate as things in the scene
 * @description They are pieces of larger models (the things on the second table, the cases). Here is which part of which
 * model each of them is, and the hotspot that lets the player take it. Only the full field view uses them.
 */

import type { SiteHotspot } from '@app/physical/ui/site-types';
import type { PartKey } from '@app/site3d/layout/site-layout';
import type { SiteMode3d } from './site3d-map';

export type KitAction = 'take-radio' | 'take-clipboard' | 'take-documents' | 'open-crate';

/** From the lowest to the highest corner, meters, as built: x, y to the back of the tent, z up */
type Span = readonly [readonly [number, number, number], readonly [number, number, number]];
interface KitThing {
  label: string;
  action: KitAction;
  /** What a click does, for the hint */
  verb: string;
  at: Partial<Record<SiteMode3d, { part: PartKey; span: Span }>>;
}

export const KIT_THINGS: Readonly<Record<string, KitThing>> = {
  'kit:radio': {
    label: 'Radio',
    action: 'take-radio',
    verb: 'Pick up',
    at: {
      camp: {
        part: 'table-kit',
        span: [
          [-2.76, 1.4, 0.83],
          [-2.27, 1.8, 1.2],
        ],
      },
      post: {
        part: 'shelter-kit',
        span: [
          [1.28, 4.91, 0.4],
          [1.42, 5.04, 0.76],
        ],
      },
    },
  },
  'kit:clipboard': {
    label: 'Clipboard',
    action: 'take-clipboard',
    verb: 'Pick up',
    at: {
      camp: {
        part: 'table-kit',
        span: [
          [-2.66, 0.905, 0.83],
          [-2.27, 1.215, 0.88],
        ],
      },
    },
  },
  'kit:documents': {
    label: 'Documents',
    action: 'take-documents',
    verb: 'Pick up',
    at: {
      camp: {
        part: 'table-kit',
        span: [
          [-2.74, 0.66, 0.83],
          [-2.47, 0.9, 0.87],
        ],
      },
      post: {
        part: 'shelter-kit',
        span: [
          [0.9, 5.01, 0.4],
          [1.32, 5.36, 0.45],
        ],
      },
    },
  },
  'kit:crate': {
    label: 'Spares crate',
    action: 'open-crate',
    verb: 'Look inside',
    at: {
      camp: {
        part: 'cases',
        span: [
          [-2.78, 0.35, 0.1],
          [-2.23, 1.9, 0.86],
        ],
      },
      post: {
        part: 'cases',
        span: [
          [-1.39, 0.83, 0],
          [-0.65, 1.41, 0.7],
        ],
      },
    },
  },
};

export const verbOf = (action: string | null | undefined): string | undefined => Object.values(KIT_THINGS).find((thing) => thing.action === action)?.verb;

/** The eight corners of each thing of a site, counted in binary like the marks of the build */
export function kitBoxes(mode: SiteMode3d): Record<string, number[][]> {
  return Object.fromEntries(
    Object.entries(KIT_THINGS).flatMap(([key, { at }]) => {
      const span = at[mode]?.span;

      return span ? [[key, Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((axis) => span[(i >> axis) & 1][axis]))]] : [];
    })
  );
}

/** What of the kit can be taken in this view. Without papers in the mission the folder is only scenery. */
export function kitSpots(mode: SiteMode3d, view: SiteHotspot['view'], hasPapers: boolean): SiteHotspot[] {
  if (view === 'outside') return [];

  return Object.entries(KIT_THINGS)
    .filter(([key, thing]) => thing.at[mode] && (hasPapers || key !== 'kit:documents'))
    .map(([key, { label, action }]) => ({ id: key, view, label, action, shapes: [], anchor: [0.5, 0.5], partIds: [] }));
}

const SPARES: Readonly<Record<string, string>> = {
  'cable:power-data': 'SkyLink cable',
  'cable:coax': 'Coax cable',
  'power-brick': 'Power supply',
  'connector-kit': 'Connector kit',
  'fuel-can': 'Fuel can',
};
export const spareName = (id: string): string => SPARES[id] ?? id;

/** Where the papers of the kit are, for the list of documents */
export const whereIsKit = (id: string, isForward: boolean): string =>
  ({
    clipboard: isForward ? 'Clipboard, you carry it' : 'Clipboard, on the side table',
    documents: isForward ? 'Map case, under the shelter' : 'Green folder, on the side table',
    notebook: 'Notebook, you carry it',
  })[id] ?? '';
