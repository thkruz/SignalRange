import '../helpers/all-campaigns';
import { EventBus } from '@app/events/event-bus';
import { Events, type QuizShowData } from '@app/events/events';
import { DecisionManager } from '@app/modal/decision-manager';
import { HintManager } from '@app/modal/hint-manager';
import { QuizAttempt } from '@app/modal/quiz-attempt';
import { QuizManager } from '@app/modal/quiz-manager';
import type { Objective } from '@app/objectives/objective-types';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { SCENARIOS } from '@app/scenario-manager';
import { collectManagerStates, restoreManagerStates } from '@app/scenarios/checkpoint-manager-states';
import type { ManagerStates } from '@app/sync/manager-state-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endMission, startMission } from '../helpers/real-mission';

vi.setConfig({ testTimeout: 60_000 });

const OBJECTIVE = 'obj-1';
const objective = { id: OBJECTIVE, points: 100 } as Objective;
const options = [
  { label: 'Interference', correctWhen: { all: [] } },
  { label: 'Rain fade', consequence: { kind: 'score', delta: 0 } },
];

/** What a mission registers as it runs */
const registerHints = () => {
  HintManager.getInstance().registerObjective(objective);
  for (const row of [0, 1]) HintManager.getInstance().registerHint(OBJECTIVE, row, `Hint ${row}`);
};
const registerQuiz = (row = 0) => QuizManager.getInstance().registerQuiz(OBJECTIVE, row, 'Which carrier?', ['A', 'B'], 1, undefined, 5);
const evidence = { ready: true };
const registerDecision = () =>
  DecisionManager.getInstance().register(OBJECTIVE, 2, {
    prompt: 'What is this?',
    options: options as never,
    pointPenalty: 10,
    readFact: () => true,
    evidenceStatus: () => [{ id: 'spectrum', label: 'Spectrum', ready: evidence.ready }] as never,
  });

/** Open the quiz as the quiz box and the radio call do */
function openQuiz(row = 0): QuizAttempt {
  let shown: QuizShowData | undefined;
  const onShow = (data: QuizShowData) => {
    shown = data;
  };
  EventBus.getInstance().on(Events.QUIZ_SHOW, onShow);
  QuizManager.getInstance().showQuiz(OBJECTIVE, row);
  EventBus.getInstance().off(Events.QUIZ_SHOW, onShow);

  return new QuizAttempt(shown!);
}
const decide = (optionIndex: number) => EventBus.getInstance().emit(Events.DECISION_ANSWERED, { objectiveId: OBJECTIVE, conditionIndex: 2, optionIndex });

const quizPoints = (row = 0) => QuizManager.getInstance().getPointsDeducted(OBJECTIVE, row);
const decisionPoints = () => DecisionManager.getInstance().getPointsDeducted(OBJECTIVE, 2);
const hintPoints = () => HintManager.getInstance().getHintPenalty(OBJECTIVE);

const leave = () => {
  QuizManager.destroy();
  HintManager.destroy();
  DecisionManager.destroy();
};

/** Save, leave the page, and come back */
function reload(change: (states: ManagerStates) => ManagerStates = (states) => states): ManagerStates {
  const saved = JSON.parse(JSON.stringify(collectManagerStates())) as ManagerStates;
  leave();
  registerHints();
  restoreManagerStates(change(saved));

  return saved;
}

describe('answers and hints in a save', () => {
  beforeEach(() => {
    evidence.ready = true;
    registerHints();
  });
  afterEach(() => {
    leave();
    EventBus.destroy();
  });

  it('keeps the penalties, charges them once, and saves the same again', () => {
    registerQuiz();
    const quiz = openQuiz();
    quiz.answer(0);
    quiz.answer(0);
    registerDecision();
    decide(1);
    HintManager.getInstance().requestHint(OBJECTIVE, 0);
    expect([quizPoints(), decisionPoints(), hintPoints()]).toEqual([10, 10, 50]);

    const saved = reload();
    // Before the mission has registered anything, and after
    expect([quizPoints(), decisionPoints(), hintPoints()]).toEqual([10, 10, 50]);
    registerQuiz();
    registerDecision();
    expect([quizPoints(), decisionPoints(), hintPoints()]).toEqual([10, 10, 50]);
    const { quizzes, hints, decisions } = collectManagerStates();
    expect({ quizzes, hints, decisions }).toEqual({ quizzes: saved.quizzes, hints: saved.hints, decisions: saved.decisions });

    // The right answer after the load neither pays the points back nor takes them again
    const again = openQuiz();
    again.answer(1);
    again.complete();
    decide(0);
    HintManager.getInstance().requestHint(OBJECTIVE, 0);
    expect([quizPoints(), decisionPoints(), hintPoints()]).toEqual([10, 10, 50]);
    expect(QuizManager.getInstance().getAttempts(OBJECTIVE, 0)).toBe(3);
    expect(DecisionManager.getInstance().getAttempts(OBJECTIVE, 2)).toBe(2);
  });

  it('does not ask an answered quiz again, and keeps its points when its objective is finished', () => {
    registerQuiz();
    const quiz = openQuiz();
    quiz.answer(0);
    quiz.answer(1);
    quiz.complete();
    reload();
    expect(quizPoints()).toBe(5); // a finished objective registers no quiz
    registerQuiz();
    expect(QuizManager.getInstance().isQuizComplete(OBJECTIVE, 0)).toBe(true);
    expect(QuizManager.getInstance().hasPendingQuiz()).toBe(false);
    reload();
    expect(quizPoints()).toBe(5);
  });

  it('a decision that was graded before the save is not charged twice', () => {
    evidence.ready = false; // right, but without looking first: half the points
    registerDecision();
    decide(0);
    expect(decisionPoints()).toBe(5);
    reload();
    registerDecision();
    expect(DecisionManager.getInstance().isResolved(OBJECTIVE, 2)).toBe(true);
    decide(0);
    expect(decisionPoints()).toBe(5);
    expect(DecisionManager.getInstance().getRecords()).toHaveLength(1);
  });

  it('a hint that was taken can be read again, one that was not is still for sale', () => {
    HintManager.getInstance().requestHint(OBJECTIVE, 0);
    reload();
    expect([0, 1].map((row) => HintManager.getInstance().isHintRequested(OBJECTIVE, row))).toEqual([true, false]);
  });

  it('a save from before these fields still loads', () => {
    registerQuiz();
    openQuiz().answer(0);
    reload(({ quizzes: _q, hints: _h, decisions: _d, ...older }) => older);
    registerQuiz();
    registerDecision();
    expect([quizPoints(), decisionPoints(), hintPoints()]).toEqual([0, 0, 0]);
    expect(QuizManager.getInstance().hasPendingQuiz()).toBe(true);
  });
});

describe('in a real mission', () => {
  afterEach(endMission);

  it('a finished run does not leave its hints to the next one', async () => {
    const [withHint] = SCENARIOS.flatMap(({ id, objectives }) =>
      (objectives ?? []).flatMap((o) => o.conditions.flatMap(({ hint }, index) => (hint ? [{ id, objectiveId: o.id, index }] : [])))
    );
    const { id } = withHint;
    await startMission(id);
    HintManager.getInstance().requestHint(withHint.objectiveId, withHint.index);
    expect(HintManager.getInstance().hasRequestedHints(withHint.objectiveId)).toBe(true);
    endMission();
    await startMission(id);
    expect(HintManager.getInstance().hasRequestedHints(withHint.objectiveId)).toBe(false);
  });

  it('the first quiz keeps its wrong answer through a resume', async () => {
    const id = 'nats-scenario1';
    const first = await startMission(id);
    const quizRow = () => {
      for (const { objective: o } of ObjectivesManager.getInstance().getObjectiveStates()) {
        const index = o.conditions.findIndex(({ type }) => type === 'status-check');
        if (index >= 0) return { objectiveId: o.id, index };
      }
      throw new Error('no quiz');
    };
    const { objectiveId, index } = quizRow();
    QuizManager.getInstance().registerQuiz(objectiveId, index, 'Q', ['A', 'B'], 1);
    EventBus.getInstance().emit(Events.QUIZ_ANSWERED, { objectiveId, conditionIndex: index, isCorrect: false, selectedIndex: 0, attempts: 1, pointsDeducted: 5 });
    const save = first.save();
    endMission();
    const resumed = await startMission(id, { save });
    expect(QuizManager.getInstance().getPointsDeducted(objectiveId, index)).toBe(5);
    resumed.run(1);
    expect(resumed.save().managerStates?.quizzes).toEqual(save.managerStates?.quizzes);
  });
});
