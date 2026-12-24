/**
 * @file Survey desk
 * @description What the player's console has collected about the river survey, and
 * what they filed. It reads the cover, the captures and the pictures from the
 * checkout desk. Mission conditions read it through surveyStep(), so this file
 * must not import a manager.
 */

import type { CompletedCapture } from './black-frame';
import type { CheckoutDesk } from './checkout-desk';
import type { PayloadView } from './payload-session-api';
import {
  type AngleReading,
  type Exposure,
  isSurveyLost,
  judgeClearance,
  judgeExposure,
  judgeSlot,
  PASS_MS,
  type SurveyEvidence,
  type SurveyJudgement,
  type SurveyProgress,
  type SurveyRecord,
  type SurveyRefusal,
  type SurveyWindow,
  surveyProgress,
  windowSoon,
} from './survey';

/** Points lost for each clearance or filing that the readings do not support. */
export const WRONG_CALL_PENALTY = 5;
/** Points lost for each exposure that cannot be used. A pass has only one. */
export const WASTED_SHOT_PENALTY = 10;
/** Nothing to judge yet, so the player is not wrong. */
const NOT_READY: ReadonlySet<SurveyRefusal> = new Set<SurveyRefusal>(['no-contact', 'no-window-soon', 'angle-unknown', 'angle-stale', 'picture-not-verified']);

export interface SurveyDeskState {
  angles: AngleReading[];
  exposures: Exposure[];
  record: SurveyRecord;
  /** Each different wrong call, once. */
  wrongCalls: string[];
  isNadirSet: boolean;
  /** Its answer can arrive in the last second of a pass, with no telemetry after it. */
  isTurnAnswered: boolean;
  nowMs: number;
}

export class SurveyDesk {
  private state_: SurveyDeskState;
  private isInContact_ = false;
  private isShotSpent_ = false;
  private isAnswerPending_ = false;
  private isLastPassOver_ = false;

  constructor(
    readonly windows: readonly SurveyWindow[],
    private readonly checkout_: CheckoutDesk,
    saved?: SurveyDeskState
  ) {
    this.state_ = saved ?? { angles: [], exposures: [], record: { clearedWindow: null, beforeCrestId: null }, wrongCalls: [], isNadirSet: false, isTurnAnswered: false, nowMs: 0 };
  }

  get state(): SurveyDeskState {
    return this.state_;
  }

  private get evidence_(): SurveyEvidence {
    const { coverReadings, captures, pictures } = this.checkout_.state;
    return { windows: this.windows, angles: this.state_.angles, exposures: this.state_.exposures, coverReadings, captures, pictures };
  }

  get progress(): SurveyProgress {
    return surveyProgress(this.evidence_, this.state_.record, this.state_.nowMs, this.state_.isNadirSet);
  }

  /** No way left to get a good picture to the ground. */
  get isLost(): boolean {
    const { nowMs, isNadirSet, isTurnAnswered } = this.state_;
    return isSurveyLost(this.evidence_, {
      nowMs,
      isTurning: isNadirSet || isTurnAnswered,
      isShotSpent: this.isShotSpent_ && !this.isAnswerPending_,
      isLastPassOver: this.isLastPassOver_,
    });
  }

  /** True once this pass has had its exposure. */
  get isShotSpent(): boolean {
    return this.isShotSpent_;
  }

  /** Shots that cannot be used, up to the first good one. More pictures after it do no harm. */
  get wastedShots(): number {
    const { captures } = this.checkout_.state;
    const good = captures.findIndex((capture) => this.refusalOf(capture) === null);
    return good < 0 ? captures.length : good;
  }

  /** Why an exposure cannot be used. Null when it can. */
  refusalOf(capture: CompletedCapture): SurveyRefusal | null {
    const judgement = judgeExposure(this.evidence_, capture);
    return 'reason' in judgement ? judgement.reason : null;
  }

  get penalty(): number {
    return this.state_.wrongCalls.length * WRONG_CALL_PENALTY + this.wastedShots * WASTED_SHOT_PENALTY;
  }

  /** Call after the checkout desk has noted the same view. */
  note(view: PayloadView): void {
    const { pointing } = view;
    this.isInContact_ = view.isInContact && !view.isStale;
    const shots = view.commands.filter((c) => c.name === 'CAPTURE' && ['sent', 'accepted', 'completed'].includes(c.stage) && view.utcMs - c.issuedAtMs < PASS_MS);
    this.isShotSpent_ = shots.length > 0;
    this.isAnswerPending_ = shots.some((c) => c.stage !== 'completed');
    this.isLastPassOver_ = !view.isInContact && view.nextPass === null;
    const isNew = pointing !== null && pointing.atMs > (this.state_.angles.at(-1)?.atMs ?? 0);
    this.state_ = {
      ...this.state_,
      nowMs: view.utcMs,
      isNadirSet: pointing ? pointing.target === 'NADIR' : this.state_.isNadirSet,
      isTurnAnswered: this.state_.isTurnAnswered || view.commands.some((c) => c.name === 'SET_POINTING' && c.stage === 'completed'),
      angles: isNew ? [...this.state_.angles, { atMs: pointing.atMs, angleDeg: pointing.angleDeg }] : this.state_.angles,
    };
  }

  /** From the camera itself, as it takes a picture. */
  expose(exposure: Exposure): void {
    this.state_ = { ...this.state_, exposures: [...this.state_.exposures, exposure] };
  }

  /** The player says that the camera is ready for the window of this pass. */
  clear(): SurveyJudgement {
    const { nowMs } = this.state_;
    return this.file_(judgeClearance(this.evidence_, nowMs, this.isInContact_), { clearedWindow: windowSoon(this.windows, nowMs) }, `clear ${windowSoon(this.windows, nowMs)}`);
  }

  /** Puts a picture in the "before crest" slot. */
  fileBeforeCrest(imageId: number): SurveyJudgement {
    return this.file_(judgeSlot(this.evidence_, imageId), { beforeCrestId: imageId }, `slot ${imageId}`);
  }

  private file_(judgement: SurveyJudgement, entry: Partial<SurveyRecord>, what: string): SurveyJudgement {
    const { record, wrongCalls } = this.state_;
    if (!('reason' in judgement)) {
      this.state_ = { ...this.state_, record: { ...record, ...entry } };
    } else if (!NOT_READY.has(judgement.reason) && !wrongCalls.includes(`${what}: ${judgement.reason}`)) {
      this.state_ = { ...this.state_, wrongCalls: [...wrongCalls, `${what}: ${judgement.reason}`] };
    }
    return judgement;
  }
}

let current_: SurveyDesk | null = null;

export function setSurveyDesk(desk: SurveyDesk | null): void {
  current_ = desk;
}

/** Points to take off the mission score. */
export const surveyPenalty = (): number => current_?.penalty ?? 0;

/** For a `custom` objective condition. */
export const surveyStep = (step: keyof SurveyProgress) => (): boolean => current_?.progress[step] ?? false;

/** For `failWhen`: no window is left. */
export const surveyLost = (): boolean => current_?.isLost ?? false;
