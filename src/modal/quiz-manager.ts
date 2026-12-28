/**
 * @file Quiz Manager - Manages quiz state for status-check objective conditions
 * @description Tracks which quizzes have been presented, answered, completed, and pending
 */

import { EventBus } from '@app/events/event-bus';
import { Events, QuizAnsweredData, QuizCompletedData, QuizDismissedData, QuizExtras, QuizPassedData, QuizPendingData, QuizShowData } from '@app/events/events';
import type { QuizProgressSnapshot } from '@app/sync/manager-state-types';
import type { Character } from './character-enum';
import { fillDialogTokens } from './dialog-tokens';

interface QuizState {
  objectiveId: string;
  conditionIndex: number;
  question: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  pointPenalty: number;
  character?: Character;
  preserveOptionOrder?: boolean;
  extras?: QuizExtras;
  attempts: number;
  totalPointsDeducted: number;
  isComplete: boolean;
}

/**
 * Singleton class that manages quiz state for status-check conditions
 */
export class QuizManager {
  private static instance_: QuizManager | null = null;

  /** Map of "objectiveId:conditionIndex" -> QuizState */
  private quizStates_: Map<string, QuizState> = new Map();

  /** Progress from a save, by the same key; a live quiz takes it over */
  private readonly restored_ = new Map<string, QuizProgressSnapshot>();

  /** Key of the currently pending quiz (shown but not completed) */
  private pendingQuizKey_: string | null = null;

  private readonly boundQuizAnsweredHandler_: (data: QuizAnsweredData) => void;
  private readonly boundQuizDismissedHandler_: (data: QuizDismissedData) => void;
  private readonly boundQuizPassedHandler_: (data: QuizPassedData) => void;
  private readonly boundQuizCompletedHandler_: (data: QuizCompletedData) => void;

  private constructor() {
    this.boundQuizAnsweredHandler_ = this.handleQuizAnswered_.bind(this);
    this.boundQuizDismissedHandler_ = this.handleQuizDismissed_.bind(this);
    this.boundQuizPassedHandler_ = this.handleQuizPassed_.bind(this);
    this.boundQuizCompletedHandler_ = this.handleQuizCompleted_.bind(this);

    EventBus.getInstance().on(Events.QUIZ_ANSWERED, this.boundQuizAnsweredHandler_);
    EventBus.getInstance().on(Events.QUIZ_DISMISSED, this.boundQuizDismissedHandler_);
    EventBus.getInstance().on(Events.QUIZ_PASSED, this.boundQuizPassedHandler_);
    EventBus.getInstance().on(Events.QUIZ_COMPLETED, this.boundQuizCompletedHandler_);
  }

  static getInstance(): QuizManager {
    QuizManager.instance_ ??= new QuizManager();
    return QuizManager.instance_;
  }

  static hasInstance(): boolean {
    return QuizManager.instance_ !== null;
  }

  /**
   * Register a quiz for a specific objective condition
   */
  registerQuiz(
    objectiveId: string,
    conditionIndex: number,
    question: string,
    options: string[],
    correctIndex: number,
    explanation?: string,
    pointPenalty: number = 5,
    character?: Character,
    preserveOptionOrder?: boolean,
    extras?: QuizExtras
  ): void {
    const key = this.getKey_(objectiveId, conditionIndex);

    if (!this.quizStates_.has(key)) {
      const restored = this.restored_.get(key);
      this.restored_.delete(key);
      this.quizStates_.set(key, {
        objectiveId,
        conditionIndex,
        question,
        options,
        correctIndex,
        explanation,
        pointPenalty,
        character,
        preserveOptionOrder,
        extras,
        attempts: restored?.attempts ?? 0,
        totalPointsDeducted: restored?.pointsDeducted ?? 0,
        isComplete: restored?.isComplete ?? false,
      });
      // Answered before the save: there is nothing to ask
      if (restored?.isComplete) return;

      // Two questions of one step become ready in the same tick: the first
      // authored stays the pending one, or they are asked back to front.
      const pending = this.pendingQuizKey_ === null ? undefined : this.quizStates_.get(this.pendingQuizKey_);
      if (pending?.objectiveId === objectiveId && !pending.isComplete) return;

      // Track as pending and emit event so indicator shows
      this.pendingQuizKey_ = key;

      const pendingData: QuizPendingData = {
        objectiveId,
        conditionIndex,
      };
      EventBus.getInstance().emit(Events.QUIZ_PENDING, pendingData);
    }
  }

  /**
   * Check if a quiz exists for this condition
   */
  hasQuiz(objectiveId: string, conditionIndex: number): boolean {
    return this.quizStates_.has(this.getKey_(objectiveId, conditionIndex));
  }

  /**
   * Check if a quiz has been completed (answered correctly)
   */
  isQuizComplete(objectiveId: string, conditionIndex: number): boolean {
    const state = this.quizStates_.get(this.getKey_(objectiveId, conditionIndex));
    return state?.isComplete ?? false;
  }

  /**
   * Check if there is a pending quiz (shown but not completed or still needs to be answered)
   */
  hasPendingQuiz(): boolean {
    return this.pendingQuizKey_ !== null;
  }

  /**
   * Get the key of the pending quiz, or null if none
   */
  getPendingQuizKey(): string | null {
    return this.pendingQuizKey_;
  }

  /** Who asks the pending quiz; undefined when none is pending or nobody is named */
  getPendingCharacter(): Character | undefined {
    return this.pendingQuizKey_ === null ? undefined : this.quizStates_.get(this.pendingQuizKey_)?.character;
  }

  /**
   * Reopen the pending quiz
   */
  reopenPendingQuiz(): void {
    if (!this.pendingQuizKey_) return;

    const [objectiveId, conditionIndexStr] = this.pendingQuizKey_.split(':');
    const conditionIndex = parseInt(conditionIndexStr, 10);

    this.showQuiz(objectiveId, conditionIndex);
  }

  /**
   * Show a quiz modal for a specific condition
   * Emits QUIZ_SHOW event which the QuizModal listens to
   */
  showQuiz(objectiveId: string, conditionIndex: number): void {
    const key = this.getKey_(objectiveId, conditionIndex);
    const state = this.quizStates_.get(key);

    if (!state) {
      console.error(`No quiz registered for ${key}`);
      return;
    }

    if (state.isComplete) {
      // Quiz already completed, no need to show again
      return;
    }

    // Track this as the pending quiz
    this.pendingQuizKey_ = key;

    const showData: QuizShowData = {
      objectiveId: state.objectiveId,
      conditionIndex: state.conditionIndex,
      question: fillDialogTokens(state.question),
      options: state.options.map((o) => fillDialogTokens(o)),
      correctIndex: state.correctIndex,
      explanation: state.explanation === undefined ? undefined : fillDialogTokens(state.explanation),
      pointPenalty: state.pointPenalty,
      character: state.character,
      preserveOptionOrder: state.preserveOptionOrder,
      ...state.extras,
      ...(state.attempts > 0 && { priorAttempts: state.attempts, priorPointsDeducted: state.totalPointsDeducted }),
    };

    EventBus.getInstance().emit(Events.QUIZ_SHOW, showData);
  }

  /**
   * Get the current number of attempts for a quiz
   */
  getAttempts(objectiveId: string, conditionIndex: number): number {
    const key = this.getKey_(objectiveId, conditionIndex);
    return this.quizStates_.get(key)?.attempts ?? this.restored_.get(key)?.attempts ?? 0;
  }

  /**
   * Get total points deducted for a quiz
   */
  getPointsDeducted(objectiveId: string, conditionIndex: number): number {
    const key = this.getKey_(objectiveId, conditionIndex);
    return this.quizStates_.get(key)?.totalPointsDeducted ?? this.restored_.get(key)?.pointsDeducted ?? 0;
  }

  /** Every quiz the player has answered, right or wrong; undefined when there is none */
  getCheckpointState(): QuizProgressSnapshot[] | undefined {
    const live = [...this.quizStates_.values()]
      .filter((state) => state.attempts > 0 || state.isComplete)
      .map(({ objectiveId, conditionIndex, attempts, totalPointsDeducted, isComplete }) => ({
        objectiveId,
        conditionIndex,
        attempts,
        pointsDeducted: totalPointsDeducted,
        isComplete,
      }));
    const all = [...this.restored_.values(), ...live];
    return all.length > 0 ? all : undefined;
  }

  /** Put back the answers from a save. Called before the first tick, so the quizzes register afterwards and take them over. */
  restoreCheckpointState(saved: QuizProgressSnapshot[]): void {
    this.reset();
    for (const quiz of saved) this.restored_.set(this.getKey_(quiz.objectiveId, quiz.conditionIndex), { ...quiz });
  }

  /**
   * Reset all quiz states (called when scenario restarts)
   */
  reset(): void {
    this.quizStates_.clear();
    this.restored_.clear();
    this.pendingQuizKey_ = null;
  }

  /**
   * Destroy the singleton instance and clean up event listeners
   */
  static destroy(): void {
    if (QuizManager.instance_) {
      const instance = QuizManager.instance_;
      EventBus.getInstance().off(Events.QUIZ_ANSWERED, instance.boundQuizAnsweredHandler_);
      EventBus.getInstance().off(Events.QUIZ_DISMISSED, instance.boundQuizDismissedHandler_);
      EventBus.getInstance().off(Events.QUIZ_PASSED, instance.boundQuizPassedHandler_);
      EventBus.getInstance().off(Events.QUIZ_COMPLETED, instance.boundQuizCompletedHandler_);
      instance.reset();
      QuizManager.instance_ = null;
    }
  }

  /**
   * Handle incorrect quiz answer from the modal
   * Correct answers are now handled by QUIZ_PASSED event
   */
  private handleQuizAnswered_(data: QuizAnsweredData): void {
    // Only process incorrect answers - correct answers use QUIZ_PASSED
    if (data.isCorrect) return;

    const key = this.getKey_(data.objectiveId, data.conditionIndex);
    const state = this.quizStates_.get(key);

    if (!state) {
      console.error(`Quiz state not found for ${key}`);
      return;
    }

    state.attempts++;
    state.totalPointsDeducted = data.pointsDeducted;
  }

  /**
   * Handle quiz completed (Continue button pressed after correct answer)
   * This marks the quiz as complete so the objective can advance
   */
  private handleQuizCompleted_(data: QuizCompletedData): void {
    const key = this.getKey_(data.objectiveId, data.conditionIndex);
    const state = this.quizStates_.get(key);

    if (!state) {
      console.error(`Quiz state not found for ${key}`);
      return;
    }

    // Now mark the quiz as complete
    state.isComplete = true;
    state.attempts = data.totalAttempts;
    state.totalPointsDeducted = data.totalPointsDeducted;

    // Point the pending indicator at the next incomplete quiz, if any
    this.emitPendingForNextIncompleteQuiz_(data.objectiveId);
  }

  /**
   * Find and emit QUIZ_PENDING for the next incomplete quiz: the given
   * objective's first, then any other objective's. This ensures that when one
   * quiz is completed, any remaining quizzes get their pending indicator shown.
   * Only one quiz is pending at a time, so when two objectives run side by
   * side (nats-eu S14 since phase 19.0a) the one registered first would
   * otherwise be left with no way to open it.
   */
  private emitPendingForNextIncompleteQuiz_(objectiveId: string): void {
    const incomplete = [...this.quizStates_].filter(([, state]) => !state.isComplete);
    const next = incomplete.find(([, state]) => state.objectiveId === objectiveId) ?? incomplete[0];
    if (!next) {
      return;
    }
    const [key, state] = next;
    this.pendingQuizKey_ = key;

    const pendingData: QuizPendingData = {
      objectiveId: state.objectiveId,
      conditionIndex: state.conditionIndex,
    };
    EventBus.getInstance().emit(Events.QUIZ_PENDING, pendingData);
  }

  /**
   * Handle quiz dismissed (closed without completing)
   * The quiz remains pending so user can reopen it
   */
  private handleQuizDismissed_(data: QuizDismissedData): void {
    const key = this.getKey_(data.objectiveId, data.conditionIndex);

    // Keep pendingQuizKey_ set - the quiz is still pending
    // This allows the floating indicator to show and user to reopen
    if (this.pendingQuizKey_ === key) {
      // Quiz is still pending, no state change needed
      // The pending indicator will use hasPendingQuiz() to show
    }
  }

  /**
   * Handle quiz passed (correct answer selected, waiting for Continue)
   * Clears pending status but does NOT mark complete yet - that happens on QUIZ_COMPLETED
   */
  private handleQuizPassed_(data: QuizPassedData): void {
    const key = this.getKey_(data.objectiveId, data.conditionIndex);
    const state = this.quizStates_.get(key);

    if (!state) {
      console.error(`Quiz state not found for ${key}`);
      return;
    }

    // Update attempts and points
    state.attempts = data.attempts;
    state.totalPointsDeducted = data.pointsDeducted;

    // Clear pending status - user has answered correctly
    this.pendingQuizKey_ = null;

    // Note: isComplete is NOT set here - it will be set when QUIZ_COMPLETED fires
    // This allows the objective to wait for the Continue button
  }

  private getKey_(objectiveId: string, conditionIndex: number): string {
    return `${objectiveId}:${conditionIndex}`;
  }
}
