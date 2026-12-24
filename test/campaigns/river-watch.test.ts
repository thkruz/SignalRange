import { CampaignManager } from '@app/campaigns/campaign-manager';
import { riverWatchCampaignData } from '@app/campaigns/river-watch/campaign-data';
import { RIVER_WATCH_PUBLIC, registerRiverWatchIfAllowed } from '@app/campaigns/river-watch/river-watch-gate';
import { REED1_TLE } from '@app/campaigns/river-watch/satellites';
import { ALDER_NARROWS, ALDER_NARROWS_WINDOWS } from '@app/campaigns/river-watch/scenario2';
import { isInPicture } from '@app/payload-checkout/river-scene';
import { SCENARIOS } from '@app/scenario-manager';
import { afterEach, describe, expect, it } from 'vitest';
import { KLSAT_TLE } from '../../lib/klgs/packages/passes/src/tle';
import { nadirView } from '../payload-checkout/nadir-view';

const [mission] = riverWatchCampaignData.scenarios;

afterEach(() => {
  window.DEVELOPER_MODE = false;
  for (const { id } of riverWatchCampaignData.scenarios) {
    const at = SCENARIOS.findIndex((s) => s.id === id);
    if (at >= 0) {
      SCENARIOS.splice(at, 1);
    }
  }
});

describe('The River Watch', () => {
  it('is hidden from players until it is opened', () => {
    window.DEVELOPER_MODE = false;
    expect(RIVER_WATCH_PUBLIC).toBe(false);
    expect(registerRiverWatchIfAllowed()).toBe(false);
    expect(SCENARIOS.some((s) => s.id === mission.id)).toBe(false);
  });

  it('registers once for a developer', () => {
    window.DEVELOPER_MODE = true;
    expect(registerRiverWatchIfAllowed()).toBe(true);
    expect(registerRiverWatchIfAllowed()).toBe(true);
    expect(SCENARIOS.filter((s) => s.id === mission.id)).toHaveLength(1);
    expect(CampaignManager.getInstance().getCampaign('river-watch')).toBeDefined();
  });

  it('shows the orbit that the spacecraft flies', () => {
    expect([REED1_TLE.tle1, REED1_TLE.tle2]).toEqual(KLSAT_TLE);
  });

  it.each(riverWatchCampaignData.scenarios.map((scenario) => [scenario.title, scenario] as const))(
    '%s chains its objectives, worth 100 points, each with a clip',
    (_title, scenario) => {
      const objectives = scenario.objectives ?? [];
      objectives.forEach((objective, i) => {
        expect(objective.prerequisiteObjectiveIds).toEqual(i === 0 ? [] : [objectives[i - 1].id]);
        expect(scenario.dialogClips?.objectives[objective.id]).toBeDefined();
      });
      expect(objectives.reduce((sum, o) => sum + (o.points ?? 0), 0)).toBe(100);
    }
  );

  it('opens each survey window while the reach is under the spacecraft', () => {
    for (const { opensAtMs, closesAtMs } of ALDER_NARROWS_WINDOWS) {
      for (let atMs = opensAtMs; atMs <= closesAtMs; atMs += 1000) {
        expect(isInPicture(nadirView(atMs), ALDER_NARROWS)).toBe(true);
      }
      expect(isInPicture(nadirView(opensAtMs - 3000), ALDER_NARROWS)).toBe(false);
      expect(isInPicture(nadirView(closesAtMs + 3000), ALDER_NARROWS)).toBe(false);
    }
  });
});
