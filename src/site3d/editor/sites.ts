import type { CableChoices } from '../cables/route-cables';
import type { SiteLayout } from '../layout/site-layout';

export interface EditorSite {
  /** The folder of the room models */
  readonly assets: string;
  readonly layout: () => Promise<SiteLayout>;
  readonly choices: () => Promise<CableChoices>;
}

/** The stations that have a layout, by the name in the address */
export const SITES: Readonly<Record<string, EditorSite>> = {
  'vt-01': {
    assets: 'cctv/vermont/indoor/',
    layout: async () => (await import('../layout/vt-01.json')).default as unknown as SiteLayout,
    choices: async () => (await import('../layout/vt-01-cables.json')).default as CableChoices,
  },
};
