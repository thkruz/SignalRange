import '../helpers/all-campaigns';
import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import type { AppState } from '@app/sync/sync-manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endMission, startMission } from '../helpers/real-mission';

vi.setConfig({ testTimeout: 60_000 });

/**
 * Written by the code players ran until v2.0.0 (commit 625d6b9b), 20 s into each mission, with the feed turned to 12 deg and
 * the first objective done. Gzipped: together they are about 4 MB of JSON.
 */
const SAVES = `${__dirname}/2026-11-16-saves`;

afterEach(() => {
  endMission();
  vi.unstubAllGlobals();
});

describe('saves from 2026-11-16', () => {
  it.each(readdirSync(SAVES).map((file) => file.replace('.json.gz', '')))('%s loads and plays on', async (id) => {
    const { state } = JSON.parse(gunzipSync(readFileSync(`${SAVES}/${id}.json.gz`)).toString()) as { state: AppState };
    expect(state).not.toHaveProperty('schemaVersion');

    const mission = await startMission(id, { save: state });
    const done = ObjectivesManager.getInstance()
      .getObjectiveStates()
      .filter((o) => o.isCompleted)
      .map((o) => o.objective.id);
    expect(done).toEqual(state.objectiveStates?.filter((o) => o.isCompleted).map((o) => o.objective.id));
    mission.run(1);
    // The player's angle stays, unless the control unit turns the feed to follow the satellite
    const { trackingMode, polarization } = mission.stations[0].antennas[0].state;
    if (trackingMode !== 'program-track') expect(polarization).toBe(12);
    expect(mission.save().groundStationStates).toHaveLength(state.groundStationStates?.length ?? 0);
  });
});
