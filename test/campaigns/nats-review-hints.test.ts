import { scenario1Data } from '@app/campaigns/nats/scenario1';
import { scenario2Data } from '@app/campaigns/nats/scenario2';
import { scenario3Data } from '@app/campaigns/nats/scenario3';
import { scenario4Data } from '@app/campaigns/nats/scenario4';
import { expect, it } from 'vitest';

const finishedMissions = [scenario1Data, scenario2Data, scenario3Data, scenario4Data];

for (const mission of finishedMissions) {
  it(`gives a short, non-revealing hint for each question in ${mission.id}`, () => {
    const questions = mission.objectives.flatMap((objective) => objective.conditions).filter((row) => row.type === 'status-check' && row.params?.options);
    expect(questions.length).toBeGreaterThan(0);
    for (const { params } of questions) {
      const hint = params?.reviewHint?.trim() ?? '';
      const answer = params?.options?.[params.correctIndex ?? 0] ?? '';
      expect(hint, params?.question).not.toBe('');
      expect(hint.length, params?.question).toBeLessThanOrEqual(140);
      expect(hint.toLowerCase(), params?.question).not.toContain(answer.toLowerCase());
    }
  });
}
