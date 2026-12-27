import { EventBus } from '@app/events/event-bus';
import { Events, type QuizShowData } from '@app/events/events';
import { Rng } from '@app/simulation/rng';

/** Seeded draws for the answer order (see simulation/rng.ts). */
const random = (): number => Rng.stream('ui:quiz').next();

/**
 * Answer order on screen (Fisher-Yates). A single answer, or a quiz whose author fixed the order ("All of the above"),
 * keeps the authored one.
 */
export function optionOrder(quiz: Pick<QuizShowData, 'options' | 'preserveOptionOrder'>): number[] {
  const order = Array.from({ length: quiz.options.length }, (_, i) => i);
  if (order.length === 1 || quiz.preserveOptionOrder) return order;
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  return order;
}

/**
 * One showing of a question: counts the attempts and the points lost, from where the last showing stopped, and reports them. The quiz box and the radio call
 * both answer through this, so a question scores the same whichever way it is shown.
 */
export class QuizAttempt {
  private attempts_: number;
  private points_: number;
  private isPassed_ = false;

  constructor(readonly quiz: QuizShowData) {
    this.attempts_ = quiz.priorAttempts ?? 0;
    this.points_ = quiz.priorPointsDeducted ?? 0;
  }

  get isPassed(): boolean {
    return this.isPassed_;
  }

  /** Points lost on this question so far */
  get points(): number {
    return this.points_;
  }

  /** Take an answer (authored index). True when it is the correct one; the scenario waits for `complete` after that. */
  answer(index: number): boolean {
    const { objectiveId, conditionIndex, correctIndex, pointPenalty } = this.quiz;
    this.attempts_++;
    if (index === correctIndex) {
      this.isPassed_ = true;
      EventBus.getInstance().emit(Events.QUIZ_PASSED, { objectiveId, conditionIndex, attempts: this.attempts_, pointsDeducted: this.points_ });

      return true;
    }
    this.points_ += pointPenalty;
    EventBus.getInstance().emit(Events.QUIZ_ANSWERED, {
      objectiveId,
      conditionIndex,
      isCorrect: false,
      selectedIndex: index,
      attempts: this.attempts_,
      pointsDeducted: this.points_,
    });

    return false;
  }

  /** The player has read the result: the objective can go on */
  complete(): void {
    const { objectiveId, conditionIndex } = this.quiz;
    EventBus.getInstance().emit(Events.QUIZ_COMPLETED, { objectiveId, conditionIndex, totalAttempts: this.attempts_, totalPointsDeducted: this.points_ });
  }

  /** Put aside without a correct answer; the question stays open */
  dismiss(): void {
    const { objectiveId, conditionIndex } = this.quiz;
    EventBus.getInstance().emit(Events.QUIZ_DISMISSED, { objectiveId, conditionIndex });
  }
}
