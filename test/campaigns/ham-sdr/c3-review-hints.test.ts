import { OPENING_QUIZ_ITEMS, openingQuiz } from '@app/campaigns/ham-sdr/tech/o02-03-helpers';
import { buildQuizCondition, getScenarioItems } from '@app/ham/quiz/technician-quiz';
import { describe, expect, it } from 'vitest';

const SCENARIO_COUNT = 12;
const scenarioRows = Array.from({ length: SCENARIO_COUNT }, (_, i) => getScenarioItems(i + 1))
  .flat()
  .map((item) => [item.localId, buildQuizCondition(item.localId)] as const);
const openingRows = OPENING_QUIZ_ITEMS.map((item) => [item.localId, openingQuiz(item.localId)] as const);
const COMMON_WORDS = new Set(['about', 'from', 'only', 'that', 'than', 'their', 'them', 'they', 'this', 'what', 'when', 'where', 'which', 'with', 'your']);

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]{4,}/gu) ?? [];

describe('Campaign 3 review hints', () => {
  it('covers every mission question', () => {
    expect(scenarioRows).toHaveLength(120);
    expect(openingRows).toHaveLength(60);
  });

  it.each([...scenarioRows, ...openingRows])('%s has a short hint that does not give the answer away', (_id, { params }) => {
    const hint = params?.reviewHint?.trim() ?? '';
    const options = params?.options ?? [];
    const correct = params?.correctIndex ?? 0;
    const answer = options[correct].toLowerCase().replace(/\.$/u, '');

    expect(hint).not.toBe('');
    expect(hint.split(/\s+/u).length).toBeLessThanOrEqual(25);
    expect(hint.toLowerCase()).not.toContain(answer);

    // A word found in the right option alone would let a player pick it by matching.
    const elsewhere = new Set(words([params?.question ?? '', ...options.filter((_, i) => i !== correct)].join(' ')));
    const giveaways = words(hint).filter((word) => !COMMON_WORDS.has(word) && !elsewhere.has(word) && words(answer).includes(word));

    expect(giveaways).toEqual([]);
  });
});
