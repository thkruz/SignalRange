import type { CampaignData } from '../campaign-types';
import { riverWatchScenario1Data } from './scenario1';

/** NATS, The River Watch: payload operations with an Earth-observation satellite (issue #485). */
export const riverWatchCampaignData: CampaignData = {
  id: 'river-watch',
  title: 'The River Watch',
  subtitle: 'North Atlantic Teleport Services',
  description: 'NATS has its own satellite now. REED-1 carries a camera that will photograph rivers in flood. Work its console from Vermont, from the first checkout picture on.',
  imageUrl: 'river-watch/river-watch.png',
  difficulty: 'beginner',
  totalDuration: '15-20 min',
  campaignType: 'Payload Operations',
  headerIdentity: { name: 'RIVER', nameAccent: 'WATCH', icon: 'dish' },
  chromeVariant: 'standard',
  releaseStage: 'alpha',
  scenarios: [riverWatchScenario1Data],
  isLocked: false,
  isDisabled: false,
};
