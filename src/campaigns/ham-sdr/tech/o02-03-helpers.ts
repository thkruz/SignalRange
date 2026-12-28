/**
 * @file o02-03-helpers - Quiz rows and the written brief of the opening missions O2 and O3
 * @description These missions are not in the private quiz design that generates c3-quiz-items.json, so their items live in
 * c3-opening-items.json. Official rows take the exact wording and option order from the pool file. Their briefs are not
 * on the docs site yet, so the brief box shows the page built here.
 */

import opening from '@app/campaigns/ham-sdr/quiz/c3-opening-items.json';
import { getOfficialQuestion, POOL_REVISION } from '@app/ham/quiz/technician-quiz';
import { Character } from '@app/modal/character-enum';
import type { Condition } from '@app/objectives/objective-types';

interface OpeningItem {
  localId: string;
  officialId?: string;
  question?: string;
  options?: string[];
  correctIndex?: number;
  explanation: string;
  reviewHint: string;
}

export const OPENING_QUIZ_ITEMS = opening.items as OpeningItem[];

/** A quiz row that waits for every practical row of its objective */
export function openingQuiz(localId: string): Condition {
  const item = OPENING_QUIZ_ITEMS.find((i) => i.localId === localId);
  if (!item) throw new Error(`Unknown opening quiz item: ${localId}`);
  const official = item.officialId ? getOfficialQuestion(item.officialId) : undefined;
  if (item.officialId && !official) throw new Error(`Unknown pool question: ${item.officialId}`);

  return {
    type: 'status-check',
    mustMaintain: false,
    description: official ? `Knowledge check ${official.id}` : 'Applied check',
    params: {
      question: official?.stem ?? item.question,
      options: [...(official?.options ?? item.options ?? [])],
      correctIndex: official?.correctIndex ?? item.correctIndex,
      explanation: item.explanation,
      reviewHint: item.reviewHint,
      preserveOptionOrder: true,
      character: Character.RILEY_BROOKS,
      quizSource: official ? { kind: 'official', questionId: official.id, group: official.group, poolRevision: POOL_REVISION, localId } : { kind: 'applied', localId },
      quizAfterConditions: true,
    },
  };
}

/** The docs page of an opening mission. It is named by its place in the campaign: `scenario-2` to `scenario-6` are the later S missions. */
export function openingBrief(n: 2 | 3 | 4 | 5 | 6): string {
  return `https://docs.signalrange.space/campaign-3/opening-${n}?content-only=true&dark=true`;
}
