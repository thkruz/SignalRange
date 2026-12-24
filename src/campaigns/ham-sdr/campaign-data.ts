import type { CampaignData } from '@app/campaigns/campaign-types';
import { hamSdrSandboxData } from './sandbox';
import { hamTechScenarios } from './tech';

export const hamSdrCampaignData: CampaignData = {
  id: 'ham-sdr',
  title: 'Backyard Operator',
  subtitle: 'Amateur Radio Technician Practicals',
  description: `Riley Brooks holds an amateur radio license and has offered to show you how a working station fits together, from the first receiver on a desk to a portable station you run on your own.<br><br>Receive a training transmission on a small SDR, then measure a powered circuit with a real meter. Make your first simplex contact, get into a repeater with the right offset and tone, and find out why a digital radio needs its codeplug. Cut a dipole to length and check it with an analyzer. Chase lost watts down a crushed feed line, a radio reset down a tired power lead, and noise down to a plug-in supply.<br><br>Then reach further: packet messages that wait for an acknowledgement, a ten-meter contact when the band opens, a grid exchange through a passing satellite, and a club net that loses its repeater halfway through.<br><br>Seventeen missions inside US Technician privileges, with practice questions from the public 2026-2030 Technician question pool. The simulator decides every result: a setting only counts when the station works.`,
  // Art lives under assets/campaigns/home-sdr/, which does not match the
  // 'ham-sdr' campaign id.
  imageUrl: 'home-sdr/home-sdr.png',
  difficulty: 'beginner',
  totalDuration: '445-560 min',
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
  scenarios: [hamSdrSandboxData, ...hamTechScenarios],
  isLocked: false,
  isDisabled: false,
};
