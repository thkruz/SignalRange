import '../helpers/all-campaigns';
import { frontlineScenarios } from '@app/campaigns/frontline/scenarios';
import { SCENARIOS } from '@app/scenario-manager';
import { expect, it } from 'vitest';

const vermont = SCENARIOS.filter((mission) => /^nats-(scenario\d+|level-8-night-shift)$/u.test(mission.id));

it('covers all 24 Vermont missions', () => {
  expect(vermont).toHaveLength(24);
});

const field = frontlineScenarios.filter(
  (mission) => mission.id.startsWith('frontline-scenario') && mission.objectives.some((o) => o.conditions.some((c) => c.type === 'status-check' && c.params?.options))
);
it('covers the 14 field missions with questions', () => {
  expect(field).toHaveLength(14);
});
const galway = SCENARIOS.filter((mission) => /^nats-eu-scenario\d+$/u.test(mission.id));

it('covers all 28 Galway and Shetland missions', () => {
  expect(galway).toHaveLength(28);
});
const finishedMissions = [...vermont, ...galway, ...field];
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
