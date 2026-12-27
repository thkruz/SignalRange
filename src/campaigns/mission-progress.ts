import { readMissionRecord } from '@app/scoring/mission-records';
import type { ScenarioProgress } from '@app/user-account/types';
import type { CampaignData } from './campaign-types';

/** Count each finished ID once. An account's last run can be lower than its recorded best on this device. */
export function campaignScores(campaign: CampaignData, rows: ScenarioProgress[]) {
  const best = new Map<string, number>();
  const missions = campaign.scenarios.filter((m) => m.missionType !== 'Sandbox' && !m.isDisabled && !m.followUpFor);
  const ids = new Set(missions.map((m) => m.id));
  for (const r of rows) {
    if (!ids.has(r.scenarioId) || !r.completedAt) continue;
    best.set(r.scenarioId, Math.max(best.get(r.scenarioId) ?? 0, r.score ?? 0, readMissionRecord(r.userId, r.scenarioId)?.best ?? 0));
  }
  const group = (practice: boolean) => {
    const list = missions.filter((m) => !!m.optionalPractice === practice);
    return { completed: list.filter((m) => best.has(m.id)).length, total: list.length, score: list.reduce((sum, m) => sum + (best.get(m.id) ?? 0), 0) };
  };
  return { main: group(false), practice: group(true) };
}
