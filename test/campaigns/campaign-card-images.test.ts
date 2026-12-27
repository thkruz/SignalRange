/** Every campaign and mission points to its own card, and the card is a real file (#208, #358). */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CampaignData } from '@app/campaigns/campaign-types';
import { ccsCampaignData } from '@app/campaigns/ccs/campaign-data';
import { rangeWatchCampaignData } from '@app/campaigns/constellation-sandbox/campaign-data';
import { frontlineCampaignData } from '@app/campaigns/frontline/campaign-data';
import { hamSdrCampaignData } from '@app/campaigns/ham-sdr/campaign-data';
import { natsCampaignData } from '@app/campaigns/nats/campaign-data';
import { natsEuCampaignData } from '@app/campaigns/nats-eu/campaign-data';
import { geolocationCampaignData } from '@app/campaigns/signal-hunter/campaign-data';
import { describe, expect, it } from 'vitest';
import { KNOWN_MISSING_CARDS } from '../../scripts/lib/asset-refs.mjs';

const CARDS_DIR = join(process.cwd(), 'public', 'assets', 'campaigns');
const CAMPAIGNS: CampaignData[] = [
  natsCampaignData,
  natsEuCampaignData,
  hamSdrCampaignData,
  ccsCampaignData,
  geolocationCampaignData,
  frontlineCampaignData,
  rangeWatchCampaignData,
];

/** Campaigns whose card for mission N is <folder>/N/card */
const NUMBERED: Record<string, string> = { nats: 'nats', 'nats-eu': 'nats-eu', ccs: 'ccs', 'signal-hunter': 'signal-hunter' };

/** Campaigns whose cards are drawn from the 3D stations are webp */
const WEBP = new Set(['nats', 'nats-eu']);

/** CCS counts its cards from the sandbox, which is ccs/1 */
const CARD_OFFSET: Record<string, number> = { ccs: 1 };
/** Two files, one picture: art still to be drawn (found 2026-12-24) */
const KNOWN_SAME_PICTURE = ['nats/1/card.png,nats/7/card.png'];

// Sandboxes are mission 0 and may borrow a card (both NATS sandboxes show nats/8)
const missions = CAMPAIGNS.flatMap((campaign) => campaign.scenarios.filter((s) => s.number > 0 && !s.followUpFor).map((scenario) => ({ campaign: campaign.id, scenario })));
// Campaign media is gitignored (synced from R2), so CI checkouts have none
const hasCards = existsSync(join(CARDS_DIR, 'nats'));
const cards = [...CAMPAIGNS.map((c) => ({ id: c.id, card: c.imageUrl })), ...CAMPAIGNS.flatMap((c) => c.scenarios.map((s) => ({ id: s.id, card: s.imageUrl })))];

describe('campaign card images', () => {
  it('uses the matching bench card for each unnumbered follow-up exercise', () => {
    const exercises = hamSdrCampaignData.scenarios.filter((s) => s.followUpFor);
    expect(exercises.map((s) => [s.id, s.imageUrl])).toEqual([
      ['ham-tech-contact', 'home-sdr/cards/s03.webp'],
      ['ham-tech-audio', 'home-sdr/cards/s08.webp'],
    ]);
  });

  it('points every numbered mission at its own card', () => {
    const wrong = missions.flatMap(({ campaign, scenario }) => {
      // Pictures of the mission's own bench, named after the mission: ham-tech-s01 has cards/s01.webp
      if (campaign === 'ham-sdr' && scenario.imageUrl === `home-sdr/cards/${scenario.id.split('-').pop()}.webp`) return [];
      if (campaign === 'ham-sdr') return [`${scenario.id}: ${scenario.imageUrl}`];
      const folder = NUMBERED[campaign];
      if (!folder) return [];
      const number = scenario.number + (CARD_OFFSET[campaign] ?? 0);
      const expected = `${folder}/${number}/card.${WEBP.has(campaign) ? 'webp' : 'png'}`;

      return scenario.imageUrl === expected ? [] : [`${scenario.id}: ${scenario.imageUrl} is not ${expected}`];
    });

    expect(wrong).toEqual([]);
  });

  it('gives no two missions of another campaign the same card', () => {
    const own = missions.filter(({ campaign }) => !NUMBERED[campaign]).map(({ scenario }) => scenario.imageUrl);

    expect(own.length).toBeGreaterThan(0);
    expect(new Set(own).size).toBe(own.length);
  });

  it.skipIf(!hasCards)('has a file for every card (skipped when public/assets is not synced)', () => {
    const missing = cards.filter(({ card }) => !KNOWN_MISSING_CARDS.includes(card) && !existsSync(join(CARDS_DIR, card))).map(({ id, card }) => `${id}: ${card}`);

    expect(missing).toEqual([]);
  });

  it.skipIf(!hasCards)('has no two mission cards with the same picture under different names', () => {
    const byHash = new Map<string, Set<string>>();
    for (const { scenario } of missions) {
      const file = join(CARDS_DIR, scenario.imageUrl);
      if (!existsSync(file)) continue;
      const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
      byHash.set(hash, (byHash.get(hash) ?? new Set()).add(scenario.imageUrl));
    }

    expect(
      [...byHash.values()]
        .filter((names) => names.size > 1)
        .map((names) => [...names].sort().join())
        .filter((pair) => !KNOWN_SAME_PICTURE.includes(pair))
    ).toEqual([]);
  });

  it.skipIf(!hasCards)('drops a card from the known-missing list once it exists', () => {
    expect(KNOWN_MISSING_CARDS.filter((card: string) => existsSync(join(CARDS_DIR, card)))).toEqual([]);
  });
});
