import '../helpers/all-campaigns';
import { SCENARIOS } from '@app/campaigns/scenario-list';
import { describe, expect, it } from 'vitest';

/** A step that asks for an antenna position must need a move: the start position may not already count. */
describe('antenna position steps', () => {
  it('are not credited by the position the antenna has at the start of the mission', () => {
    const credited: string[] = [];
    let checked = 0;
    for (const scenario of SCENARIOS.filter((s) => s.id.startsWith('nats-'))) {
      for (const objective of scenario.objectives ?? []) {
        for (const condition of objective.conditions) {
          if (condition.type !== 'antenna-position') continue;
          const station = scenario.settings.groundStations?.find((gs) => gs.id === objective.groundStation);
          const start = station?.antennasState?.[condition.params?.antennaIndex ?? 0];
          if (!start) continue;
          checked++;
          const { azimuth, elevation, tolerance = 1 } = condition.params ?? {};
          const turn = Math.abs((((start.azimuth ?? 0) - (azimuth ?? start.azimuth ?? 0) + 540) % 360) - 180);
          const tilt = Math.abs((start.elevation ?? 0) - (elevation ?? start.elevation ?? 0));
          if (turn <= tolerance && tilt <= tolerance) credited.push(`${scenario.id} ${objective.id}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(5);
    expect(credited).toEqual([]);
  });
});
