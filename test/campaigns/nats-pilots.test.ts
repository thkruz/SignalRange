/**
 * @file nats-pilots.test - The pilots are for developers, in no list, and need what their variant shows
 */
import { CampaignManager } from '@app/campaigns/campaign-manager';
import { watchPilotsGate } from '@app/campaigns/nats/pilots/pilots-gate';
import { natsPilotsData, wrongPortPilotData } from '@app/campaigns/nats/pilots/wrong-port';
import { DevMenuService } from '@app/dev-menu/dev-menu-service';
import { SCENARIOS } from '@app/scenario-manager';
import { variantOf } from '@app/site3d/faults/play-variant';
import { vi } from 'vitest';

const isListed = (): boolean => SCENARIOS.includes(wrongPortPilotData);

describe('the pilots', () => {
  it('come in with a developer, and in no list', () => {
    const campaigns = CampaignManager.getInstance();
    const dev = DevMenuService.getInstance();
    let tell = (): void => undefined;
    vi.spyOn(dev, 'onChange').mockImplementation(((heard: () => void) => {
      tell = heard;
    }) as never);
    const isDev = vi.spyOn(dev, 'isDev').mockReturnValue(false);
    const then = vi.fn();
    watchPilotsGate(then);
    tell();
    expect([isListed(), campaigns.getCampaign(natsPilotsData.id), then.mock.calls.length]).toEqual([false, undefined, 0]);
    isDev.mockReturnValue(true);
    tell();
    tell();
    expect([isListed(), campaigns.getCampaign(natsPilotsData.id), then.mock.calls.length]).toEqual([true, natsPilotsData, 1]);
    expect(campaigns.getAllCampaigns()).not.toContain(natsPilotsData);
    expect(SCENARIOS.filter((s) => s === wrongPortPilotData)).toHaveLength(1);
  });

  it('name a variant of their own station, have no voice, and their steps follow each other', () => {
    for (const { settings, dialogClips, objectives } of natsPilotsData.scenarios) {
      expect(variantOf(settings.faultVariant ?? '').station).toBe(settings.groundStations[0].id);
      expect(dialogClips).toBeUndefined();
      expect(objectives.map((o) => o.prerequisiteObjectiveIds)).toEqual(objectives.map((_, i) => (i === 0 ? [] : [objectives[i - 1].id])));
    }
  });
});
