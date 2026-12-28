import '../helpers/all-campaigns';
import { SCENARIOS } from '@app/scenario-manager';
import { expect, it } from 'vitest';

const finishedMissions = SCENARIOS.filter((mission) => /^nats-(scenario\d+|level-8-night-shift)$/u.test(mission.id));

it('covers all 24 Vermont missions', () => {
  expect(finishedMissions).toHaveLength(24);
});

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
