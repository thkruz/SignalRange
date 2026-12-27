import { natsCampaignData } from '@app/campaigns/nats/campaign-data';
import { natsEuCampaignData } from '@app/campaigns/nats-eu/campaign-data';
import { useRoomsOf } from '@app/cctv/indoor/room-plan';
import { SPOTS } from '@app/cctv/indoor/spots';
import { cableName } from '@app/site3d/cables/cable-names';
import catalog from '@app/site3d/catalog/parts-catalog.json';
import gw01 from '@app/site3d/layout/gw-01.json';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { homeStation, SITES, siteOfAssets } from '@app/site3d/sites';

describe('the stations with rooms', () => {
  afterAll(() => useRoomsOf(SITES['vt-01'].assets));

  it('are Vermont, Galway and copies, the first two found by its folder of assets', () => {
    expect(Object.keys(SITES)).toEqual(expect.arrayContaining(['vt-01', 'gw-01']));
    for (const site of Object.values(SITES).filter((s) => s.from === undefined)) {
      expect(siteOfAssets(site.assets)).toBe(site);
    }
    expect(() => siteOfAssets('nowhere/')).toThrow('no station has its rooms in nowhere/');
  });

  it('change the standing places with the station', () => {
    useRoomsOf(SITES['gw-01'].assets);
    expect(SPOTS.map((s) => s.name)).toContain('GPS reference');
    useRoomsOf(SITES['vt-01'].assets);
    expect(SPOTS.map((s) => s.name)).not.toContain('GPS reference');
  });

  it('calls the encryptor of Galway KG-01', () => {
    const layout = gw01 as unknown as SiteLayout;
    const link = layout.cables.find((c) => c.from.startsWith('link-encryptor.A:') || c.to.startsWith('link-encryptor.A:'))!;
    const name = cableName(layout, catalog as unknown as PartsCatalog, link.id)!;

    expect(`${name.from} ${name.to}`).toContain('KG-01, ');
  });

  it('gives campaign 2 the rooms of GW-01: its first station, in every mission', () => {
    for (const scenario of natsEuCampaignData.scenarios) {
      expect(homeStation(scenario.settings.groundStations)?.id).toBe('GW-01');
    }
    for (const scenario of natsCampaignData.scenarios) {
      expect(homeStation(scenario.settings.groundStations)?.id).toBe('VT-01');
    }
  });
});
