/**
 * @file play-variant - Puts the faults of a mission's variant into its station
 * @description Called for every mission that starts, so a mission without a variant takes away what the last one had.
 */
import { layAhead } from '../cables/laid-ahead';
import type { SiteLayout } from '../layout/site-layout';
import { SITES, type StationSite } from '../sites';
import { effectsOf } from './effects';
import { setFaults } from './fault-state';
import { applyVariant, type FaultVariant, readVariant } from './variant';
import { VARIANT_FILES } from './variant-files';

/** The faults of the level editor's test run, for the whole life of its page: they win over what the mission names */
let ofTestRun_: FaultVariant | undefined;

export const useTestVariant = (variant: FaultVariant | undefined): void => {
  ofTestRun_ = variant;
};

export function variantOf(id: string): FaultVariant {
  const variant = Object.hasOwn(VARIANT_FILES, id) ? readVariant(VARIANT_FILES[id]) : undefined;
  if (!variant) throw new Error(`there is no variant ${id} in layout/variants`);

  return variant;
}

/** The same rooms with other cables. The station's own entry in the list stays as it is. */
function withFaults(site: StationSite, variant: FaultVariant): StationSite {
  let own: Promise<SiteLayout> | undefined;
  const layout = (): Promise<SiteLayout> => {
    own ??= site.layout().then((normal) => applyVariant(normal, variant));

    return own;
  };

  return {
    ...site,
    layout,
    choices: async () => {
      const choices = await site.savedChoices();
      await layAhead(await layout(), choices, site.rooms.reflections.behind !== undefined);

      return choices;
    },
  };
}

export function playVariant(id: string | undefined): void {
  const variant = ofTestRun_ ?? (id === undefined ? undefined : variantOf(id));
  if (!variant) return setFaults(undefined);
  const normal = SITES[variant.station.toLowerCase()];
  if (!normal) throw new Error(`the variant ${variant.name} is for ${variant.station}, which has no rooms`);
  const effects = { cut: new Set<string>(), dark: new Set<string>() };
  setFaults({ station: variant.station, site: withFaults(normal, variant), ...effects });
  // The layout is part of the page, so this is there before the first step of the simulation
  void normal.layout().then((layout) => {
    const { cut, dark } = effectsOf(layout, variant);
    for (const port of cut) effects.cut.add(port);
    for (const part of dark) effects.dark.add(part);
  });
}
