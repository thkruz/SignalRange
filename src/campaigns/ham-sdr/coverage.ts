import type { CampaignData } from '../campaign-types';

export function techCoverage(missions: CampaignData['scenarios']): string {
  const title = (id: string) => missions.find((mission) => mission.id === id)?.title;
  const topics = [
    `repeater access (${title('ham-tech-s04')})`,
    `feed lines (${title('ham-tech-s06')})`,
    `power under load (${title('ham-tech-s07')})`,
    `packets (${title('ham-tech-s09')})`,
    `satellites (${title('ham-tech-s11')})`,
    `HF (${title('ham-tech-s10')})`,
    `the portable club net (${title('ham-tech-s12')})`,
  ];
  return `The main campaign covers part of the Technician question pool. For the remaining topics, play optional station practice in ${topics.slice(0, -1).join(', ')} and ${topics.at(-1)}. For the extended exchange and privilege questions, choose ${title('ham-tech-contact')}. For microphone and feed line repairs, choose ${title('ham-tech-audio')}.`;
}
