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
  type RefusalReason,
  type VerifiedPicture,
} from './black-frame';
import type { PayloadView } from './payload-session-api';

/** Points lost for each label or approval that the evidence does not support. */
export const WRONG_FILING_PENALTY = 5;
/** The evidence is still on its way, so the player is not wrong yet. */
const NOT_READY: ReadonlySet<RefusalReason> = new Set<RefusalReason>(['picture-not-verified', 'reading-pending']);
/** The log takes a reading this often, and at once when the cover changes or a capture has finished. */
const READING_INTERVAL_MS = 5000;

export interface DeskState extends CheckoutEvidence {
  record: CheckoutRecord;
  /** Each different wrong filing, once. */
  wrongFilings: string[];
}

export class CheckoutDesk {
  private state_: DeskState;
  private progress_: CheckoutProgress | null = null;

  constructor(saved?: DeskState) {
    this.state_ = saved ?? { coverReadings: [], captures: [], pictures: [], record: { darkReferenceId: null, approvedId: null }, wrongFilings: [] };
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
    // The console lists the newest command first. Before the reading, which may be the first after a capture
    for (const command of [...view.commands].reverse()) {
      const imageId = command.name === 'CAPTURE' && command.stage === 'completed' && /^image (\d+)/u.exec(command.answer ?? '')?.[1];
      if (imageId && !this.state_.captures.some((c) => c.imageId === Number(imageId))) {
        const capture: CompletedCapture = { imageId: Number(imageId), completedAtMs: command.updatedAtMs };
        this.change_({ captures: [...this.state_.captures, capture] });
      }
    }

    if (view.isInContact && !view.isStale && view.cover !== null) {
      const reading: CoverReading = { atMs: view.utcMs, cover: view.cover };
      const last = this.state_.coverReadings.at(-1);
      const isFirstAfterCapture = this.state_.captures.some((c) => last !== undefined && c.completedAtMs >= last.atMs && c.completedAtMs < reading.atMs);
      if (!last || last.cover !== reading.cover || reading.atMs - last.atMs >= READING_INTERVAL_MS || isFirstAfterCapture) {
        this.change_({ coverReadings: [...this.state_.coverReadings, reading] });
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

  /** Files a label for a black picture. Only a right one is kept. The earliest black picture stays the reference. */
  label(entry: FrameEntry): Judgement {
    const capturedAt = (imageId: number): number => this.state_.pictures.find((p) => p.imageId === imageId)?.capturedAtMs ?? Number.POSITIVE_INFINITY;
    const filed = this.state_.record.darkReferenceId;
    const darkReferenceId = filed !== null && capturedAt(filed) <= capturedAt(entry.imageId) ? filed : entry.imageId;
    return this.file_(judgeEntry(this.state_, entry), { darkReferenceId }, `label ${entry.imageId} ${entry.label} ${entry.citedReadingAtMs}`);
  }

  /** Files the picture that proves the camera works. Only a right one is kept. */
  approve(imageId: number): Judgement {
    return this.file_(judgeApproval(this.state_, this.state_.record, imageId), { approvedId: imageId }, `approve ${imageId}`);
  }

  private file_(judgement: Judgement, entry: Partial<CheckoutRecord>, what: string): Judgement {
    if ('reason' in judgement) {
      const wrong = `${what}: ${judgement.reason}`;
      if (!NOT_READY.has(judgement.reason) && !this.state_.wrongFilings.includes(wrong)) {
        this.change_({ wrongFilings: [...this.state_.wrongFilings, wrong] });
      }
    } else {
      this.change_({ record: { ...this.state_.record, ...entry } });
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
export const checkoutPenalty = (): number => (current_?.state.wrongFilings.length ?? 0) * WRONG_FILING_PENALTY;

/** For a `custom` objective condition. */
export const checkoutStep = (step: keyof CheckoutProgress) => (): boolean => current_?.progress[step] ?? false;
