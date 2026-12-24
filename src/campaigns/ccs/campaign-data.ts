import type { CampaignData } from '@app/campaigns/campaign-types';
import { ccsScenario1Data } from './scenario1';
import { ccsScenario2Data } from './scenario2';
import { ccsScenario3Data } from './scenario3';
import { ccsScenario4Data } from './scenario4';
import { ccsScenario5Data } from './scenario5';

export const ccsCampaignData: CampaignData = {
  id: 'ccs',
  title: '9th Electronic Warfare Squadron',
  subtitle: 'Counter Communications Systems',
  description: `This campaign delves into the realm of electronic warfare and counter communications systems. As a specialist in this field, you'll navigate through a series of scenarios that challenge you to identify, analyze, and disrupt hostile communication signals while ensuring the integrity of friendly communications.<br><br>Through these scenarios, you'll develop expertise in signal intelligence, jamming techniques, and electronic countermeasures, all while operating within the constraints of modern electronic warfare environments.`,
  imageUrl: 'ccs/ccs.png',
  difficulty: 'advanced',
  totalDuration: '100-140 min',
  campaignType: 'Electronic Warfare',
  headerIdentity: {
    name: 'COUNTER',
    nameAccent: 'COMMS',
    icon: 'tower',
  },
  chromeVariant: 'astro',
  // Sandbox, Failover, and the spacecraft half (First Shift, State of Health, Ranging Pass).
  releaseStage: 'alpha',
  scenarios: [ccsScenario1Data, ccsScenario2Data, ccsScenario3Data, ccsScenario4Data, ccsScenario5Data],
  isLocked: false,
  isDisabled: false,
};
