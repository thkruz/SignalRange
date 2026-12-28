/**
 * The Contact Plan prints which elevation its windows are measured at. That
 * note was wrong for seven missions (#562): it named the 5 degree mask while
 * the windows ran from horizon to horizon. Every window is flown here against
 * the elevation its own mission declares.
 */

import { SCENARIOS } from '@app/campaigns/scenario-list';
import type { OrbitalSatellite } from '@app/equipment/satellite/orbital-satellite';
import { observerFromLocation } from '@app/equipment/satellite/orbital-satellite';
import { PassPlannerService } from '@app/services/pass-planner-service';
import type { Degrees } from 'ootk';
import { describe, expect, it } from 'vitest';
import '../../helpers/all-campaigns';

const planned = SCENARIOS.filter((s) => s.id.startsWith('nats-eu-scenario') && s.settings.contactSchedule);

describe('nats-eu contact plans: windows match the elevation the plan prints', () => {
  it('finds the missions with a plan', () => {
    expect(planned.length).toBeGreaterThanOrEqual(8);
  });

  it.each(planned.map((s) => [s.id, s] as const))('%s', (_id, scenario) => {
    const { settings } = scenario;
    const plan = settings.contactSchedule!;
    const start = Date.parse(`${settings.scenarioStartDate}T${settings.scenarioStartWallTime}Z`);
    const planner = new PassPlannerService();

    for (const c of plan.contacts) {
      const sat = settings.satellites.find((s) => s.noradId === c.satelliteNoradId) as OrbitalSatellite;
      const site = settings.groundStations.find((g) => g.id === c.stationId)!;
      const horizon = (plan.windowHorizonDeg ?? 0) as Degrees;
      const passes = planner.getPasses(sat, start, { horizonHours: 6, minElevation: horizon, observer: observerFromLocation(site.location) });
      const errors = passes.map((p) => Math.max(Math.abs((p.aosMs - start) / 1000 - c.windowStartS), Math.abs((p.losMs - start) / 1000 - c.windowEndS)));

      expect(Math.min(...errors), `${c.id}: seconds from the nearest pass at ${horizon} deg`).toBeLessThan(20);
    }
  });
});
