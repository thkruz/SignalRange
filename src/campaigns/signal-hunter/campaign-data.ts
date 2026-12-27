import type { CampaignData } from '@app/campaigns/campaign-types';
import { signalHunterSandboxData } from './sandbox';
import { signalHunterScenario1Data } from './scenario1';
import { signalHunterScenario2Data } from './scenario2';
import { signalHunterScenario3Data } from './scenario3';
import { signalHunterScenario4Data } from './scenario4';

export const geolocationCampaignData: CampaignData = {
  // Campaign 5: "Signal Hunter" (README Q4). Was id 'ccs', a duplicate of
  // ccsCampaignData; renamed to a unique id matching its /campaigns/:id route
  // and body theme class (.campaign-signal-hunter).
  id: 'signal-hunter',
  title: '22nd Electronic Warfare Squadron',
  subtitle: 'Signal Hunter — Geolocation of Interference Sources',
  description: `Someone is jamming allied satellites. As a member of the 22nd Electronic Warfare Squadron, you'll locate the sources of hostile interference using advanced RF geolocation.<br><br>Learn the two-satellite TDOA/FDOA cross-fix technique: an uplink jammer leaks into a neighboring satellite's sidelobes, and correlating the two downlinks lets you draw crossing lines of position over the emitter. Detect, characterize, and geolocate intermittent interference, then hand a fix and error ellipse to the incident response cell.`,
  imageUrl: 'signal-hunter/signal-hunter.png',
  difficulty: 'advanced',
  totalDuration: '130-170 min',
  campaignType: 'Electronic Warfare',
  headerIdentity: {
    name: 'SIGNAL',
    nameAccent: 'HUNTER',
    icon: 'crosshairs',
  },
  chromeVariant: 'astro',
  // Sandbox plus the four-scenario arc: First Fix, Two Carriers, Cold Trail, Prove It.
  releaseStage: 'alpha',
  scenarios: [signalHunterSandboxData, signalHunterScenario1Data, signalHunterScenario2Data, signalHunterScenario3Data, signalHunterScenario4Data],
  isLocked: false,
  isDisabled: false,
};
