import type { CampaignData } from '@app/campaigns/campaign-types';
import { sandboxData } from './sandbox';
import { scenario1Data } from './scenario1';
import { scenario2Data } from './scenario2';
import { scenario3Data } from './scenario3';
import { scenario4Data } from './scenario4';
import { scenario5Data } from './scenario5';
import { scenario6Data } from './scenario6';
import { scenario7Data } from './scenario7';
import { scenario8Data } from './scenario8';
import { scenario9Data } from './scenario9';
import { scenario10Data } from './scenario10';
import { scenario11Data } from './scenario11';
import { scenario12Data } from './scenario12';
import { scenario13Data } from './scenario13';
import { scenario14Data } from './scenario14';
import { scenario15Data } from './scenario15';
import { scenario16Data } from './scenario16';
import { scenario17Data } from './scenario17';
import { scenario18Data } from './scenario18';
import { scenario19Data } from './scenario19';
import { scenario20Data } from './scenario20';
import { scenario21Data } from './scenario21';
import { scenario22Data } from './scenario22';
import { scenario23Data } from './scenario23';
import { scenario24Data } from './scenario24';

/**
 * NATS Campaign: North Atlantic Teleport Services
 *
 * A beginner-friendly campaign introducing students to commercial satellite
 * ground station operations. Follow the story of bringing MARINER-1 and other
 * GEO communications satellites into operational service from a ground facility
 * in rural Vermont.
 */
export const natsCampaignData: CampaignData = {
  id: 'nats',
  title: 'North Atlantic Teleport Services',
  subtitle: 'Commercial Ground Station Operations',
  description: `Welcome to North Atlantic Teleport Services, a commercial satellite ground station facility in rural Vermont. In this campaign, you'll learn the fundamentals of satellite communications by conducting first light tests, tracking satellites, and establishing reliable RF links for GEO communication satellites serving the North Atlantic region.<br><br>Through a series of progressively challenging scenarios, you'll master ground station equipment operation, signal acquisition techniques, and RF link analysis while following the story of bringing multiple communication satellites into operational service.`,
  imageUrl: 'nats/north-atlantic-teleport-services.webp',
  difficulty: 'beginner',
  totalDuration: '600-765 min',
  campaignType: 'GEO Commercial Communications',
  headerIdentity: {
    name: 'ORBITAL',
    nameAccent: 'OPS',
    icon: 'globe',
  },
  chromeVariant: 'standard',
  releaseStage: 'stable',
  scenarios: [
    sandboxData,
    scenario1Data,
    scenario2Data,
    scenario3Data,
    scenario4Data,
    scenario5Data,
    scenario6Data,
    scenario7Data,
    scenario8Data,
    scenario9Data,
    scenario10Data,
    scenario11Data,
    scenario12Data,
    scenario13Data,
    scenario14Data,
    scenario15Data,
    scenario16Data,
    scenario17Data,
    scenario18Data,
    scenario19Data,
    scenario20Data,
    scenario21Data,
    scenario22Data,
    scenario23Data,
    scenario24Data,
  ],
  isLocked: false,
  isDisabled: false,
};
