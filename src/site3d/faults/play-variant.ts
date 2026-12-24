/**
 * @file play-variant - Puts the faults of a mission's variant into its station
 * @description Called for every mission that starts, so a mission without a variant takes away what the last one had.
 */
import type { GroundStation } from '@app/assets/ground-station/ground-station';
import { SimClock } from '@app/simulation/sim-clock';
import type { Clock } from '@klgs/equipment';
import { layAhead } from '../cables/laid-ahead';
import type { SiteLayout } from '../layout/site-layout';
import { SITES, type StationSite } from '../sites';
import { type Signals, signalFrom } from './cable-signal';
import { type Effects, effectsIn, hasScreen } from './effects';
import { setFaults } from './fault-state';
import { isPowerFault, SitePower, type SitePowerSnapshot } from './power';
import { applyVariant, type Fault, type FaultVariant, readVariant } from './variant';
import { VARIANT_FILES } from './variant-files';
import { ANTENNA_MOVING_W, WATTS } from './watts';

/** The faults of the level editor's test run, for the whole life of its page: they win over what the mission names */
let ofTestRun_: FaultVariant | undefined;

let report_: ((signals: Signals) => void) | undefined;

export const useTestVariant = (variant: FaultVariant | undefined, report?: (signals: Signals) => void): void => {
  ofTestRun_ = variant;
  report_ = report;
};

const REPORT_MS = 1000;

/** Tells the level editor what is on the cables in a wrong port */
function reporter(faults: readonly Fault[]): (station: GroundStation, layout: SiteLayout) => void {
  const moved = faults.flatMap((f) => (f.kind === 'wrong-port' ? [f.cable] : []));
  let lastMs = Number.NEGATIVE_INFINITY;

  return (station, layout) => {
    const now = SimClock.runMs();
    if (!report_ || moved.length === 0 || now - lastMs < REPORT_MS) return;
    lastMs = now;
    const sources = applyVariant(layout, { faults }).cables.flatMap((c) => (moved.includes(c.id) ? [c.from] : []));
    report_(
      Object.fromEntries(
        sources.flatMap((port) => {
          const signal = signalFrom(station, port);

          return signal ? [[port, signal] as const] : [];
        })
      )
    );
  };
}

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

/** Run time that stands still while the mission waits, as it does during the brief: batteries and the generator wait with it. */
function missionClock(): Clock & { step(): void } {
  let elapsedMs = 0;
  let lastMs = SimClock.runMs();

  return {
    step: () => {
      const now = SimClock.runMs();
      if (!SimClock.isPaused('scenario')) elapsedMs += Math.max(0, now - lastMs);
      lastMs = now;
    },
    runMs: () => elapsedMs,
    nowMs: () => SimClock.nowMs(),
  };
}

export function playVariant(id: string | undefined): void {
  const variant = ofTestRun_ ?? (id === undefined ? undefined : variantOf(id));
  if (!variant) return setFaults(undefined);
  const normal = SITES[variant.station.toLowerCase()];
  if (!normal) throw new Error(`the variant ${variant.name} is for ${variant.station}, which has no rooms`);
  const { station, faults } = variant;
  const effects = { cut: new Set<string>(), dark: new Set<string>(), noPicture: new Set<string>() };
  const apply = (next: Effects): void => {
    for (const kind of ['cut', 'dark', 'noPicture'] as const) {
      effects[kind].clear();
      for (const name of next[kind]) effects[kind].add(name);
    }
  };
  const report = reporter(faults);
  let layout: SiteLayout | undefined;
  let power: SitePower | undefined;
  let saved: SitePowerSnapshot | undefined;
  const clock = missionClock();
  const follow = (): void => {
    if (layout) apply(effectsIn(layout, faults, power?.dark ?? new Set()));
  };
  setFaults({
    station,
    site: withFaults(normal, variant),
    ...effects,
    hasScreen: (computer) => layout === undefined || hasScreen(layout, effects, computer),
    step: (running) => {
      clock.step();
      if (power?.step({ acu: running.antennas.some(({ state }) => state.isSlewing) ? ANTENNA_MOVING_W : (WATTS.acu ?? 0) })) follow();
      if (layout) report(running, layout);
    },
    power: () => power?.reading(),
    snapshot: () => power?.snapshot(),
    restore: (from) => {
      saved = from;
      power?.restore(from);
      follow();
    },
  });
  // The layout is part of the page, so this is there before the first step of the simulation
  void normal.layout().then((read) => {
    layout = read;
    if (faults.some((fault) => isPowerFault(read, fault))) power = new SitePower(read, faults, clock, WATTS);
    if (saved) power?.restore(saved);
    follow();
  });
}
