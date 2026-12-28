import type { HamStationManager } from '../../ham-station-manager';

type Link = ReturnType<HamStationManager['connections']>[number];

/** The player looked and saw that the connector is not fully home */
export const looseKnown = (m: HamStationManager, c: Link): boolean => !c.seated && m.events(`inspect:${c.id}`).length > 0;

/** The player looked at the connector or worked on it, so the bench may say that it is tight. Before that it gives nothing away. */
export const tightKnown = (m: HamStationManager, c: Link): boolean => c.seated && ['inspect', 'seat', 'tight', 'connect'].some((e) => m.events(`${e}:${c.id}`).length > 0);

/** What a close look at `target` depends on: a clue read under another stamp is out of date */
export const clueStamp = (m: HamStationManager, target: string): string =>
  JSON.stringify([
    m.connection(target)?.seated,
    m
      .faults()
      .filter((f) => f.target === target)
      .map((f) => [f.cleared, f.locate !== undefined && m.faultLocated(f)]),
  ]);
