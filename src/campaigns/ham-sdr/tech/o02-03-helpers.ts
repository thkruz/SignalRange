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
      preserveOptionOrder: true,
      character: Character.RILEY_BROOKS,
      quizSource: official ? { kind: 'official', questionId: official.id, group: official.group, poolRevision: POOL_REVISION, localId } : { kind: 'applied', localId },
      quizAfterConditions: true,
    },
  };
}

/** A brief page the brief box can show without a server */
export function inlineBrief(title: string, paragraphs: readonly string[]): string {
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:24px;background:#14171a;color:#e8eaed;font:16px/1.55 sans-serif"><h1 style="font-size:22px">${title}</h1>${paragraphs.map((p) => `<p>${p}</p>`).join('')}</body>`;

  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
