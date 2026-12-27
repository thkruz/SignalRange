import type { CampaignData } from '@app/campaigns/campaign-types';
import { techCoverage } from './coverage';
import { hamSdrSandboxData } from './sandbox';
import { hamFollowUps, hamTechScenarios } from './tech';

export const hamSdrCampaignData: CampaignData = {
  id: 'ham-sdr',
  title: 'Backyard Operator',
  subtitle: 'Amateur Radio Technician Practicals',
  description: `Join Riley Brooks at the backyard station. Start with a receiver, copy a club net, build a dipole and track down interference. Your first supervised simplex contact finishes the ten main missions.<br><br>${techCoverage([...hamTechScenarios, ...hamFollowUps])}`,
  // Art lives under assets/campaigns/home-sdr/, which does not match the
  // 'ham-sdr' campaign id.
  imageUrl: 'home-sdr/home-sdr.png',
  difficulty: 'beginner',
  totalDuration: '455-575 min',
  campaignType: 'Amateur Radio Operations',
  headerIdentity: {
    name: 'BACKYARD',
    nameAccent: 'SDR',
    icon: 'dish',
  },
  chromeVariant: 'sdr',
  // The Technician curriculum (phase 42) replaced the eight earlier alpha
  // scenarios outright; old C3 completions are not migrated. Alpha until a human playtest.
  releaseStage: 'alpha',
  scenarios: [hamSdrSandboxData, ...hamTechScenarios, ...hamFollowUps],
  isLocked: false,
  isDisabled: false,
};
