import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { frontlineCampaignData } from '@app/campaigns/frontline/campaign-data';
import { hamSdrCampaignData } from '@app/campaigns/ham-sdr/campaign-data';
import { natsCampaignData } from '@app/campaigns/nats/campaign-data';
import { natsEuCampaignData } from '@app/campaigns/nats-eu/campaign-data';
import { describe, expect, it } from 'vitest';
import { buildMissions, buildRoles, type Catalog, render } from '../../scripts/lib/curriculum-matrix';

const catalog = JSON.parse(readFileSync(join(process.cwd(), 'scripts', 'nice-catalog.json'), 'utf8')) as Catalog;
const outDir = join(process.cwd(), 'docs', 'curriculum');
const missions = buildMissions(
  [natsCampaignData, natsEuCampaignData, hamSdrCampaignData, frontlineCampaignData].map((data, index) => ({
    number: [1, 2, 3, 6][index],
    title: data.title,
    scenarios: data.scenarios,
  })),
  catalog
);
const roles = buildRoles(missions, catalog);
const files = render(missions, roles, catalog);

describe('curriculum matrix', () => {
  it('lists every mission of the four release campaigns with objectives and a duration', () => {
    expect([...new Set(missions.map((m) => m.campaign))]).toEqual([1, 2, 3, 6]);
    expect(missions.filter((m) => m.objectives.length === 0 || !m.duration)).toEqual([]);
    expect(missions.some((m) => m.campaign === 3 && m.subelements.includes('T1'))).toBe(true);
  });

  it('splits every work role into claimed and unclaimed tasks', () => {
    for (const role of roles) {
      expect(role.claimed.length + role.unclaimed.length).toBe(role.total);
    }
  });

  it('matches the committed files (rewrite with: node scripts/curriculum-matrix.mjs)', () => {
    if (process.env.CURRICULUM_WRITE) {
      mkdirSync(outDir, { recursive: true });
      for (const [name, text] of Object.entries(files)) writeFileSync(join(outDir, name), text);
    }
    for (const [name, text] of Object.entries(files)) {
      expect(readFileSync(join(outDir, name), 'utf8').replaceAll('\r\n', '\n'), name).toBe(text);
    }
  });
});
