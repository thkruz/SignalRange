/** Import this in a test that reads SCENARIOS or starts a mission by its id: the game loads a campaign only when it is chosen. */
import { CAMPAIGN_IDS, loadAllCampaigns, registerCampaignCard } from '@app/campaigns/campaign-loader';

// Frontline and the pilots are listed by their gates
for (const id of CAMPAIGN_IDS) if (id !== 'nats-pilots' && id !== 'frontline') registerCampaignCard(id);
await loadAllCampaigns();
