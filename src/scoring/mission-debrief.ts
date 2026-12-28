import type { CampaignData } from '@app/campaigns/campaign-types';
import { campaignEpilogue } from '@app/presentation/campaign-epilogue';
import type { SceneData } from '@app/presentation/scene-modal';
import type { ScenarioData } from '@app/ScenarioData';
import { type AchievementProgress, achievementCatalog, campaignMissions, evaluateAchievements } from '@app/user-account/achievement-catalog';
import type { ScenarioProgress } from '@app/user-account/types';
import type { MissionRecord } from './mission-records';

export interface MissionDebrief {
  previousScore?: number;
  bestScore: number;
  personalBest: boolean;
  achievements: AchievementProgress[];
  followUp?: Pick<ScenarioData, 'id' | 'title'>;
  nextMission?: Pick<ScenarioData, 'id' | 'title' | 'imageUrl' | 'optionalPractice'>;
  newlyUnlocked: boolean;
  /** This result completed the last open main mission of the campaign */
  campaignFinished?: boolean;
  epilogue?: SceneData;
}

export function buildMissionDebrief(
  campaigns: CampaignData[],
  campaignId: string,
  before: ScenarioProgress[],
  result: ScenarioProgress,
  record: MissionRecord | null
): MissionDebrief {
  const prior = before.find((entry) => entry.scenarioId === result.scenarioId && entry.completedAt);
  const previousScore = record?.previous ?? prior?.score;
  const priorBest = Math.max(record?.best ?? -Infinity, prior?.score ?? -Infinity);
  const bestScore = Math.max(priorBest, result.score);
  const after = [...before.filter((entry) => entry.scenarioId !== result.scenarioId), { ...result, score: bestScore }];
  const catalog = achievementCatalog(campaigns);
  const earnedBefore = new Set(
    evaluateAchievements(catalog, before)
      .filter((entry) => entry.unlockedAt)
      .map((entry) => entry.id)
  );
  const completedBefore = new Set(before.filter((entry) => entry.completedAt).map((entry) => entry.scenarioId));
  const completed = new Set([...completedBefore, result.scenarioId]);
  const campaign = campaigns.find((entry) => entry.id === campaignId);
  const next = campaign?.scenarios.find(
    (m) => !m.followUpFor && !m.isDisabled && m.missionType !== 'Sandbox' && !completed.has(m.id) && (m.prerequisiteScenarioIds ?? []).every((id) => completed.has(id))
  );
  const main = campaign ? campaignMissions(campaign) : [];
  const allIn = (done: Set<string>): boolean => main.length > 0 && main.every((mission) => done.has(mission.id));
  const inPractice = campaign?.scenarios.some((s) => s.id === result.scenarioId && s.optionalPractice);
  return {
    previousScore,
    bestScore,
    personalBest: result.score > priorBest,
    achievements: evaluateAchievements(catalog, after).filter((entry) => entry.unlockedAt && !earnedBefore.has(entry.id)),
    followUp: campaign?.scenarios.find((m) => m.followUpFor === result.scenarioId && !m.isDisabled),
    nextMission: next && { id: next.id, title: next.title, imageUrl: next.imageUrl, optionalPractice: next.optionalPractice },
    newlyUnlocked: Boolean(next?.prerequisiteScenarioIds?.some((id) => !completedBefore.has(id))),
    campaignFinished: allIn(completed) && !allIn(completedBefore),
    epilogue: campaign && !inPractice ? campaignEpilogue(campaign, after) : undefined,
  };
}
