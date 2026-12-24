/**
 * @file Checkout desk
 * @description What the player's console has collected about the camera, and
 * what they filed. Mission conditions read it through checkoutStep(), so this
 * file must not import a manager.
 */

import {
  type CheckoutEvidence,
  type CheckoutProgress,
  type CheckoutRecord,
  type CompletedCapture,
  type CoverReading,
  checkoutProgress,
  type FrameEntry,
  type Judgement,
  judgeApproval,
  judgeEntry,
  type VerifiedPicture,
} from './black-frame';
import type { PayloadView } from './payload-session-api';

/** Points lost for each label or approval that the evidence does not support. */
export const WRONG_FILING_PENALTY = 5;
/** The log takes a reading this often, and at once when the cover changes or a capture has finished. */
const READING_INTERVAL_MS = 5000;

export interface DeskState extends CheckoutEvidence {
  record: CheckoutRecord;
  wrongFilings: number;
}

export class CheckoutDesk {
  private state_: DeskState;
  private progress_: CheckoutProgress | null = null;

  constructor(saved?: DeskState) {
    this.state_ = saved ?? { coverReadings: [], captures: [], pictures: [], record: { darkReferenceId: null, approvedId: null }, wrongFilings: 0 };
  }

  get state(): DeskState {
    return this.state_;
  }

  get progress(): CheckoutProgress {
    this.progress_ ??= checkoutProgress(this.state_, this.state_.record);
    return this.progress_;
  }

  /** Notes the cover and each finished capture. Readings count only while telemetry arrives. */
  note(view: PayloadView): void {
    if (view.isInContact && !view.isStale && view.cover !== null) {
      const reading: CoverReading = { atMs: view.utcMs, cover: view.cover };
      const last = this.state_.coverReadings.at(-1);
      const isFirstAfterCapture = this.state_.captures.some((c) => last !== undefined && c.completedAtMs >= last.atMs && c.completedAtMs < reading.atMs);
      if (!last || last.cover !== reading.cover || reading.atMs - last.atMs >= READING_INTERVAL_MS || isFirstAfterCapture) {
        this.change_({ coverReadings: [...this.state_.coverReadings, reading] });
      }
    }

    // The console lists the newest command first
    for (const command of [...view.commands].reverse()) {
      const imageId = command.name === 'CAPTURE' && command.stage === 'completed' && /^image (\d+)/u.exec(command.answer ?? '')?.[1];
      if (imageId && !this.state_.captures.some((c) => c.imageId === Number(imageId))) {
        const capture: CompletedCapture = { imageId: Number(imageId), completedAtMs: command.updatedAtMs };
        this.change_({ captures: [...this.state_.captures, capture] });
      }
    }
  }

  hasPicture(imageId: number): boolean {
    return this.state_.pictures.some((p) => p.imageId === imageId);
  }

  addPicture(picture: VerifiedPicture): void {
    if (!this.hasPicture(picture.imageId)) {
      this.change_({ pictures: [...this.state_.pictures, picture] });
    }
  }

  /** Files a label for a black picture. Only a right one is kept. */
  label(entry: FrameEntry): Judgement {
    return this.file_(judgeEntry(this.state_, entry), { darkReferenceId: entry.imageId });
  }

  /** Files the picture that proves the camera works. Only a right one is kept. */
  approve(imageId: number): Judgement {
    return this.file_(judgeApproval(this.state_, this.state_.record, imageId), { approvedId: imageId });
  }

  private file_(judgement: Judgement, entry: Partial<CheckoutRecord>): Judgement {
    if (judgement.ok) {
      this.change_({ record: { ...this.state_.record, ...entry } });
    } else {
      this.change_({ wrongFilings: this.state_.wrongFilings + 1 });
    }
    return judgement;
  }

  private change_(part: Partial<DeskState>): void {
    this.state_ = { ...this.state_, ...part };
    this.progress_ = null;
  }
}

let current_: CheckoutDesk | null = null;

export function setCheckoutDesk(desk: CheckoutDesk | null): void {
  current_ = desk;
}

/** Points to take off the mission score. */
export const checkoutPenalty = (): number => (current_?.state.wrongFilings ?? 0) * WRONG_FILING_PENALTY;

/** For a `custom` objective condition. */
export const checkoutStep = (step: keyof CheckoutProgress) => (): boolean => current_?.progress[step] ?? false;
